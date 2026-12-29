//! Designs a factory: picks the recipes that make the asked products with the fewest
//! resources, the fewest machines or the least power.

mod design;
mod model;

use std::collections::{BTreeSet, HashSet};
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
use crate::{Amount, GameData, Recipe};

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
    /// With `available` only the proportions between them count.
    pub products: Vec<Entry>,
    /// Make as much as possible from these resources, and from no others.
    pub available: Option<Vec<Entry>>,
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
    /// It cannot be made, unless all of this is allowed. Nothing if that does not
    /// help either.
    Impossible { part: String, needs: Vec<Need> },
    /// The limits of the supplies are enough for this part of it, in percent.
    Short { percent: Amount, parts: Vec<String> },
    /// None of the parts it is made from has a limit.
    Unlimited,
    /// Rounded down there is nothing left. This is the least that is round.
    Nothing { least: Vec<Amount> },
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(tag = "type", content = "name", rename_all = "camelCase")]
pub enum Need {
    /// A locked alternate recipe.
    Alternate(String),
    /// A part that is to be avoided.
    Avoided(String),
    /// Something of a higher tier.
    Tier(String),
    /// A resource that is not available.
    Resource(String),
    /// A part that no machine makes.
    Supply(String),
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
    /// What comes out of the ground.
    raw: Vec<&'a str>,
    fluids: HashSet<&'a str>,
}

/// What a request can forbid.
#[derive(Clone, Copy, PartialEq)]
enum Rule {
    Tier,
    Alternates,
    Available,
    Avoid,
    /// What no machine makes has to be on the list of parts from elsewhere.
    Supply,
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
        for recipe in &data.recipes {
            let made = recipe.parts.iter().find(|p| p.amount.0.is_positive());
            let Some(made) = made.filter(|_| !recipe.ficsmas) else {
                continue;
            };
            // What only ever makes something out of nothing digs it up.
            if !takes.contains(recipe.machine.as_str()) {
                if !raw.contains(&made.part.as_str()) {
                    raw.push(made.part.as_str());
                }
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
            // A generator burns its fuel for the power, not for the waste.
            if power.is_positive() {
                continue;
            }
            let side = |output: bool, rates: Vec<Q>| {
                let parts = recipe.parts.iter();
                let parts = parts.filter(|p| p.amount.0.is_positive() == output);
                parts.map(|p| p.part.as_str()).zip(rates).collect()
            };
            steps.push(Step {
                recipe,
                inputs: side(false, built.node.inputs),
                outputs: side(true, built.node.outputs),
                power: -power,
            });
        }
        let fluids = data.parts.iter().filter(|p| p.fluid);
        Self {
            data,
            steps,
            raw,
            fluids: fluids.map(|p| p.name.as_str()).collect(),
        }
    }
}

struct Job<'a> {
    game: &'a Game<'a>,
    request: &'a Request,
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
        let read = |entries: &'a [Entry]| -> Result<Vec<(&'a str, Option<Q>)>, OptimiseError> {
            let mut seen = HashSet::new();
            let read = entries.iter().map(|e| {
                if !known(&e.part) || !seen.insert(&e.part) {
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
        let products = read(&request.products)?.into_iter();
        let products = products
            .map(|(part, rate)| Some((part, rate.filter(|r| r.is_positive())?)))
            .collect::<Option<Vec<_>>>()
            .filter(|all| !all.is_empty())
            .ok_or(invalid("a product has no amount"))?;
        // None of it is as good as not on the list.
        let some = |entries| -> Result<Vec<_>, OptimiseError> {
            let mut list = read(entries)?;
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
        let clock = parse_typed(&request.clock).map(|percent| percent / whole(100));
        let clock = clock.filter(|c| (slowest()..=Q::new(5.into(), 2.into())).contains(c));
        if request.round.is_some_and(|r| r.decimals > MAX_DECIMALS) {
            return Err(invalid("too many decimals"));
        }
        Ok(Self {
            game,
            request,
            products,
            available: request.available.as_deref().map(some).transpose()?,
            elsewhere,
            clock: clock.ok_or(invalid("not a clock speed"))?,
        })
    }

    fn avoids(&self, part: &str) -> bool {
        self.request.avoid.iter().any(|p| p == part)
    }

    fn model(&self, lifted: &[Rule]) -> Model<'a> {
        let holds = |rule| !lifted.contains(&rule);
        let steps = self.game.steps.iter().filter(|step| {
            let mut parts = step.inputs.iter().chain(&step.outputs);
            !(holds(Rule::Alternates) && locked(self.request, step.recipe)
                || holds(Rule::Tier) && above(self.request, step.recipe)
                || holds(Rule::Avoid) && parts.any(|(part, _)| self.avoids(part)))
        });
        let steps: Vec<Step<'a>> = steps.cloned().collect();

        let free = |part| Source {
            part,
            limit: None,
            weight: Q::zero(),
        };
        let mut sources = vec![];
        match self.available.as_ref().filter(|_| holds(Rule::Available)) {
            Some(listed) => sources.extend(listed.iter().map(|(part, limit)| Source {
                limit: limit.clone(),
                weight: weight(part),
                part,
            })),
            None => sources.extend(self.game.raw.iter().map(|part| Source {
                weight: weight(part),
                ..free(*part)
            })),
        }
        if holds(Rule::Avoid) {
            sources.retain(|s| !self.avoids(s.part));
        }
        sources.extend(self.elsewhere.iter().map(|(part, limit)| Source {
            limit: limit.clone(),
            ..free(*part)
        }));
        if !holds(Rule::Supply) {
            let made = steps.iter().flat_map(|s| &s.outputs).map(|(part, _)| *part);
            let given = sources.iter().map(|s| s.part);
            let known: HashSet<&str> = made.chain(given).chain(self.game.raw.clone()).collect();
            let used = steps.iter().flat_map(|s| &s.inputs).map(|(part, _)| *part);
            let missing: BTreeSet<&str> = used.filter(|part| !known.contains(part)).collect();
            // Dear, so that no more kinds are asked for than needed.
            sources.extend(missing.into_iter().map(|part| Source {
                weight: whole(1_000_000),
                ..free(part)
            }));
        }
        Model {
            steps,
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

    /// Why the products cannot be made at all.
    fn diagnose(&self, cancel: &AtomicBool) -> Result<Outcome, OptimiseError> {
        // One at a time, and then together.
        use Rule::{Alternates, Available, Avoid, Supply, Tier};
        let ways: [&[Rule]; 7] = [
            &[Tier],
            &[Alternates],
            &[Available],
            &[Avoid],
            &[Supply],
            &[Tier, Alternates, Available, Avoid],
            &[Tier, Alternates, Available, Avoid, Supply],
        ];
        let one = Q::one();
        let mut worst = None;
        for product in &self.products {
            let alone = |lifted: &[Rule]| {
                let mut model = self.model(lifted);
                model.products = vec![(product.0, Q::one())];
                let ask = Ask {
                    scale: &one,
                    exact: Exact::Nothing,
                    goal: Goal::Resources,
                    over: true,
                };
                let flow = model.cheapest(ask, cancel);
                flow.map(|flow| flow.map(|flow| self.needs(&model, &flow.flow())))
            };
            // Any amount will do, whatever the limits.
            if alone(&[])?.is_some() {
                continue;
            }
            for lifted in ways {
                if let Some(needs) = alone(lifted)? {
                    return Ok(Outcome::Impossible {
                        part: product.0.to_owned(),
                        needs,
                    });
                }
            }
            worst = Some(product.0);
        }
        Ok(Outcome::Impossible {
            part: worst.unwrap_or(self.products[0].0).to_owned(),
            needs: vec![],
        })
    }

    /// What of a solution the request does not allow.
    fn needs(&self, model: &Model, flow: &Flow) -> Vec<Need> {
        let mut needs = BTreeSet::new();
        for (step, _) in model
            .steps
            .iter()
            .zip(&flow.runs)
            .filter(|s| !s.1.is_zero())
        {
            let name = &step.recipe.name;
            if locked(self.request, step.recipe) {
                needs.insert(Need::Alternate(name.clone()));
            }
            if above(self.request, step.recipe) {
                needs.insert(Need::Tier(name.clone()));
            }
            let parts = step.inputs.iter().chain(&step.outputs);
            let avoided = parts.filter(|(part, _)| self.avoids(part));
            needs.extend(avoided.map(|(part, _)| Need::Avoided((*part).to_owned())));
        }
        let given = |list: &[(&str, Option<Q>)], part| list.iter().any(|(p, _)| *p == part);
        for (source, _) in model
            .sources
            .iter()
            .zip(&flow.taken)
            .filter(|s| !s.1.is_zero())
        {
            let part = source.part;
            if self.avoids(part) {
                needs.insert(Need::Avoided(part.to_owned()));
            }
            if given(&self.elsewhere, part) {
                continue;
            }
            let listed = self.available.as_ref().is_none_or(|all| given(all, part));
            if !self.game.raw.contains(&part) {
                needs.insert(Need::Supply(part.to_owned()));
            } else if !listed {
                needs.insert(Need::Resource(part.to_owned()));
            }
        }
        needs.into_iter().collect()
    }

    fn run(&self, cancel: &AtomicBool) -> Result<Outcome, OptimiseError> {
        let model = self.model(&[]);
        // How often the products are made: once, or as often as there can be.
        let mut scale = Q::one();
        if self.available.is_some() {
            for [_, free] in EXACT {
                let Some(most) = model.most(free, cancel)? else {
                    return Ok(Outcome::Unlimited);
                };
                scale = most;
                if !scale.is_zero() {
                    break;
                }
            }
            if scale.is_zero() {
                return self.diagnose(cancel);
            }
        }
        let mut over = false;
        if let Some(round) = self.request.round {
            let rates: Vec<Q> = self.products.iter().map(|(_, rate)| rate.clone()).collect();
            let step = step(&rates, round.decimals);
            let steps = &scale / &step;
            let steps = if round.up {
                steps.ceil()
            } else {
                steps.floor()
            };
            if steps.is_zero() {
                let most = model.most(Exact::Nothing, cancel)?;
                if most.is_some_and(|most| most.is_zero()) {
                    return self.diagnose(cancel);
                }
                let least = rates.iter().map(|rate| Amount(rate * &step));
                return Ok(Outcome::Nothing {
                    least: least.collect(),
                });
            }
            // It takes a little more than there is to get there.
            over = round.up && self.available.is_some();
            scale = steps * step;
        }
        let Some(flows) = self.best(&model, &scale, over, cancel)? else {
            // Too much, or not possible at all.
            let most = model.most(Exact::Nothing, cancel)?.unwrap_or_default();
            if most.is_zero() {
                return self.diagnose(cancel);
            }
            let limited = model.sources.iter().filter(|s| s.limit.is_some());
            return Ok(Outcome::Short {
                percent: Amount(most / scale * whole(100)),
                parts: limited.map(|s| s.part.to_owned()).collect(),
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
    Catalogue {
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
    Job::new(&game, request)?.run(cancel)
}
