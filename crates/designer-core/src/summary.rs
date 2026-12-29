//! What a factory adds up to: power, sink points, build costs and part totals,
//! from a plan and its numbers.

use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};

use num_rational::BigRational as Q;
use num_traits::{One, Signed, ToPrimitive, Zero};
use serde::{Deserialize, Serialize};

use crate::amount::parse_typed;
use crate::calc::issues::misfit;
use crate::calc::{machine, Built, CalcResult};
use crate::plan::{NodeKind, Plan, PlanError, PlanNode, PortRef};
use crate::settings::SummaryScope;
use crate::{Amount, GameData, Machine, Recipe};

/// Which part of the factory to add up.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Selection {
    pub scope: SummaryScope,
    /// The opened outpost, `None` at the top level.
    pub level: Option<String>,
    /// The selected nodes of that canvas.
    pub selected: Vec<String>,
}

/// Power is a fraction, or a decimal where an overclock made it inexact.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    /// The machines of each node, for one copy of the blueprints around it.
    pub nodes: BTreeMap<String, NodeSummary>,
    /// Of the scope, as all that follows. By name.
    pub parts: Vec<PartTotals>,
    pub power: PowerTotals,
    /// Sink points per minute.
    pub points: Amount,
    pub machines: Vec<MachineCount>,
    /// The most first.
    pub costs: Vec<PartAmount>,
    /// Machines in the scope that are left out: they have no number.
    pub unknown: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NodeSummary {
    /// Machines.
    pub count: Amount,
    /// Percent.
    pub clock: Amount,
    pub power: Option<NodePower>,
    pub input_points: Amount,
    pub output_points: Amount,
    pub cost: Vec<PartAmount>,
}

#[derive(Debug, Serialize)]
pub struct NodePower {
    /// Made rather than used.
    pub made: bool,
    pub average: String,
    /// The most that is used, or the least that is made.
    pub peak: String,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PowerTotals {
    pub used_average: String,
    pub used_max: String,
    /// Made, before the augmenters.
    pub made_average: String,
    pub made_min: String,
    /// What all augmenters of the plan add, in percent.
    pub boost: Amount,
    pub boosted_average: String,
    pub boosted_min: String,
    /// Boosted made less used.
    pub net_average: String,
    pub net_min: String,
}

/// Per minute. What comes in (`mined` to `from_storage`) adds up to what goes
/// out (`consumed` to `into_storage`).
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PartTotals {
    pub part: String,
    pub tier: String,
    /// Made by machines that take no parts.
    pub mined: Amount,
    pub produced: Amount,
    /// From outside the scope.
    pub incoming: Amount,
    /// Open inputs.
    pub unmade: Amount,
    pub from_storage: Amount,
    pub consumed: Amount,
    /// To outside the scope.
    pub outgoing: Amount,
    /// Open outputs.
    pub unused: Amount,
    pub sunk: Amount,
    pub into_storage: Amount,
    /// Sink points per minute.
    pub points: Amount,
    /// The machines that make or use it.
    pub nodes: BTreeSet<String>,
}

impl PartTotals {
    /// What gets in and not out is an open output, the reverse an open input.
    fn open(&mut self, rest: Q) {
        if rest.is_positive() {
            self.unused.0 += rest;
        } else {
            self.unmade.0 -= rest;
        }
    }
}

#[derive(Debug, Serialize)]
pub struct MachineCount {
    pub name: String,
    /// Percent.
    pub clock: Amount,
    pub count: Amount,
    /// Whole machines.
    pub built: Amount,
}

#[derive(Debug, Serialize)]
pub struct PartAmount {
    pub part: String,
    pub amount: Amount,
}

/// An amount of power: a fraction plus what only a float can hold.
#[derive(Debug, Clone, Default)]
struct Watts {
    exact: Q,
    rough: f64,
}

impl Watts {
    fn add(&mut self, other: &Watts, times: &Q) {
        self.exact += &other.exact * times;
        if other.rough != 0.0 {
            self.rough += other.rough * float(times);
        }
    }

    fn text(&self) -> String {
        if self.rough == 0.0 {
            return self.exact.to_string();
        }
        let text = format!("{:.9}", float(&self.exact) + self.rough);
        text.trim_end_matches('0').trim_end_matches('.').to_owned()
    }
}

fn float(q: &Q) -> f64 {
    q.to_f64().unwrap_or(f64::MAX)
}

/// Exact where it can be.
fn raise(base: &Q, exponent: &Q) -> Result<Q, f64> {
    if base.is_one() {
        return Ok(Q::one());
    }
    match exponent.to_integer().to_i32() {
        Some(whole) if exponent.is_integer() => Ok(base.pow(whole)),
        _ => Err(float(base).powf(float(exponent))),
    }
}

/// MW that a machine still uses while it stands still, at any clock speed.
pub(crate) fn standby() -> Q {
    Q::new(1.into(), 10.into())
}

/// Of one machine: its power, on average and at its peak.
#[derive(Default)]
struct Draw {
    made: bool,
    average: Watts,
    peak: Watts,
    /// What it still uses while it stands still.
    idle: Watts,
}

impl Draw {
    /// The average and the peak of `count` machines, of which `built` are placed.
    /// The part of a machine too many stands still, but can peak all the same.
    fn of(&self, count: &Q, built: &Q) -> [Watts; 2] {
        let [mut average, mut peak] = <[Watts; 2]>::default();
        average.add(&self.average, count);
        if self.made {
            peak.add(&self.peak, count);
        } else {
            average.add(&self.idle, &(built - count.max(&Q::zero())));
            peak.add(&self.peak, built);
        }
        [average, peak]
    }
}

/// `None` if it neither takes nor gives power.
fn draw(
    node: &PlanNode,
    built: &Built,
    member: &Machine,
    recipe: Option<&Recipe>,
    clock: &Q,
    multiplier: &Q,
) -> Option<Draw> {
    let amount = |a: &Option<Amount>| a.as_ref().map(|a| a.0.clone());
    let average = recipe
        .and_then(|r| amount(&r.average_power))
        .or_else(|| amount(&member.average_power));
    let low = recipe
        .and_then(|r| amount(&r.min_power))
        .or_else(|| amount(&member.min_power));
    let base = amount(&member.base_power);
    let average = base.clone().or(average)?;
    let low = base.or(low).unwrap_or_else(|| average.clone());
    let made = !average.is_negative() && !low.is_negative();

    let exponent = amount(&member.overclock_power_exponent).unwrap_or_else(Q::one);
    let mut factors = vec![raise(clock, &exponent)];
    let mut scale = built.power_ratio.clone();
    let mut idle = Watts::default();
    if !made {
        idle.exact = multiplier * standby();
        let shards = Q::from_integer(node.shards.unwrap_or(0).into());
        let boost = amount(&member.production_shard_multiplier).unwrap_or_default();
        let power = amount(&member.production_shard_power_exponent).unwrap_or_else(Q::one);
        factors.push(raise(&(Q::one() + shards * boost), &power));
        // Used power is negative in the data.
        scale *= -multiplier;
    }
    let mut factor = Watts {
        exact: Q::one(),
        rough: 0.0,
    };
    if factors.iter().all(Result::is_ok) {
        factor.exact = factors.into_iter().flatten().product();
    } else {
        factor.exact = Q::zero();
        let floats = factors
            .into_iter()
            .map(|f| f.map_or_else(|f| f, |q| float(&q)));
        factor.rough = floats.product();
    }
    let watts = |base: Q| {
        let mut watts = Watts::default();
        watts.add(&factor, &(base * &scale));
        watts
    };
    Some(Draw {
        made,
        average: watts(average),
        peak: watts(low),
        idle,
    })
}

/// A port as the numbers are keyed: a node, whether it is an output, and which.
type Key<'a> = (&'a str, bool, u32);

fn key(end: &PortRef, from: bool) -> Key<'_> {
    // The inner face of an input gives parts, like an output.
    (end.node.as_str(), from != end.inside, end.port)
}

fn number<'a>(result: &'a CalcResult, (node, output, port): Key) -> Option<&'a Q> {
    let side = if output { "out" } else { "in" };
    let amount = result.ports.get(&format!("{node}:{side}:{port}"));
    amount.and_then(Option::as_ref).map(|a| &a.0)
}

/// The ids of the machines in the scope, and of the outposts that are opened.
fn inside<'a>(
    selection: &'a Selection,
    contents: &HashMap<Option<&str>, Vec<&'a PlanNode>>,
    nodes: &HashMap<&str, &'a PlanNode>,
) -> HashSet<&'a str> {
    let outpost = |n: &PlanNode| matches!(n.kind, NodeKind::Outpost { .. });
    let level = selection.level.as_deref();
    let selected = selection.selected.iter();
    let selected = selected.filter_map(|id| nodes.get(id.as_str()).copied());
    let mut all = HashSet::new();
    let mut open: Vec<&PlanNode> = Vec::new();
    match selection.scope {
        SummaryScope::Everything => open.extend(contents.get(&None).into_iter().flatten()),
        SummaryScope::Outpost => {
            all.extend(level);
            let here = contents.get(&level).into_iter().flatten();
            all.extend(here.filter(|n| !outpost(n)).map(|n| n.id.as_str()));
        }
        SummaryScope::OutpostBelow => {
            all.extend(level);
            open.extend(contents.get(&level).into_iter().flatten());
        }
        SummaryScope::Selected => {
            all.extend(selected.filter(|n| !outpost(n)).map(|n| n.id.as_str()));
        }
        SummaryScope::SelectedBelow => open.extend(selected),
    }
    while let Some(node) = open.pop() {
        all.insert(node.id.as_str());
        open.extend(contents.get(&Some(node.id.as_str())).into_iter().flatten());
    }
    all
}

pub fn summarise(
    plan: &Plan,
    data: &GameData,
    result: &CalcResult,
    selection: &Selection,
) -> Result<Summary, PlanError> {
    plan.validate()?;
    let mut contents: HashMap<Option<&str>, Vec<&PlanNode>> = HashMap::new();
    let mut nodes = HashMap::new();
    for node in &plan.nodes {
        contents
            .entry(node.parent.as_deref())
            .or_default()
            .push(node);
        nodes.insert(node.id.as_str(), node);
    }
    let scope = inside(selection, &contents, &nodes);
    let value = |id: &str| result.values.get(id).and_then(Option::as_ref);

    // Per canvas how often it is there, and how often it is built. Absent: unknown.
    let mut copies = HashMap::from([(None, (Q::one(), Q::one()))]);
    let mut open: Vec<Option<&str>> = vec![None];
    while let Some(canvas) = open.pop() {
        for node in contents.get(&canvas).into_iter().flatten() {
            let NodeKind::Outpost { blueprint, .. } = node.kind else {
                continue;
            };
            let id = node.id.as_str();
            open.push(Some(id));
            let Some((all, built)) = copies.get(&canvas).cloned() else {
                continue;
            };
            if !blueprint {
                copies.insert(Some(id), (all, built));
            } else if let Some(count) = value(id) {
                let whole = count.0.ceil().max(Q::zero());
                copies.insert(Some(id), (all * &count.0, built * whole));
            }
        }
    }

    // What the connections say: the parts of special ports, and what each port
    // gets and gives.
    let mut parts_of: HashMap<Key, &str> = HashMap::new();
    let mut parts_at: HashMap<&str, &str> = HashMap::new();
    let mut fed: HashMap<Key, Q> = HashMap::new();
    let mut taken: HashMap<Key, Q> = HashMap::new();
    let mut totals: BTreeMap<&str, PartTotals> = BTreeMap::new();
    for connection in &plan.connections {
        let (from, to) = (&connection.from, &connection.to);
        let ends = [from, to].map(|end| nodes[end.node.as_str()]);
        if misfit(connection, ends, data).is_some() {
            continue;
        }
        let part = connection.part.as_str();
        if !part.is_empty() {
            for (end, from) in [(from, true), (to, false)] {
                parts_of.entry(key(end, from)).or_insert(part);
                parts_at.entry(end.node.as_str()).or_insert(part);
            }
        }
        let Some(Some(flow)) = result.flows.get(&connection.id) else {
            continue;
        };
        let canvas = if from.inside {
            Some(from.node.as_str())
        } else {
            nodes[from.node.as_str()].parent.as_deref()
        };
        let Some((times, _)) = copies.get(&canvas) else {
            continue;
        };
        let amount = &flow.0 * times;
        *taken.entry(key(from, true)).or_default() += &amount;
        *fed.entry(key(to, false)).or_default() += &amount;
        let leaves = scope.contains(from.node.as_str());
        if leaves == scope.contains(to.node.as_str()) || part.is_empty() {
            continue;
        }
        let total = totals.entry(part).or_default();
        if leaves {
            total.outgoing.0 += amount;
        } else {
            total.incoming.0 += amount;
        }
    }

    let points: HashMap<&str, Q> = data
        .parts
        .iter()
        .map(|p| (p.name.as_str(), Q::from_integer(p.sink_points.into())))
        .collect();
    let point = |part: &str| points.get(part).cloned().unwrap_or_default();
    let multiplier = plan.multipliers.as_ref();
    let power_multiplier = multiplier
        .and_then(|m| m.power.as_deref())
        .and_then(parse_typed)
        .unwrap_or_else(Q::one);
    let hundred = Q::from_integer(100.into());

    let mut summary = Summary::default();
    let [mut used, mut used_peak, mut made, mut made_low] = <[Watts; 4]>::default();
    let mut boost = Q::zero();
    let mut types: BTreeMap<(&str, Q), (Q, Q)> = BTreeMap::new();
    let mut costs: BTreeMap<&str, Q> = BTreeMap::new();

    for node in &plan.nodes {
        let id = node.id.as_str();
        let in_scope = scope.contains(id);
        // An outpost's ports are counted along with what is inside it.
        let outpost = matches!(node.kind, NodeKind::Outpost { .. });
        let canvas = node.parent.as_deref();
        let times = copies.get(&canvas);

        let recipe = match &node.kind {
            NodeKind::Recipe { recipe } => data.recipes.iter().find(|r| r.name == *recipe),
            _ => None,
        };
        // The inputs and outputs of a recipe, in the order of its ports.
        let sides = recipe.map(|r| {
            let parts = r.parts.iter();
            let (inputs, outputs): (Vec<_>, Vec<_>) = parts.partition(|p| p.amount.0.is_negative());
            [inputs, outputs]
        });
        let (inputs, outputs) = match &sides {
            Some([inputs, outputs]) => (inputs.len() as u32, outputs.len() as u32),
            None => node.kind.ports().unwrap_or_default(),
        };
        let part_of = |port: Key<'_>| -> Option<&str> {
            let (_, output, index) = port;
            match &sides {
                Some(sides) => sides[usize::from(output)]
                    .get(index as usize)
                    .map(|p| p.part.as_str()),
                // All ports of a special node carry one part, an outpost's each their own.
                None if outpost => parts_of.get(&port).copied(),
                None => parts_at.get(id).copied(),
            }
        };
        let ports: Vec<(Key, Option<&str>, Option<&Q>)> = [(false, inputs), (true, outputs)]
            .into_iter()
            .flat_map(|(output, count)| (0..count).map(move |i| (id, output, i)))
            .map(|port| (port, part_of(port), number(result, port)))
            .collect();

        // The machines of the node, whether it is in the scope or not.
        let built = match node.kind {
            NodeKind::Recipe { .. } | NodeKind::Sink | NodeKind::Depot => {
                machine(node, data, multiplier)
            }
            _ => None,
        };
        let is_machine = matches!(
            node.kind,
            NodeKind::Recipe { .. } | NodeKind::Sink | NodeKind::Depot
        );
        let mut count = None;
        let mut clock = node
            .clock
            .as_deref()
            .and_then(parse_typed)
            .map_or_else(Q::one, |percent| percent / &hundred);
        if let (Some(built), Some(value)) = (&built, value(id)) {
            if built.auto_round {
                let percent = result.clocks.get(id).map(|c| c.0.clone());
                clock = percent.map_or_else(Q::one, |percent| percent / &hundred);
            }
            let mut rate = Q::one();
            if built.ppm {
                rate = built.shown.clone();
                if built.auto_round {
                    rate *= &clock;
                }
            }
            count = Some(if rate.is_zero() {
                Q::zero()
            } else {
                &value.0 / rate
            });
        }
        // The value of an augmenter is only what is fed of it. All that are placed
        // work; without a limit nothing says more than that value.
        let boosts = built.as_ref().is_some_and(|b| b.boosts);
        let fed_machines = count.clone().filter(|_| boosts);
        if let (Some(count), true) = (&mut count, boosts) {
            let limit = built.as_ref().and_then(|b| b.limit.as_ref());
            *count = limit.unwrap_or(count).ceil();
        }
        let storage = matches!(node.kind, NodeKind::Storage { .. });
        let member = built
            .as_ref()
            .and_then(|b| data.machines.iter().find(|m| m.name == b.member));
        let power = match (&built, member) {
            (Some(built), Some(member)) => {
                draw(node, built, member, recipe, &clock, &power_multiplier)
            }
            _ => None,
        };

        // The augmenters boost the whole grid, whatever the scope: each one that is
        // placed, and more in proportion to what it is fed.
        if let (Some(count), Some(fed), Some(member), Some((times, built_times))) =
            (&count, &fed_machines, member, times)
        {
            let of = |boost: &Option<Amount>| boost.as_ref().map(|b| b.0.clone());
            let base = of(&member.base_power_boost).unwrap_or_default();
            let fueled = of(&member.fueled_base_power_boost).unwrap_or_else(|| base.clone());
            boost += count * built_times * &base + fed * times * (fueled - base);
        }

        if let (Some(count), Some(member)) = (&count, member) {
            let whole = count.ceil().max(Q::zero());
            let cost: Vec<PartAmount> = member
                .cost
                .iter()
                .map(|c| PartAmount {
                    part: c.part.clone(),
                    amount: Amount(&c.amount.0 * &whole),
                })
                .collect();
            if let (true, Some((times, built_times))) = (in_scope, times) {
                for c in &member.cost {
                    *costs.entry(&c.part).or_default() += &c.amount.0 * &whole * built_times;
                }
                let kind = (member.name.as_str(), &clock * &hundred);
                let row = types.entry(kind).or_default();
                let built = &whole * built_times;
                let count = if boosts { built.clone() } else { count * times };
                if let Some(draw) = &power {
                    let [average, peak] = draw.of(&count, &built);
                    let (all, all_peak) = if draw.made {
                        (&mut made, &mut made_low)
                    } else {
                        (&mut used, &mut used_peak)
                    };
                    all.add(&average, &Q::one());
                    all_peak.add(&peak, &Q::one());
                }
                row.0 += count;
                row.1 += built;
            }
            let sum = |output: bool| -> Q {
                let side = ports.iter().filter(|p| (p.0).1 == output);
                side.filter_map(|p| Some(point(p.1?) * p.2?)).sum()
            };
            let draw = power.as_ref().map(|draw| {
                let [average, peak] = draw.of(count, &whole).map(|watts| watts.text());
                NodePower {
                    made: draw.made,
                    average,
                    peak,
                }
            });
            let node_summary = NodeSummary {
                count: Amount(count.clone()),
                clock: Amount(&clock * &hundred),
                power: draw,
                input_points: Amount(sum(false)),
                output_points: Amount(sum(true)),
                cost,
            };
            summary.nodes.insert(node.id.clone(), node_summary);
        }

        if !in_scope {
            continue;
        }
        if is_machine && (count.is_none() || times.is_none()) {
            summary.unknown += 1;
        }
        let Some((times, _)) = times else {
            continue;
        };
        let got = |port: &Key| fed.get(port).cloned().unwrap_or_default();
        let gave = |port: &Key| taken.get(port).cloned().unwrap_or_default();
        let mut kept = storage.then(Q::zero);
        // A splitter, merger or outpost port passes on what it gets; what does
        // not add up there is an open output or input.
        let mut rest = Q::zero();
        for &(port, part, amount) in &ports {
            let Some(part) = part else {
                continue;
            };
            let total = totals.entry(part).or_default();
            let output = port.1;
            if !is_machine && !storage {
                rest += got(&port) - gave(&port);
                // Each port of an outpost on its own, a splitter as a whole.
                if outpost {
                    total.open(std::mem::take(&mut rest));
                }
                continue;
            }
            let flows = if output { gave(&port) } else { got(&port) };
            // Without a number of its own, what its lines carry.
            let amount = amount.map_or_else(|| flows.clone(), |amount| amount * times);
            let open = &amount - flows;
            if output {
                total.unused.0 += open;
            } else {
                total.unmade.0 += open;
            }
            if let Some(kept) = &mut kept {
                if output {
                    *kept -= amount;
                } else {
                    *kept += amount;
                }
                continue;
            }
            total.nodes.insert(node.id.clone());
            match node.kind {
                NodeKind::Recipe { .. } if !output => total.consumed.0 += amount,
                NodeKind::Recipe { .. } if inputs == 0 => total.mined.0 += amount,
                NodeKind::Recipe { .. } => total.produced.0 += amount,
                NodeKind::Sink => total.sunk.0 += amount,
                _ => total.consumed.0 += amount,
            }
        }
        if let (false, [(_, Some(part), _), ..]) = (rest.is_zero(), &ports[..]) {
            totals.entry(part).or_default().open(rest);
        }
        // What a storage does not pass on stays in it, or came out of it.
        if let (Some(kept), [(_, Some(part), _), ..]) = (kept, &ports[..]) {
            let total = totals.entry(part).or_default();
            if kept.is_positive() {
                total.into_storage.0 += kept;
            } else {
                total.from_storage.0 -= kept;
            }
        }
    }

    for (part, mut total) in totals {
        total.part = part.to_owned();
        let known = data.parts.iter().find(|p| p.name == part);
        total.tier = known.map(|p| p.tier.clone()).unwrap_or_default();
        total.points = Amount(&total.sunk.0 * point(part));
        summary.points.0 += &total.points.0;
        summary.parts.push(total);
    }
    let factor = Q::one() + &boost;
    let boosted = |watts: &Watts| {
        let mut all = Watts::default();
        all.add(watts, &factor);
        all
    };
    let net = |made: &Watts, used: &Watts| {
        let mut net = made.clone();
        net.add(used, &-Q::one());
        net.text()
    };
    let (average, low) = (boosted(&made), boosted(&made_low));
    summary.power = PowerTotals {
        used_average: used.text(),
        used_max: used_peak.text(),
        made_average: made.text(),
        made_min: made_low.text(),
        boost: Amount(boost * hundred),
        boosted_average: average.text(),
        boosted_min: low.text(),
        net_average: net(&average, &used),
        net_min: net(&low, &used_peak),
    };
    summary.machines = types
        .into_iter()
        .map(|((name, clock), (count, built))| MachineCount {
            name: name.to_owned(),
            clock: Amount(clock),
            count: Amount(count),
            built: Amount(built),
        })
        .collect();
    summary.costs = costs
        .into_iter()
        .map(|(part, amount)| PartAmount {
            part: part.to_owned(),
            amount: Amount(amount),
        })
        .collect();
    summary.costs.sort_by(|a, b| b.amount.0.cmp(&a.amount.0));
    Ok(summary)
}
