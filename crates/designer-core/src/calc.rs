//! The numbers of a plan: turns it into problems for the solver, and the
//! solutions back into amounts per machine, connection and port.

pub(crate) mod issues;

use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::atomic::AtomicBool;

use designer_solver::{
    Edge, Mode, Node, NodeKind as Kind, Problem, SolveError, StorageMode as Fill,
};
use num_rational::BigRational as Q;
use num_traits::{One, Signed, Zero};
use serde::{Deserialize, Serialize};

pub use self::issues::{Issue, IssueKind, IssuePort};
use crate::amount::parse_typed;
use crate::plan::{Multipliers, NodeKind, Plan, PlanError, PlanNode, PortRef, StorageMode};
use crate::settings::Solver;
use crate::{Amount, GameData, PartRate};

/// Mirrors `src/plan/types.ts`. `None` is a number that is not known.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct CalcResult {
    /// Per node, except outposts that are no blueprint.
    pub values: BTreeMap<String, Option<Amount>>,
    /// Per connection.
    pub flows: BTreeMap<String, Option<Amount>>,
    /// Keys are `{node}:in:{port}` or `{node}:out:{port}`. Without the ports that
    /// may stay unconnected: those of a storage, and the input of an augmenter.
    pub ports: BTreeMap<String, Option<Amount>>,
    /// Per storage what stays in it per minute, negative if it empties.
    pub stored: BTreeMap<String, Option<Amount>>,
    /// Per node with auto round and a known value: its clock speed in percent.
    pub clocks: BTreeMap<String, Amount>,
    /// Only for the user: the summary does not read it back.
    #[serde(skip_deserializing)]
    pub issues: Vec<Issue>,
}

#[derive(Debug, thiserror::Error)]
pub enum CalcError {
    #[error(transparent)]
    Plan(#[from] PlanError),
    #[error("the calculation was cancelled")]
    Cancelled,
    #[error(transparent)]
    Solve(SolveError),
}

impl From<SolveError> for CalcError {
    fn from(err: SolveError) -> Self {
        match err {
            SolveError::Cancelled => Self::Cancelled,
            other => Self::Solve(other),
        }
    }
}

/// On a node: whether it is an output, and its number.
type Port = (bool, u32);

/// The parts per minute of one copy of a blueprint, for the ports that something
/// inside is connected to. `None` if the inside does not settle it.
type Copy = HashMap<Port, Option<Q>>;

pub fn calculate(
    plan: &Plan,
    data: &GameData,
    solver: Solver,
    cancel: &AtomicBool,
) -> Result<CalcResult, CalcError> {
    let mode = match solver {
        Solver::None => return Ok(CalcResult::default()),
        Solver::Manual => Mode::Manual,
        Solver::Basic => Mode::Basic,
        Solver::Full => Mode::Full,
    };
    plan.validate()?;
    let nodes = plan.nodes.iter().enumerate();
    let index = nodes.map(|(i, n)| (n.id.as_str(), i)).collect();
    let scopes = scopes(plan, &index);
    let mut parts = Vec::with_capacity(scopes.len());
    let mut copies = HashMap::new();
    // From the inside out: a blueprint is a machine in what surrounds it.
    for scope in scopes.iter().rev() {
        let draft = Draft::new(plan, data, &index, scope, &copies);
        let mut part = CalcResult::default();
        let copy = draft.solve(plan, data, scope, mode, cancel, &mut part)?;
        if let Some(blueprint) = scope.blueprint {
            copies.insert(blueprint, copy);
        }
        parts.push(part);
    }
    // From the outside in: rounding a blueprint up lowers what is inside it.
    let mut result = CalcResult::default();
    let mut factors = HashMap::new();
    for (scope, part) in scopes.iter().zip(parts.into_iter().rev()) {
        let factor = scope.blueprint.and_then(|b| factors.get(&b).cloned());
        let factor = factor.unwrap_or_else(Q::one);
        round_up(plan, data, scope, part, &factor, &mut factors, &mut result);
    }
    Ok(result)
}

/// Add the numbers of one scope, times `factor`, to `result`, with auto round
/// applied. `factors` gets that for the inside of each rounded blueprint.
fn round_up(
    plan: &Plan,
    data: &GameData,
    scope: &Scope,
    mut part: CalcResult,
    factor: &Q,
    factors: &mut HashMap<usize, Q>,
    result: &mut CalcResult,
) {
    let numbers = part.values.values_mut().chain(part.flows.values_mut());
    let numbers = numbers.chain(part.ports.values_mut());
    for amount in numbers.chain(part.stored.values_mut()).flatten() {
        amount.0 *= factor;
    }
    for &n in &scope.nodes {
        let node = &plan.nodes[n];
        let Some((shown, ppm)) = rounding(plan, data, node) else {
            continue;
        };
        let Some(Some(value)) = part.values.get_mut(&node.id) else {
            continue;
        };
        if shown.is_zero() || value.0.is_negative() {
            continue;
        }
        // Counted at 100% clock speed.
        let machines = &value.0 / &shown;
        let whole = machines.ceil();
        let clock = if whole.is_zero() {
            Q::zero()
        } else {
            &machines / &whole
        };
        if !clock.is_zero() {
            factors.insert(n, clock.clone());
        }
        let percent = clock * Q::from_integer(100.into());
        result.clocks.insert(node.id.clone(), Amount(percent));
        if !ppm {
            value.0 = whole;
        }
    }
    result.values.append(&mut part.values);
    result.flows.append(&mut part.flows);
    result.ports.append(&mut part.ports);
    result.stored.append(&mut part.stored);
    result.issues.append(&mut part.issues);
}

/// For a node with auto round: what is shown for one machine or copy at 100%,
/// and whether that is parts per minute.
fn rounding(plan: &Plan, data: &GameData, node: &PlanNode) -> Option<(Q, bool)> {
    match node.kind {
        NodeKind::Recipe { .. } => {
            let built = machine(node, data, plan.multipliers.as_ref())?;
            built.auto_round.then_some((built.shown, built.ppm))
        }
        NodeKind::Outpost {
            blueprint: true, ..
        } => (node.auto_round == Some(true)).then(|| (Q::one(), false)),
        _ => None,
    }
}

/// What is solved together: the top level or the inside of a blueprint, along
/// with the insides of its plain outposts. Nodes and connections are positions
/// in the plan.
#[derive(Default)]
struct Scope {
    blueprint: Option<usize>,
    nodes: Vec<usize>,
    connections: Vec<usize>,
}

/// The scope around a blueprint comes before the one inside it.
fn scopes(plan: &Plan, index: &HashMap<&str, usize>) -> Vec<Scope> {
    let parent = |node: usize| plan.nodes[node].parent.as_deref().map(|id| index[id]);
    let mut contents: HashMap<Option<usize>, Vec<usize>> = HashMap::new();
    for node in 0..plan.nodes.len() {
        contents.entry(parent(node)).or_default().push(node);
    }
    let mut scopes = vec![Scope::default()];
    // Per canvas: an outpost, or `None` for the top level.
    let mut scope_of = HashMap::from([(None, 0)]);
    let mut open = vec![None];
    while let Some(canvas) = open.pop() {
        let around = scope_of[&canvas];
        for &node in contents.get(&canvas).into_iter().flatten() {
            scopes[around].nodes.push(node);
            let NodeKind::Outpost { blueprint, .. } = plan.nodes[node].kind else {
                continue;
            };
            let mut inside = around;
            if blueprint {
                inside = scopes.len();
                scopes.push(Scope {
                    blueprint: Some(node),
                    ..Scope::default()
                });
            }
            scope_of.insert(Some(node), inside);
            open.push(Some(node));
        }
    }
    for scope in &mut scopes {
        // In manual mode the first of the conflicting entries wins.
        scope.nodes.sort_unstable();
    }
    for (i, connection) in plan.connections.iter().enumerate() {
        let node = index[connection.from.node.as_str()];
        let canvas = if connection.from.inside {
            Some(node)
        } else {
            parent(node)
        };
        scopes[scope_of[&canvas]].connections.push(i);
    }
    scopes
}

/// The problem for one scope, and what its nodes and edges stand for in the plan.
#[derive(Default)]
struct Draft {
    nodes: Vec<Node>,
    /// Per node.
    owners: Vec<usize>,
    edges: Vec<Edge>,
    /// Per edge.
    connections: Vec<usize>,
    /// Per port in the plan the node and port here.
    ports: HashMap<(usize, Port), (usize, usize)>,
    /// Per plan node with a value the node here, and what is shown for value 1.
    shown: HashMap<usize, (usize, Q)>,
    /// Junctions to a blueprint of which the inside does not settle what a copy is.
    unknown: Vec<usize>,
    /// Plan nodes that run without a connection on their ports.
    optional: HashSet<usize>,
    /// Of the connections that are left out.
    misfits: Vec<Issue>,
}

/// A node that passes on whatever it gets.
fn passing(kind: Kind) -> Node {
    Node {
        kind,
        inputs: vec![],
        outputs: vec![],
        limit: None,
    }
}

const JUNCTION: Kind = Kind::Junction { priority: false };

impl Draft {
    fn new(
        plan: &Plan,
        data: &GameData,
        index: &HashMap<&str, usize>,
        scope: &Scope,
        copies: &HashMap<usize, Copy>,
    ) -> Self {
        let mut draft = Self::default();
        for &n in &scope.nodes {
            let node = &plan.nodes[n];
            let kind = match &node.kind {
                NodeKind::Recipe { .. } | NodeKind::Sink | NodeKind::Depot => {
                    // Left out if the game data does not know it.
                    if let Some(built) = machine(node, data, plan.multipliers.as_ref()) {
                        draft.add_machine(n, built.node, built.shown);
                        if built.boosts {
                            draft.optional.insert(n);
                        }
                    }
                    continue;
                }
                NodeKind::Outpost { blueprint, .. } => {
                    let copy = blueprint.then(|| &copies[&n]);
                    draft.add_outpost(n, node, copy);
                    continue;
                }
                NodeKind::Splurger => JUNCTION,
                NodeKind::PrioritySplurger
                | NodeKind::PrioritySplitter
                | NodeKind::PriorityMerger => Kind::Junction { priority: true },
                NodeKind::Storage { mode } => {
                    draft.optional.insert(n);
                    Kind::Storage(match mode {
                        StorageMode::PartiallyFull => Fill::PartiallyFull,
                        StorageMode::Full => Fill::Full,
                        StorageMode::Empty => Fill::Empty,
                        StorageMode::InputEqualsOutput => Fill::InputEqualsOutput,
                    })
                }
            };
            let special = draft.add(n, passing(kind));
            draft.shown.insert(n, (special, Q::one()));
            for port in ports(&node.kind) {
                draft.ports.insert((n, port), (special, port.1 as usize));
            }
        }
        // Its outside is not there, so its ports are open on that side.
        if let Some(blueprint) = scope.blueprint {
            draft.add_outpost(blueprint, &plan.nodes[blueprint], None);
        }

        for &c in &scope.connections {
            let end = |end: &PortRef, from: bool| {
                // Parts come out of an output, or of the inner face of an input.
                let port = (from != end.inside, end.port);
                draft.ports.get(&(index[end.node.as_str()], port)).copied()
            };
            let connection = &plan.connections[c];
            let nodes = [&connection.from, &connection.to];
            let nodes = nodes.map(|end| &plan.nodes[index[end.node.as_str()]]);
            if let Some(issue) = issues::misfit(connection, nodes, data) {
                draft.misfits.push(issue);
                continue;
            }
            let ends = (end(&connection.from, true), end(&connection.to, false));
            if let (Some(from), Some(to)) = ends {
                draft.edges.push(Edge { from, to });
                draft.connections.push(c);
            }
        }
        // The value of an augmenter is the part of it that is fed.
        for n in &draft.optional {
            let (id, _) = draft.shown[n];
            let node = &mut draft.nodes[id];
            if node.kind == Kind::Machine && !draft.edges.iter().any(|e| e.to.0 == id) {
                node.limit = Some(Q::zero());
            }
        }
        draft
    }

    fn add(&mut self, owner: usize, node: Node) -> usize {
        self.nodes.push(node);
        self.owners.push(owner);
        self.nodes.len() - 1
    }

    fn add_machine(&mut self, owner: usize, machine: Node, shown: Q) {
        let counts = [machine.inputs.len(), machine.outputs.len()];
        let id = self.add(owner, machine);
        self.shown.insert(owner, (id, shown));
        for (output, count) in [false, true].into_iter().zip(counts) {
            for port in 0..count {
                let key = (owner, (output, port as u32));
                self.ports.insert(key, (id, port));
            }
        }
    }

    /// With a `copy` it is a blueprint, seen from outside.
    fn add_outpost(&mut self, owner: usize, node: &PlanNode, copy: Option<&Copy>) {
        let known = copy.filter(|c| c.values().all(Option::is_some));
        if let Some(copy) = known {
            let rates = |side: bool| {
                let ports = ports(&node.kind).into_iter().filter(|p| p.0 == side);
                let rate = |port| copy.get(&port).cloned().flatten();
                ports.map(|port| rate(port).unwrap_or_default()).collect()
            };
            let machine = Node {
                kind: Kind::Machine,
                inputs: rates(false),
                outputs: rates(true),
                limit: parse_typed(&node.limit),
            };
            self.add_machine(owner, machine, Q::one());
        }
        for port in ports(&node.kind) {
            let used = copy.is_some_and(|c| c.contains_key(&port));
            if used && known.is_some() {
                continue;
            }
            let junction = self.add(owner, passing(JUNCTION));
            self.ports.insert((owner, port), (junction, 0));
            if used {
                self.unknown.push(junction);
            }
        }
    }

    /// Adds the numbers to `result`. Returns those of one copy, for a blueprint.
    fn solve(
        mut self,
        plan: &Plan,
        data: &GameData,
        scope: &Scope,
        mode: Mode,
        cancel: &AtomicBool,
        result: &mut CalcResult,
    ) -> Result<Copy, CalcError> {
        let problem = Problem {
            nodes: std::mem::take(&mut self.nodes),
            edges: std::mem::take(&mut self.edges),
            mode,
        };
        let solution = designer_solver::solve(&problem, cancel)?;
        let unknown = match mode {
            // Has numbers only for what the entries settle on their own.
            Mode::Manual => HashSet::new(),
            _ => dependents(&problem, &self.unknown),
        };
        let numbers = Numbers::new(&problem, solution.values, solution.flows, &unknown);
        let (unsolved, held) = (&solution.unsolved, &solution.held);
        result.issues = self.issues(plan, data, scope, &numbers, unsolved, held);

        for &n in &scope.nodes {
            let node = &plan.nodes[n];
            if !matches!(node.kind, NodeKind::Outpost { blueprint, .. } if !blueprint) {
                let shown = self.shown.get(&n);
                let mut value = shown.and_then(|(id, shown)| {
                    let value = numbers.values[*id].as_ref();
                    value.map(|v| Amount(v * shown))
                });
                if let (NodeKind::Storage { .. }, Some(&(id, _))) = (&node.kind, shown) {
                    let sides = numbers.side(id, false).zip(numbers.side(id, true));
                    value = sides.as_ref().map(|(a, b)| Amount(a.min(b).clone()));
                    let stored = sides.map(|(input, output)| Amount(input - output));
                    result.stored.insert(node.id.clone(), stored);
                }
                result.values.insert(node.id.clone(), value);
            }
        }
        for &c in &scope.connections {
            result.flows.insert(plan.connections[c].id.clone(), None);
        }
        for (c, flow) in self.connections.into_iter().zip(&numbers.flows) {
            let id = plan.connections[c].id.clone();
            result.flows.insert(id, flow.clone().map(Amount));
        }
        let mut copy = Copy::new();
        for ((n, port), (id, at)) in self.ports {
            let output = port.0;
            let total = numbers.port(id, output, at);
            if self.optional.contains(&n) && !numbers.sums.contains_key(&(id, output, at)) {
                continue;
            }
            if scope.blueprint != Some(n) {
                let side = if output { "out" } else { "in" };
                let key = format!("{}:{side}:{}", plan.nodes[n].id, port.1);
                result.ports.insert(key, total.map(Amount));
            } else if numbers.sums.contains_key(&(id, !output, 0)) {
                // Entries that contradict each other can make it negative.
                copy.insert(port, total.filter(|t| !t.is_negative()));
            }
        }
        Ok(copy)
    }
}

/// The ports of anything but a recipe.
fn ports(kind: &NodeKind) -> Vec<Port> {
    let (inputs, outputs) = kind.ports().unwrap_or_default();
    let inputs = (0..inputs).map(|port| (false, port));
    inputs
        .chain((0..outputs).map(|port| (true, port)))
        .collect()
}

/// The machine of a node, as the calculation takes it.
pub(crate) struct Built<'a> {
    pub(crate) node: Node,
    /// What is shown when there is one of it.
    pub(crate) shown: Q,
    /// That is parts per minute.
    pub(crate) ppm: bool,
    pub(crate) auto_round: bool,
    /// It adds to all power that is made, more if it gets its parts.
    pub(crate) boosts: bool,
    /// The most there can be of it.
    pub(crate) limit: Option<Q>,
    /// The name of the machine or variant that runs.
    pub(crate) member: &'a str,
    /// Of its capacity.
    pub(crate) power_ratio: Q,
}

/// `None` if the game data does not know it.
pub(crate) fn machine<'a>(
    node: &PlanNode,
    data: &'a GameData,
    multipliers: Option<&Multipliers>,
) -> Option<Built<'a>> {
    let (name, inputs, outputs, recipe): (&'a str, _, _, _) = match &node.kind {
        NodeKind::Recipe { recipe } => {
            let recipe = data.recipes.iter().find(|r| r.name == *recipe)?;
            let (inputs, outputs) = recipe.rates();
            (recipe.machine.as_str(), inputs, outputs, Some(recipe))
        }
        // One of any part, times the capacity.
        kind => {
            let part = PartRate {
                part: String::new(),
                per_minute: Amount(Q::one()),
            };
            let name = match kind {
                NodeKind::Sink => "AWESOME Sink",
                _ => "Dimensional Depot Uploader",
            };
            (name, vec![part], vec![], None)
        }
    };

    let multi = data.multi_machines.iter().find(|m| m.name == name);
    let members = multi.map_or(&[][..], |m| &m.machines);
    let member = chosen(members, &node.machine, |m| (&m.name, m.default))?;
    let capacities = multi.map_or(&[][..], |m| &m.capacities);
    let capacity = chosen(capacities, &node.capacity, |c| (&c.name, c.default))?;
    let ratios = [
        member.and_then(|m| m.parts_ratio.as_ref()),
        capacity.and_then(|c| c.parts_ratio.as_ref()),
    ];
    let mut speed: Q = ratios.into_iter().flatten().map(|ratio| &ratio.0).product();
    let auto_round = recipe.is_some()
        && node
            .auto_round
            .unwrap_or(multi.is_some_and(|m| m.auto_round));
    // With auto round the clock speed follows from the result, so 100% goes in.
    let clock = node.clock.as_deref().filter(|_| !auto_round);
    if let Some(percent) = clock.and_then(parse_typed) {
        speed *= percent / Q::from_integer(100.into());
    }
    let mut boost = Q::one();
    let ran = member.map_or(name, |m| &m.name);
    if let Some(shards @ 1..) = node.shards {
        let machine = data.machines.iter().find(|m| m.name == ran)?;
        // Too many: no such machine either.
        machine.max_production_shards.filter(|&max| shards <= max)?;
        let multiplier = machine.production_shard_multiplier.as_ref()?;
        boost += Q::from_integer(shards.into()) * &multiplier.0;
    }

    let times = |rates: Vec<PartRate>, factor: Q| -> Vec<Q> {
        let rates = rates.into_iter();
        rates.map(|r| r.per_minute.0 * &factor).collect()
    };
    let outputs = times(outputs, &speed * boost);
    let mut demand = speed;
    if let (Some(recipe), Some(set)) = (recipe, multipliers) {
        let factor = |text: &Option<String>| text.as_deref().and_then(parse_typed);
        let own = match recipe {
            r if r.space_elevator_multiplier => &set.space_elevator,
            r if r.ignore_input_multiplier => &None,
            _ => &set.input,
        };
        demand *= factor(own).unwrap_or_else(Q::one);
    }
    let inputs = times(inputs, demand);
    let main = outputs.first().or(inputs.first());
    let ppm = node.ppm.unwrap_or(multi.is_some_and(|m| m.show_ppm));
    let shown = main.filter(|_| ppm).cloned().unwrap_or_else(Q::one);
    let limit = if shown.is_zero() {
        // At clock speed 0 any number of machines makes 0 per minute.
        Some(Q::zero())
    } else {
        parse_typed(&node.limit).map(|limit| limit / &shown)
    };
    let node = Node {
        kind: Kind::Machine,
        inputs,
        outputs,
        limit,
    };
    let power_ratio = capacity.and_then(|c| c.power_ratio.as_ref());
    let runs = data.machines.iter().find(|m| m.name == ran);
    Some(Built {
        boosts: runs.is_some_and(|m| m.base_power_boost.is_some()),
        limit: node.limit.clone(),
        node,
        shown,
        ppm,
        auto_round,
        member: ran,
        power_ratio: power_ratio.map_or_else(Q::one, |ratio| ratio.0.clone()),
    })
}

/// The one of that name, else the default if there is one. The outer `None`: the
/// name is unknown.
fn chosen<'a, T>(
    all: &'a [T],
    name: &Option<String>,
    describe: impl Fn(&T) -> (&String, bool),
) -> Option<Option<&'a T>> {
    match name {
        Some(name) => all.iter().find(|x| describe(x).0 == name).map(Some),
        None => Some(all.iter().find(|x| describe(x).1)),
    }
}

/// A node, and for a partially full storage which side: those run on their own.
type Half = (usize, bool);

fn half(problem: &Problem, node: usize, output: bool) -> Half {
    let split = problem.nodes[node].kind == Kind::Storage(Fill::PartiallyFull);
    (node, split && output)
}

/// The nodes along with everything that is connected to them.
fn dependents(problem: &Problem, nodes: &[usize]) -> HashSet<Half> {
    let mut all: HashSet<Half> = nodes.iter().map(|&n| (n, false)).collect();
    let mut before = 0;
    while all.len() > before {
        before = all.len();
        for edge in &problem.edges {
            let ends = [(edge.from.0, true), (edge.to.0, false)];
            let ends = ends.map(|(node, output)| half(problem, node, output));
            if ends.iter().any(|end| all.contains(end)) {
                all.extend(ends);
            }
        }
    }
    all
}

/// A solution without what is unknown.
struct Numbers<'a> {
    problem: &'a Problem,
    values: Vec<Option<Q>>,
    flows: Vec<Option<Q>>,
    /// Per node, side (whether it is the output) and port with edges.
    sums: HashMap<(usize, bool, usize), Option<Q>>,
}

impl<'a> Numbers<'a> {
    fn new(
        problem: &'a Problem,
        mut values: Vec<Option<Q>>,
        mut flows: Vec<Option<Q>>,
        unknown: &HashSet<Half>,
    ) -> Self {
        let mut sums = HashMap::new();
        for (edge, flow) in problem.edges.iter().zip(&mut flows) {
            if unknown.contains(&half(problem, edge.from.0, true)) {
                *flow = None;
            }
            for (output, (node, port)) in [(true, edge.from), (false, edge.to)] {
                let sum = sums.entry((node, output, port));
                let sum = sum.or_insert_with(|| Some(Q::zero()));
                *sum = sum.take().zip(flow.as_ref()).map(|(sum, flow)| sum + flow);
            }
        }
        for (node, value) in values.iter_mut().enumerate() {
            let output = sums.contains_key(&(node, true, 0));
            if unknown.contains(&half(problem, node, output)) {
                *value = None;
            }
        }
        Self {
            problem,
            values,
            flows,
            sums,
        }
    }

    /// What goes through one side of a storage: nothing without edges.
    fn side(&self, id: usize, output: bool) -> Option<Q> {
        let sum = self.sums.get(&(id, output, 0)).cloned();
        sum.unwrap_or_else(|| Some(Q::zero()))
    }

    /// The total of a port, also without edges.
    fn port(&self, id: usize, output: bool, port: usize) -> Option<Q> {
        let node = &self.problem.nodes[id];
        let value = self.values[id].clone();
        let sum = |output, port| self.sums.get(&(id, output, port)).cloned();
        match node.kind {
            Kind::Machine => {
                let rates = if output { &node.outputs } else { &node.inputs };
                value.map(|v| v * &rates[port])
            }
            Kind::Junction { priority: true } => match (sum(output, port), sum(output, 1 - port)) {
                (own, Some(_)) => own.unwrap_or_else(|| Some(Q::zero())),
                // Both are open, and the first one takes it all.
                (None, None) if port == 1 => value.map(|_| Q::zero()),
                _ => value,
            },
            // The two sides can differ.
            Kind::Storage(_) => self.side(id, output),
            _ => value,
        }
    }
}
