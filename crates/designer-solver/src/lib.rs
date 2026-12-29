//! Exact steady-state material flow in a factory graph.

mod full;
pub mod lp;

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};

use lp::{Amount, Lp, Terms, Var};
use num_traits::{One, Signed, Zero};

pub type Q = num_rational::BigRational;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    None,
    Manual,
    Basic,
    Full,
}

#[derive(Clone, Debug)]
pub struct Problem {
    pub nodes: Vec<Node>,
    pub edges: Vec<Edge>,
    pub mode: Mode,
}

/// `inputs` and `outputs` are the parts per minute per port at value 1; only machines use them.
/// `limit` caps the value; in [`Mode::Manual`] it is the entered value.
#[derive(Clone, Debug)]
pub struct Node {
    pub kind: NodeKind,
    pub inputs: Vec<Q>,
    pub outputs: Vec<Q>,
    pub limit: Option<Q>,
}

/// The value of a junction or storage is its throughput. If the two sides of a storage differ,
/// it is the output side, or the input side for [`StorageMode::Empty`]. In [`Mode::Full`] a side
/// that depends on the other one stands still while nothing is connected there.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum NodeKind {
    Machine,
    /// With `priority`, port 0 goes before port 1. A port without edges is closed as long as the
    /// other port on that side has edges.
    Junction {
        priority: bool,
    },
    Storage(StorageMode),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StorageMode {
    PartiallyFull,
    Full,
    Empty,
    InputEqualsOutput,
}

/// Both ends are (node, port index).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Edge {
    pub from: (usize, usize),
    pub to: (usize, usize),
}

/// `None` means not calculated: undetermined, or nothing limits it.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Solution {
    /// Per node.
    pub values: Vec<Option<Q>>,
    /// Per edge.
    pub flows: Vec<Option<Q>>,
    /// Nodes that are `None`, just like their edges, because no steady state was found.
    pub unsolved: Vec<usize>,
    /// Per node the port that holds its value down, as (is an output, port index): all that the
    /// other ends can deliver or take is used. Only known in [`Mode::Full`].
    pub held: Vec<Option<(bool, usize)>>,
}

#[derive(Clone, Debug, PartialEq, Eq, thiserror::Error)]
pub enum SolveError {
    #[error("the calculation was cancelled")]
    Cancelled,
    #[error("edge {0} refers to a node or port that does not exist")]
    InvalidEdge(usize),
    #[error("node {0} has a negative amount")]
    NegativeAmount(usize),
}

/// Ports that share one total: their flows add up to `rate × value`. Earlier ports go first.
#[derive(Clone)]
struct Side {
    rate: Q,
    output: bool,
    /// The first of its ports on the node.
    port: usize,
    ports: Vec<Vec<usize>>,
}

/// A machine, a junction or one half of a storage. Only connected sides are listed.
#[derive(Clone)]
struct Unit {
    sides: Vec<Side>,
    limit: Option<Q>,
    /// The value may not exceed that of this other unit.
    follows: Option<usize>,
    /// Only passes parts on, so that running faster is no gain in itself.
    idle: bool,
}

/// The result for one component: a value per unit, and the flows with their edge number.
#[derive(Default)]
struct Part {
    values: Vec<Option<Q>>,
    flows: Vec<(usize, Option<Q>)>,
    /// Per unit the side that stops it, if the mode tells.
    held: Vec<Option<usize>>,
}

pub fn solve(problem: &Problem, cancel: &AtomicBool) -> Result<Solution, SolveError> {
    let (units, node_unit) = build_units(problem)?;
    let mut unit_values = vec![None; units.len()];
    let mut flows = vec![None; problem.edges.len()];
    let mut unsolved = vec![false; units.len()];
    let mut held = vec![None; units.len()];
    for component in components(&units, problem.edges.len()) {
        if cancel.load(Ordering::Relaxed) {
            return Err(SolveError::Cancelled);
        }
        let part = match problem.mode {
            Mode::None => Some(Part::default()),
            Mode::Manual => Some(manual(&units, &component)),
            Mode::Basic => Some(basic(&units, &component, cancel)?),
            Mode::Full => full::solve(&units, &component, cancel)?,
        };
        match part {
            Some(part) => {
                for (&u, value) in component.iter().zip(part.values) {
                    unit_values[u] = value;
                }
                for (&u, side) in component.iter().zip(part.held) {
                    held[u] = side.map(|s| (units[u].sides[s].output, units[u].sides[s].port));
                }
                for (e, flow) in part.flows {
                    flows[e] = flow;
                }
            }
            None => component.iter().for_each(|&u| unsolved[u] = true),
        }
    }
    // A storage can have two units, which directly follow each other.
    let is_unsolved = |n: &usize| {
        let end = node_unit.get(n + 1).copied().unwrap_or(units.len());
        unsolved[node_unit[*n]..end].contains(&true)
    };
    Ok(Solution {
        values: node_unit.iter().map(|&u| unit_values[u].clone()).collect(),
        flows,
        unsolved: (0..node_unit.len()).filter(is_unsolved).collect(),
        held: node_unit.iter().map(|&u| held[u]).collect(),
    })
}

/// Returns the units and, per node, the unit that holds its value.
fn build_units(problem: &Problem) -> Result<(Vec<Unit>, Vec<usize>), SolveError> {
    let mut ports: BTreeMap<(usize, bool, usize), Vec<usize>> = BTreeMap::new();
    for (i, edge) in problem.edges.iter().enumerate() {
        for ((node, port), output) in [(edge.from, true), (edge.to, false)] {
            let port = problem.nodes.get(node).and_then(|n| match n.kind {
                NodeKind::Machine => {
                    let count = if output { &n.outputs } else { &n.inputs }.len();
                    (port < count).then_some(port)
                }
                NodeKind::Junction { priority: true } => (port < 2).then_some(port),
                _ => Some(0),
            });
            let port = port.ok_or(SolveError::InvalidEdge(i))?;
            ports.entry((node, output, port)).or_default().push(i);
        }
    }
    let mut units: Vec<Unit> = Vec::new();
    let mut node_unit = Vec::new();
    for (n, node) in problem.nodes.iter().enumerate() {
        if node.inputs.iter().chain(&node.outputs).any(Q::is_negative) {
            return Err(SolveError::NegativeAmount(n));
        }
        let [mut inputs, mut outputs] = [false, true].map(|output| {
            let connected = ports.range((n, output, 0)..=(n, output, usize::MAX));
            if node.kind == NodeKind::Machine {
                let rates = if output { &node.outputs } else { &node.inputs };
                let side = |(key, edges): (&(usize, bool, usize), &Vec<usize>)| Side {
                    rate: rates[key.2].clone(),
                    output,
                    port: key.2,
                    ports: vec![edges.clone()],
                };
                return connected.map(side).collect();
            }
            let ports: Vec<_> = connected.map(|(_, edges)| edges.clone()).collect();
            let side = Side {
                rate: Q::one(),
                output,
                port: 0,
                ports,
            };
            Vec::from_iter((!side.ports.is_empty()).then_some(side))
        });
        let id = units.len();
        node_unit.push(id);
        let limit = match &node.limit {
            Some(limit) if problem.mode != Mode::Manual => Some(limit.clone().max(Q::zero())),
            limit => limit.clone(),
        };
        let mut unit = Unit {
            sides: vec![],
            idle: matches!(node.kind, NodeKind::Junction { .. }) && limit.is_none(),
            limit,
            follows: None,
        };
        let stands_still = match node.kind {
            NodeKind::Storage(StorageMode::Full) => outputs.is_empty(),
            NodeKind::Storage(StorageMode::Empty) => inputs.is_empty(),
            NodeKind::Storage(StorageMode::InputEqualsOutput) => {
                inputs.is_empty() || outputs.is_empty()
            }
            _ => false,
        };
        if stands_still && problem.mode == Mode::Full {
            unit.limit = Some(Q::zero());
        }
        match node.kind {
            NodeKind::Storage(mode)
                if mode != StorageMode::InputEqualsOutput
                    && !inputs.is_empty()
                    && !outputs.is_empty() =>
            {
                let (shown, other) = match mode {
                    StorageMode::Empty => (inputs, outputs),
                    _ => (outputs, inputs),
                };
                units.push(Unit {
                    sides: shown,
                    ..unit.clone()
                });
                unit.sides = other;
                unit.follows = (mode != StorageMode::PartiallyFull).then_some(id);
                if problem.mode == Mode::Manual {
                    unit.limit = None;
                }
            }
            _ => {
                inputs.append(&mut outputs);
                unit.sides = inputs;
            }
        }
        units.push(unit);
    }
    Ok((units, node_unit))
}

/// Groups of unit indices that influence each other.
fn components(units: &[Unit], edge_count: usize) -> Vec<Vec<usize>> {
    fn root(parent: &mut [usize], mut i: usize) -> usize {
        while parent[i] != i {
            parent[i] = parent[parent[i]];
            i = parent[i];
        }
        i
    }
    // Units first, then edges.
    let mut parent: Vec<usize> = (0..units.len() + edge_count).collect();
    for (u, unit) in units.iter().enumerate() {
        let edges = unit.sides.iter().flat_map(|s| s.ports.iter().flatten());
        for other in edges.map(|e| units.len() + e).chain(unit.follows) {
            let (a, b) = (root(&mut parent, u), root(&mut parent, other));
            parent[a] = b;
        }
    }
    let mut groups: BTreeMap<usize, Vec<usize>> = BTreeMap::new();
    for u in 0..units.len() {
        groups.entry(root(&mut parent, u)).or_default().push(u);
    }
    groups.into_values().collect()
}

/// `Σ flows − rate · value`, which is zero for a connected side.
fn balance(
    rate: &Q,
    ports: &[Vec<usize>],
    value: Var,
    flow: impl Fn(usize) -> Option<Var>,
) -> Terms {
    let mut terms = Terms::new();
    for var in ports.iter().flatten().filter_map(|&e| flow(e)) {
        *terms.entry(var).or_default() += Q::one();
    }
    terms.insert(value, -rate.clone());
    terms.retain(|_, c| !c.is_zero());
    terms
}

/// A missing limit becomes infinite. All infinities differ, because ties between them would hide
/// the finite flows next to them.
fn limits(units: &[Unit], component: &[usize]) -> Vec<Amount> {
    let infinite = |i: usize| Amount {
        infinite: Q::new((1000 + (i + 1) * 617 % 1000).into(), 1000.into()),
        finite: Q::zero(),
    };
    let limit = |(i, &u): (usize, &usize)| match &units[u].limit {
        Some(limit) => limit.clone().into(),
        None => infinite(i),
    };
    component.iter().enumerate().map(limit).collect()
}

/// One variable per unit and per edge of the component, tied together by all balances.
fn balanced(
    units: &[Unit],
    component: &[usize],
    limits: Option<Vec<Amount>>,
) -> (Lp, Vec<Var>, BTreeMap<usize, Var>) {
    let mut lp = Lp::default();
    let values: Vec<Var> = (0..component.len())
        .map(|i| lp.var(limits.as_ref().map(|l| l[i].clone())))
        .collect();
    let mut edges = BTreeMap::new();
    for (&u, &value) in component.iter().zip(&values) {
        for side in &units[u].sides {
            for &e in side.ports.iter().flatten() {
                edges.entry(e).or_insert_with(|| lp.var(None));
            }
            lp.equation(
                Q::zero(),
                &balance(&side.rate, &side.ports, value, |e| Some(edges[&e])),
            );
        }
    }
    (lp, values, edges)
}

fn manual(units: &[Unit], component: &[usize]) -> Part {
    let (mut lp, values, edges) = balanced(units, component, None);
    for (&u, &value) in component.iter().zip(&values) {
        if let Some(entered) = &units[u].limit {
            // On a conflict the entry is dropped, so the first node wins.
            lp.equation(-entered.clone(), &Terms::from([(value, Q::one())]));
        }
    }
    let edges = edges.into_iter();
    Part {
        values: values.into_iter().map(|v| lp.determined(v)).collect(),
        flows: edges.map(|(e, flow)| (e, lp.determined(flow))).collect(),
        held: vec![],
    }
}

fn basic(units: &[Unit], component: &[usize], cancel: &AtomicBool) -> Result<Part, SolveError> {
    let limits = limits(units, component);
    let (mut lp, values, edges) = balanced(units, component, Some(limits));
    for (&u, &value) in component.iter().zip(&values) {
        if let Some(leader) = units[u].follows {
            let leader = values[component.binary_search(&leader).unwrap()];
            lp.define(&Terms::from([(leader, Q::one()), (value, -Q::one())]));
        }
    }
    let active = component.iter().zip(&values).filter(|c| !units[*c.0].idle);
    let total = lp.define(&active.map(|(_, &v)| (v, Q::one())).collect());
    lp.maximize(total, cancel)?;
    // Without this, junctions could pass any amount round and round.
    let saved = lp.define(&edges.values().map(|&v| (v, -Q::one())).collect());
    lp.maximize(saved, cancel)?;
    let value = |var| lp.value(var).into_finite();
    Ok(Part {
        values: values.into_iter().map(value).collect(),
        flows: edges
            .into_iter()
            .map(|(e, flow)| (e, value(flow)))
            .collect(),
        held: vec![],
    })
}
