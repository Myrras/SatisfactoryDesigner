//! Designs a factory: picks the recipes that make the asked products with the fewest
//! resources, the fewest machines or the least power. Electricity can be a product too.

mod design;
mod model;

use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::sync::atomic::AtomicBool;

use designer_solver::SolveError;
use num_rational::BigRational as Q;
use num_traits::{One, Signed, Zero};
use serde::{Deserialize, Serialize};

pub use self::design::{Design, Extra, Supplied, Used};
use self::model::{Ask, Exact, Flow, Model, Solved, Source, Step, EXACT};
use crate::amount::parse_typed;
use crate::calc::{machine, CalcError};
use crate::plan::{Multipliers, NodeKind, PlanNode};
use crate::{Amount, GameData, PartRate, Recipe};

/// How much of it there is on the whole map per minute, from the wiki. What is
/// rarer counts for more.
const ON_THE_MAP: [(&str, u32); 12] = [
    ("Iron Ore", 92_100),
    ("Limestone", 69_300),
    ("Coal", 42_300),
    ("Copper Ore", 36_900),
    ("Caterium Ore", 15_000),
    ("Raw Quartz", 13_500),
    ("Crude Oil", 12_600),
    ("Bauxite", 12_300),
    ("Nitrogen Gas", 12_000),
    ("Sulfur", 10_800),
    ("SAM", 10_200),
    ("Uranium", 2_100),
];
/// There is no end to it, so it counts for nothing.
const ENDLESS: &str = "Water";

/// As a product: electricity in MW, from any generator. With `:` and a fuel after it, only
/// from the generators that burn that.
const POWER: &str = "power";

/// The fuel that a product asks for, empty for any. `None` if it is no power.
fn fuel(product: &str) -> Option<&str> {
    let rest = product.strip_prefix(POWER)?;
    if rest.is_empty() {
        return Some(rest);
    }
    rest.strip_prefix(':').filter(|fuel| !fuel.is_empty())
}

const MAX_DECIMALS: u32 = 10;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Goal {
    Resources,
    Machines,
    Power,
}

impl Goal {
    const ALL: [Self; 3] = [Self::Resources, Self::Machines, Self::Power];

    /// The others settle what is equally good.
    fn order(self) -> [Self; 3] {
        match self {
            Self::Resources => [Self::Resources, Self::Machines, Self::Power],
            Self::Machines => [Self::Machines, Self::Resources, Self::Power],
            Self::Power => [Self::Power, Self::Resources, Self::Machines],
        }
    }
}

/// An amount per minute, as typed.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub part: String,
    /// Empty for no limit. That is not allowed for a product.
    pub per_minute: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Request {
    /// With `available` only the proportions between them count. Power is `"power"`, or
    /// `"power:Coal"` from one fuel, in MW.
    pub products: Vec<Entry>,
    /// Make as much as possible from these resources, and from no others.
    pub available: Option<Vec<Entry>>,
    /// The resources that are not in `available` are there too, without limit.
    pub others: bool,
    /// Parts that are made in another factory.
    pub elsewhere: Vec<Entry>,
    /// Parts that may not occur in the factory.
    pub avoid: Vec<String>,
    /// The alternate recipes that may be used, `None` for all.
    pub alternates: Option<Vec<String>>,
    /// Only what can be used in this tier.
    pub max_tier: Option<u32>,
    /// The highest clock speed in percent, as typed.
    pub clock: String,
    pub round: Option<Round>,
    pub blueprint: bool,
    pub multipliers: Option<Multipliers>,
}

/// Go to the nearest amounts that all have at most this many decimals.
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Round {
    pub decimals: u32,
    pub up: bool,
}

#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Outcome {
    /// One for each goal.
    Designs { designs: Vec<Design> },
    /// It cannot be made with these choices. No fix if nothing helps.
    Impossible { part: String, fix: Option<Fix> },
    /// The limits of the supplies are enough for this part of it, in percent.
    Short {
        percent: Amount,
        parts: Vec<String>,
        fix: Option<Fix>,
    },
    /// It can be made of these parts alone, and none of them has a limit.
    Unlimited { parts: Vec<String> },
    /// Rounded down there is nothing left. This is the least that is round.
    Nothing { least: Vec<Amount> },
}

/// What to change to get a factory. Leaving out one of the changes is not enough.
#[derive(Debug, Serialize)]
pub struct Fix {
    pub changes: Vec<Change>,
    /// What can be made then, empty if that takes another choice.
    pub makes: Vec<PartRate>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    #[serde(flatten)]
    pub need: Need,
    /// How much of the part it takes in total, `None` if it is not about a part.
    pub per_minute: Option<Amount>,
}

/// Something a request does not allow. The first ones are the last to ask for.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(tag = "type", content = "name", rename_all = "camelCase")]
pub enum Need {
    /// A part from another factory: no machine makes it, or its limit is too low.
    Supply(String),
    /// A part that is to be avoided.
    Avoided(String),
    /// A higher tier.
    Tier(u32),
    /// A locked alternate recipe.
    Alternate(String),
    /// A resource that is not available.
    Resource(String),
}

impl Need {
    /// Changes the request so that it is allowed, up to a limit as typed.
    fn allow(&self, request: &mut Request, limit: &str) {
        let set = |list: &mut Vec<Entry>, part: &String| {
            list.retain(|e| e.part != *part);
            list.push(Entry {
                part: part.clone(),
                per_minute: limit.to_owned(),
            });
        };
        match self {
            Self::Supply(part) => set(&mut request.elsewhere, part),
            Self::Avoided(part) => request.avoid.retain(|p| p != part),
            Self::Tier(tier) => request.max_tier = request.max_tier.max(Some(*tier)),
            Self::Alternate(name) => {
                if let Some(all) = &mut request.alternates {
                    all.push(name.clone());
                }
            }
            Self::Resource(part) => {
                if let Some(all) = &mut request.available {
                    set(all, part);
                }
            }
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum OptimiseError {
    #[error("the calculation was cancelled")]
    Cancelled,
    #[error("not a valid request: {0}")]
    Invalid(&'static str),
    #[error(transparent)]
    Calc(CalcError),
}

impl From<SolveError> for OptimiseError {
    fn from(err: SolveError) -> Self {
        CalcError::from(err).into()
    }
}

impl From<CalcError> for OptimiseError {
    fn from(err: CalcError) -> Self {
        match err {
            CalcError::Cancelled => Self::Cancelled,
            other => Self::Calc(other),
        }
    }
}

/// The lowest clock speed the game allows.
fn slowest() -> Q {
    Q::new(1.into(), 100.into())
}

fn whole(n: u32) -> Q {
    Q::from_integer(n.into())
}

fn weight(part: &str) -> Q {
    if part == ENDLESS {
        return Q::zero();
    }
    let known = ON_THE_MAP.iter().find(|(name, _)| *name == part);
    // Something new counts as the rarest.
    let amount = known.or(ON_THE_MAP.last()).map_or(1, |(_, amount)| *amount);
    // Per percent of a percent, for numbers of a readable size.
    whole(10_000) / whole(amount)
}

/// The recipes and parts of the game, sorted by what the optimiser does with them.
struct Game<'a> {
    data: &'a GameData,
    /// Everything a factory can be made of, whatever is unlocked.
    steps: Vec<Step<'a>>,
    /// Each burns its first input. With the MW that one makes.
    generators: Vec<(Step<'a>, Q)>,
    /// What comes out of the ground.
    raw: Vec<&'a str>,
    fluids: HashSet<&'a str>,
}

impl<'a> Game<'a> {
    fn new(data: &'a GameData, multipliers: Option<&Multipliers>) -> Self {
        let takes: HashSet<&str> = data
            .recipes
            .iter()
            .filter(|r| r.parts.iter().any(|p| p.amount.0.is_negative()))
            .map(|r| r.machine.as_str())
            .collect();
        let mut raw = vec![];
        let mut steps = vec![];
        let mut generators = vec![];
        for recipe in data.recipes.iter().filter(|r| !r.ficsmas) {
            let made = recipe.parts.iter().find(|p| p.amount.0.is_positive());
            // What only ever makes something out of nothing digs it up.
            if !takes.contains(recipe.machine.as_str()) {
                let made = made.map(|made| made.part.as_str());
                raw.extend(made.filter(|made| !raw.contains(made)));
                continue;
            }
            let kind = NodeKind::Recipe {
                recipe: recipe.name.clone(),
            };
            let node = PlanNode::new(String::new(), None, kind);
            let Some(built) = machine(&node, data, multipliers) else {
                continue;
            };
            let runs = data.machines.iter().find(|m| m.name == recipe.machine);
            let power = recipe.average_power.as_ref();
            let power = power.or(runs.and_then(|m| m.average_power.as_ref()));
            let power = power.map(|p| p.0.clone()).unwrap_or_default();
            let side = |output: bool, rates: Vec<Q>| {
                let parts = recipe.parts.iter();
                let parts = parts.filter(|p| p.amount.0.is_positive() == output);
                parts.map(|p| p.part.as_str()).zip(rates).collect()
            };
            let mut step = Step {
                recipe,
                inputs: side(false, built.node.inputs),
                outputs: side(true, built.node.outputs),
                power: Q::zero(),
            };
            // A generator burns its fuel for the power, not for the waste.
            if power.is_positive() {
                generators.push((step, power));
            } else if made.is_some() {
                step.power = -power;
                steps.push(step);
            }
        }
        let fluids = data.parts.iter().filter(|p| p.fluid);
        Self {
            data,
            steps,
            generators,
            raw,
            fluids: fluids.map(|p| p.name.as_str()).collect(),
        }
    }

    /// The generators that make this product.
    fn generators<'s>(&'s self, product: &'s str) -> impl Iterator<Item = &'s (Step<'a>, Q)> + 's {
        let wanted = fuel(product);
        let burns = move |step: &Step| match (wanted, step.inputs.first()) {
            (Some(wanted), Some((fuel, _))) => wanted.is_empty() || wanted == *fuel,
            _ => false,
        };
        self.generators.iter().filter(move |(step, _)| burns(step))
    }
}

/// How much it is to allow all of this: the most important first.
fn burden(needs: &[Need]) -> [usize; 5] {
    let mut burden = [0; 5];
    for need in needs {
        match need {
            Need::Supply(_) => burden[0] += 1,
            Need::Avoided(_) => burden[1] += 1,
            Need::Tier(tier) => burden[2] += *tier as usize,
            Need::Alternate(_) => burden[3] += 1,
            Need::Resource(_) => burden[4] += 1,
        }
    }
    burden
}

struct Job<'a> {
    game: &'a Game<'a>,
    request: &'a Request,
    /// Those of the game, and the generators for the power that is asked for.
    steps: Vec<Step<'a>>,
    products: Vec<(&'a str, Q)>,
    available: Option<Vec<(&'a str, Option<Q>)>>,
    elsewhere: Vec<(&'a str, Option<Q>)>,
    /// 1 for 100%.
    clock: Q,
}

fn locked(request: &Request, recipe: &Recipe) -> bool {
    let unlocked = request.alternates.as_ref();
    recipe.alternate && unlocked.is_some_and(|all| !all.contains(&recipe.name))
}

/// 7 for `"7-1"`.
fn tier(text: &str) -> Option<u32> {
    text.split('-').next()?.parse().ok()
}

fn above(request: &Request, recipe: &Recipe) -> bool {
    let most = request.max_tier;
    most.is_some_and(|most| tier(&recipe.tier).is_none_or(|tier| tier > most))
}

impl<'a> Job<'a> {
    fn new(game: &'a Game<'a>, request: &'a Request) -> Result<Self, OptimiseError> {
        let invalid = OptimiseError::Invalid;
        let known = |name: &str| game.data.parts.iter().any(|p| p.name == name);
        let burnt = |name: &str| game.generators(name).next().is_some();
        let read = |entries: &'a [Entry],
                    power: bool|
         -> Result<Vec<(&'a str, Option<Q>)>, OptimiseError> {
            let mut seen = HashSet::new();
            let read = entries.iter().map(|e| {
                if !(known(&e.part) || power && burnt(&e.part)) || !seen.insert(&e.part) {
                    return Err(invalid("a part is unknown or there twice"));
                }
                let limit: Option<Q> = match e.per_minute.trim() {
                    "" => None,
                    text => Some(parse_typed(text).ok_or(invalid("not an amount"))?),
                };
                Ok((e.part.as_str(), limit))
            });
            read.collect()
        };
        let products = read(&request.products, true)?.into_iter();
        let products = products
            .map(|(part, rate)| Some((part, rate.filter(|r| r.is_positive())?)))
            .collect::<Option<Vec<_>>>()
            .filter(|all| !all.is_empty())
            .ok_or(invalid("a product has no amount"))?;
        // None of it is as good as not on the list.
        let some = |entries| -> Result<Vec<_>, OptimiseError> {
            let mut list = read(entries, false)?;
            list.retain(|(_, limit)| limit.as_ref().is_none_or(|limit| !limit.is_zero()));
            Ok(list)
        };
        let elsewhere = some(&request.elsewhere)?;
        let given = |part| elsewhere.iter().any(|(p, _)| *p == part);
        if products
            .iter()
            .any(|(p, _)| given(*p) || game.raw.contains(p))
        {
            return Err(invalid("a product comes from outside"));
        }
        let mut available = request.available.as_deref().map(some).transpose()?;
        if let Some(listed) = available.as_mut().filter(|_| request.others) {
            // Also what is entered as 0 is on the list.
            let typed = |part: &str| request.available.iter().flatten().any(|e| e.part == part);
            let others = game.raw.iter().filter(|part| !typed(part));
            listed.extend(others.map(|part| (*part, None)));
        }
        let clock = parse_typed(&request.clock).map(|percent| percent / whole(100));
        let clock = clock.filter(|c| (slowest()..=Q::new(5.into(), 2.into())).contains(c));
        if request.round.is_some_and(|r| r.decimals > MAX_DECIMALS) {
            return Err(invalid("too many decimals"));
        }
        let mut steps = game.steps.clone();
        for (product, _) in &products {
            steps.extend(game.generators(product).map(|(step, power)| {
                let mut step = step.clone();
                step.outputs.push((product, power.clone()));
                step
            }));
        }
        Ok(Self {
            game,
            request,
            steps,
            products,
            available,
            elsewhere,
            clock: clock.ok_or(invalid("not a clock speed"))?,
        })
    }

    fn avoids(&self, part: &str) -> bool {
        self.request.avoid.iter().any(|p| p == part)
    }

    /// What is only dug up, and not made out of other resources in a Converter. With the
    /// others unlimited there is no reason to, and what is entered would have no limit.
    fn mined(&self) -> Vec<&'a str> {
        // All of them: also what is entered as 0, and so not available.
        if self.request.others && self.available.is_some() {
            self.game.raw.clone()
        } else {
            vec![]
        }
    }

    fn model(&self, mined: &[&str]) -> Model<'a> {
        let steps = self.steps.iter().filter(|step| {
            let mut parts = step.inputs.iter().chain(&step.outputs);
            !(locked(self.request, step.recipe)
                || above(self.request, step.recipe)
                || parts.any(|(part, _)| self.avoids(part))
                || matches!(&step.outputs[..], [(only, _)] if mined.contains(only)))
        });
        let mined = |part, limit| Source {
            part,
            limit,
            weight: weight(part),
            raw: true,
        };
        let mut sources: Vec<Source> = match &self.available {
            Some(listed) => listed
                .iter()
                .map(|(part, limit)| mined(part, limit.clone()))
                .collect(),
            None => {
                let raw = self.game.raw.iter();
                raw.map(|part| mined(part, None)).collect()
            }
        };
        sources.retain(|s| !self.avoids(s.part));
        let elsewhere = self.elsewhere.iter();
        sources.extend(elsewhere.map(|(part, limit)| Source {
            part,
            limit: limit.clone(),
            weight: Q::zero(),
            raw: false,
        }));
        Model {
            steps: steps.cloned().collect(),
            sources,
            products: self.products.clone(),
            fluids: self.game.fluids.clone(),
        }
    }

    /// The best solutions, one for each goal, without parts left over where that is
    /// possible. `None` if there are none.
    fn best(
        &self,
        model: &Model,
        scale: &Q,
        over: bool,
        cancel: &AtomicBool,
    ) -> Result<Option<[Flow; 3]>, OptimiseError> {
        for [exact, free] in EXACT {
            let solve = |exact| -> Result<Option<Vec<Solved>>, SolveError> {
                let solve = |goal| {
                    let ask = Ask {
                        scale,
                        exact,
                        goal,
                        over,
                    };
                    model.cheapest(ask, cancel)
                };
                std::thread::scope(|scope| {
                    let runs = Goal::ALL.map(|goal| scope.spawn(move || solve(goal)));
                    let all = runs.map(|run| run.join().expect("solving does not panic"));
                    all.into_iter().collect()
                })
            };
            let Some(mut solved) = solve(free)? else {
                continue;
            };
            let left = |flow: Flow| flow.surplus.iter().any(|left| !left.is_zero());
            if solved.iter().any(|solved| left(solved.flow())) {
                // First, so that it is chosen if it is as good.
                let more = std::mem::take(&mut solved);
                solved = solve(exact)?.unwrap_or_default();
                solved.extend(more);
            }
            let mut found: Vec<Flow> = solved.iter().map(Solved::flow).collect();
            // A machine that hardly runs counts as a whole one, which no linear
            // program knows. So try to do without each step, for as long as it helps.
            // shortcut: finds a good answer, not always the very best; use branch
            // and bound if factories turn up that are clearly larger than needed.
            for (mut best, goal) in solved.into_iter().zip(Goal::ALL.into_iter().cycle()) {
                let mut flow = best.flow();
                let mut better = true;
                while std::mem::take(&mut better) {
                    for step in 0..model.steps.len() {
                        if flow.runs[step].is_zero() {
                            continue;
                        }
                        let Some(next) = best.without(step, cancel)? else {
                            continue;
                        };
                        let next_flow = next.flow();
                        let machines = |flow| self.whole_machines(model, flow, goal);
                        if model.over(&next_flow) <= model.over(&flow)
                            && machines(&next_flow) < machines(&flow)
                        {
                            (best, flow, better) = (next, next_flow, true);
                        }
                    }
                }
                found.push(flow);
            }
            let least = |goal| {
                let flows = found.iter();
                let best = flows.min_by(|a, b| self.compare(model, goal, a, b));
                best.expect("there is a solution").clone()
            };
            return Ok(Some(Goal::ALL.map(least)));
        }
        Ok(None)
    }

    /// The cheapest way to make some of the products, whatever the limits.
    fn some(
        model: &mut Model,
        goal: Goal,
        cancel: &AtomicBool,
    ) -> Result<Option<Flow>, SolveError> {
        for source in &mut model.sources {
            source.limit = None;
        }
        let ask = Ask {
            scale: &Q::one(),
            exact: Exact::Nothing,
            goal,
            over: false,
        };
        Ok(model.cheapest(ask, cancel)?.map(|solved| solved.flow()))
    }

    /// The request with some needs allowed, without limit.
    fn allowing(&self, needs: &[Need]) -> Request {
        let mut request = self.request.clone();
        for need in needs {
            need.allow(&mut request, "");
        }
        request
    }

    /// Why the products cannot be made at all.
    fn diagnose(&self, advise: bool, cancel: &AtomicBool) -> Result<Outcome, OptimiseError> {
        let mut part = self.products[0].0;
        for product in &self.products {
            let mut model = self.model(&self.mined());
            model.products = vec![product.clone()];
            if Self::some(&mut model, Goal::Resources, cancel)?.is_none() {
                part = product.0;
                break;
            }
        }
        let needs = if advise { self.needs(cancel)? } else { None };
        let fix = needs.map(|needs| self.fix(needs, cancel)).transpose()?;
        Ok(Outcome::Impossible {
            part: part.to_owned(),
            fix: fix.flatten(),
        })
    }

    /// What has to be allowed to make the products: as little as possible, so all of it
    /// is needed. `None` if nothing helps. Making everything out of SAM is no advice.
    fn needs(&self, cancel: &AtomicBool) -> Result<Option<Vec<Need>>, OptimiseError> {
        let steps = &self.steps;
        let given = |list: &[(&str, Option<Q>)], part| list.iter().any(|(p, _)| *p == part);
        let made = steps.iter().flat_map(|s| &s.outputs).map(|(part, _)| *part);
        let mut known: HashSet<&str> = made.chain(self.game.raw.iter().copied()).collect();
        known.extend(self.products.iter().map(|(part, _)| *part));
        known.extend(self.elsewhere.iter().map(|(part, _)| *part));
        // What no machine makes, and does not come from elsewhere either.
        let missing = |part: &str| !known.contains(part);
        let used = steps.iter().flat_map(|s| &s.inputs).map(|(part, _)| *part);
        let mut all = self.request.clone();
        for part in used.filter(|part| missing(part)).collect::<BTreeSet<_>>() {
            Need::Supply(part.to_owned()).allow(&mut all, "");
        }
        all.available = None;
        all.avoid.clear();
        all.alternates = None;
        all.max_tier = all.max_tier.map(|_| u32::MAX);
        let mut model = Job::new(self.game, &all)?.model(&self.game.raw);

        // The power stands in for what is not allowed. The resources that are not there
        // count for more.
        for step in &mut model.steps {
            let parts = || step.inputs.iter().chain(&step.outputs);
            let costs = [
                (parts().any(|(part, _)| missing(part)), 1_000_000_000),
                (parts().any(|(part, _)| self.avoids(part)), 1_000_000),
                (above(self.request, step.recipe), 1000),
                (locked(self.request, step.recipe), 1),
            ];
            let costs = costs.into_iter().filter(|(counts, _)| *counts);
            step.power = costs.map(|(_, cost)| whole(cost)).sum();
        }
        let listed = |part| self.available.as_ref().is_none_or(|all| given(all, part));
        for source in &mut model.sources {
            if !listed(source.part) {
                source.weight = source.over_weight() * whole(1000);
            }
        }

        // The one with the fewest resources, or with the least of what is not allowed. If
        // it is as much to ask, the one with the fewest recipes.
        // shortcut: compares these two; try every combination if better ones turn up.
        let mut found = None;
        for goal in [Goal::Resources, Goal::Power] {
            let Some(flow) = Self::some(&mut model, goal, cancel)? else {
                return Ok(None);
            };
            let mut needs = BTreeSet::new();
            let mut highest = None;
            let steps = model.steps.iter().zip(&flow.runs);
            for (step, _) in steps.filter(|(_, run)| !run.is_zero()) {
                if locked(self.request, step.recipe) {
                    needs.insert(Need::Alternate(step.recipe.name.clone()));
                }
                if above(self.request, step.recipe) {
                    highest = highest.max(tier(&step.recipe.tier));
                }
                let parts = step.inputs.iter().chain(&step.outputs);
                let avoided = parts.filter(|(part, _)| self.avoids(part));
                needs.extend(avoided.map(|(part, _)| Need::Avoided((*part).to_owned())));
            }
            let sources = model.sources.iter().zip(&flow.taken);
            for (Source { part, .. }, _) in sources.filter(|(_, taken)| !taken.is_zero()) {
                if missing(part) {
                    needs.insert(Need::Supply((*part).to_owned()));
                } else if !given(&self.elsewhere, part) && !listed(part) {
                    needs.insert(Need::Resource((*part).to_owned()));
                }
            }
            let mut needs: Vec<Need> = needs.into_iter().collect();
            if let (Some(most), Some(highest)) = (self.request.max_tier, highest) {
                let first = needs.partition_point(|n| *n < Need::Tier(0));
                needs.splice(first..first, (most + 1..=highest).rev().map(Need::Tier));
            }
            let needs = self.fewer(needs, cancel)?;
            let recipes = flow.runs.iter().filter(|run| !run.is_zero()).count();
            let next = (burden(&needs), recipes, needs);
            found = Some(found.map_or(next.clone(), |before| next.min(before)));
        }
        Ok(found.map(|(.., needs)| needs))
    }

    /// Without each that is not needed after all, the worst first.
    fn fewer(&self, mut needs: Vec<Need>, cancel: &AtomicBool) -> Result<Vec<Need>, OptimiseError> {
        let mut at = 0;
        while at < needs.len() {
            let mut fewer = needs.clone();
            fewer.remove(at);
            let request = self.allowing(&fewer);
            let mut model = Job::new(self.game, &request)?.model(&self.game.raw);
            if Self::some(&mut model, Goal::Resources, cancel)?.is_some() {
                needs = fewer;
            } else {
                at += 1;
            }
        }
        Ok(needs)
    }

    /// How much of each need it takes to make what is asked, or as much as there can be
    /// with what there is. `None` if it does not work out.
    fn fix(&self, needs: Vec<Need>, cancel: &AtomicBool) -> Result<Option<Fix>, OptimiseError> {
        let request = self.allowing(&needs);
        let job = Job::new(self.game, &request)?;
        let model = job.model(&self.game.raw);
        // As asked if what there is does not limit it.
        let most = job.most(&model, cancel)?.unwrap_or_else(Q::one);
        // The limits of what comes from elsewhere may be too low as well.
        let rates = self.available.is_none();
        let (scale, over) = match job.round(&most) {
            (scale, _) if scale.is_zero() => (most, rates),
            (scale, over) => (scale, over || rates),
        };
        let Some([flow, ..]) = job.best(&model, &scale, over, cancel)? else {
            return Ok(None);
        };
        let taken = |part: &str| -> Q {
            let sources = model.sources.iter().zip(&flow.taken);
            let taken = sources.filter(|(s, _)| s.part == part);
            taken.map(|(_, taken)| taken).sum()
        };
        let made = |part: &str| -> Q {
            let steps = model.steps.iter().zip(&flow.runs);
            let made = steps.flat_map(|(step, run)| step.outputs.iter().map(move |o| (o, run)));
            let made = made.filter(|((p, _), _)| *p == part);
            made.map(|((_, rate), run)| rate * run).sum()
        };
        let mut changes: Vec<Change> = vec![];
        for need in needs {
            let per_minute = match &need {
                Need::Tier(_) | Need::Alternate(_) => None,
                Need::Avoided(part) => Some(taken(part) + made(part)),
                Need::Supply(part) | Need::Resource(part) => Some(taken(part)),
            };
            let per_minute = per_minute.map(Amount);
            changes.push(Change { need, per_minute });
        }
        let over = model.sources.iter().zip(&flow.over);
        for (source, _) in over.filter(|(_, over)| rates && over.is_positive()) {
            changes.push(Change {
                need: Need::Supply(source.part.to_owned()),
                per_minute: Some(Amount(taken(source.part))),
            });
        }

        // Only advise what works.
        let mut request = self.request.clone();
        for Change { need, per_minute } in &changes {
            let limit = per_minute.as_ref().map(ToString::to_string);
            need.allow(&mut request, &limit.unwrap_or_default());
        }
        let makes = match Job::new(self.game, &request)?.run(false, cancel)? {
            Outcome::Designs { mut designs } => designs.swap_remove(0).products,
            // It can be made, and this says itself what to choose next.
            Outcome::Nothing { .. } | Outcome::Unlimited { .. } => vec![],
            _ => return Ok(None),
        };
        Ok(Some(Fix { changes, makes }))
    }

    /// How often the products can be made: once if that is what is asked, `None` if
    /// nothing limits it.
    fn most(&self, model: &Model, cancel: &AtomicBool) -> Result<Option<Q>, SolveError> {
        if self.available.is_none() {
            return Ok(Some(Q::one()));
        }
        for [_, free] in EXACT {
            let most = model.most(free, cancel)?;
            if most.as_ref().is_none_or(|most| !most.is_zero()) {
                return Ok(most);
            }
        }
        Ok(Some(Q::zero()))
    }

    fn step(&self, round: Round) -> Q {
        let rates: Vec<Q> = self.products.iter().map(|(_, rate)| rate.clone()).collect();
        step(&rates, round.decimals)
    }

    /// The round scale for this one, and whether that may take a little more than there is.
    fn round(&self, scale: &Q) -> (Q, bool) {
        let Some(round) = self.request.round else {
            return (scale.clone(), false);
        };
        let step = self.step(round);
        let steps = scale / &step;
        let steps = if round.up {
            steps.ceil()
        } else {
            steps.floor()
        };
        (steps * step, round.up && self.available.is_some())
    }

    /// `advise` is whether to look for what to change if it is not possible.
    fn run(&self, advise: bool, cancel: &AtomicBool) -> Result<Outcome, OptimiseError> {
        let mut model = self.model(&self.mined());
        let Some(most) = self.most(&model, cancel)? else {
            // What it can be made of without end.
            model.sources.retain(|s| s.limit.is_none());
            let flow = Self::some(&mut model, Goal::Resources, cancel)?;
            let taken = flow.map(|flow| flow.taken).unwrap_or_default();
            let parts = model.sources.iter().zip(&taken);
            let parts = parts.filter(|(_, taken)| !taken.is_zero());
            return Ok(Outcome::Unlimited {
                parts: parts.map(|(s, _)| s.part.to_owned()).collect(),
            });
        };
        if most.is_zero() {
            return self.diagnose(advise, cancel);
        }
        let (scale, over) = self.round(&most);
        if let Some(round) = self.request.round.filter(|_| scale.is_zero()) {
            let most = model.most(Exact::Nothing, cancel)?;
            if most.is_some_and(|most| most.is_zero()) {
                return self.diagnose(advise, cancel);
            }
            let step = self.step(round);
            let least = self.products.iter().map(|(_, rate)| Amount(rate * &step));
            return Ok(Outcome::Nothing {
                least: least.collect(),
            });
        }
        let Some(flows) = self.best(&model, &scale, over, cancel)? else {
            // Too much, or not possible at all.
            let most = model.most(Exact::Nothing, cancel)?.unwrap_or_default();
            if most.is_zero() {
                return self.diagnose(advise, cancel);
            }
            let limited = model.sources.iter().filter(|s| s.limit.is_some());
            let parts = limited.map(|s| s.part.to_owned()).collect();
            let fix = if advise {
                self.fix(vec![], cancel)?
            } else {
                None
            };
            return Ok(Outcome::Short {
                percent: Amount(most / scale * whole(100)),
                parts,
                fix,
            });
        };
        let designs = Goal::ALL.into_iter().zip(&flows);
        let designs = designs.map(|(goal, flow)| self.design(&model, goal, &scale, flow, cancel));
        Ok(Outcome::Designs {
            designs: designs.collect::<Result<_, _>>()?,
        })
    }
}

/// The scale of which every multiple gives amounts with at most `decimals` decimals.
fn step(rates: &[Q], decimals: u32) -> Q {
    let shared = rates.iter().fold(Q::zero(), |mut a, b| {
        let mut b = b.clone();
        while !b.is_zero() {
            (a, b) = (b.clone(), a % b);
        }
        a
    });
    (shared * whole(10).pow(decimals as i32)).recip()
}

/// What a request can name.
#[derive(Debug, Serialize)]
pub struct Catalogue {
    pub products: Vec<String>,
    /// The power that can be asked for from one fuel, each with its generator.
    pub power: BTreeMap<String, String>,
    /// What comes out of the ground.
    pub raw: Vec<String>,
    /// The highest there is.
    pub tier: u32,
}

pub fn catalogue(data: &GameData) -> Catalogue {
    let game = Game::new(data, None);
    let tiers = data.recipes.iter().filter_map(|r| tier(&r.tier));
    let made = |part: &str| {
        let mut made = game.steps.iter().flat_map(|step| &step.outputs);
        made.any(|(p, _)| *p == part)
    };
    let names = data.parts.iter().map(|p| p.name.as_str());
    let products = names.filter(|part| made(part) && !game.raw.contains(part));
    let power = game.generators.iter().filter_map(|(step, _)| {
        let (fuel, _) = step.inputs.first()?;
        let found = made(fuel) || game.raw.contains(fuel);
        found.then(|| (format!("{POWER}:{fuel}"), step.recipe.machine.clone()))
    });
    Catalogue {
        power: power.collect(),
        products: products.map(str::to_owned).collect(),
        raw: game.raw.iter().map(|part| (*part).to_owned()).collect(),
        tier: tiers.max().unwrap_or(0),
    }
}

/// The best factories for a request.
pub fn optimise(
    request: &Request,
    data: &GameData,
    cancel: &AtomicBool,
) -> Result<Outcome, OptimiseError> {
    let game = Game::new(data, request.multipliers.as_ref());
    Job::new(&game, request)?.run(true, cancel)
}
