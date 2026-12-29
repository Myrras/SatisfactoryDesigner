//! Why a number is missing or wrong, for the user to act on. Only causes that follow
//! from the calculation: it never guesses.

use std::collections::{BTreeMap, BTreeSet, HashMap};

use designer_solver::{Mode, NodeKind as Kind, Problem, StorageMode as Fill};
use num_rational::BigRational as Q;
use num_traits::Signed;
use serde::Serialize;

use super::{half, Draft, Half, Numbers, Scope};
use crate::plan::{NodeKind, Plan, PlanConnection, PlanNode};
use crate::GameData;

/// Mirrors `src/plan/types.ts`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum IssueKind {
    /// The game data does not have it, so that it is left out.
    UnknownRecipe,
    /// The recipe has another part at `port` than the connection carries, or no such
    /// port, so that the connection is left out.
    WrongPart,
    /// The game data do not have its variant, capacity or number of Somersloops.
    UnknownSetting,
    /// No steady state was found.
    Unsolved,
    /// It depends on a blueprint, the first node, of which the inside has no numbers.
    Blueprint,
    /// No machine is connected to it.
    Unconnected,
    /// Neither it nor anything it is connected to has a limit.
    Unlimited,
    /// Manual: the entered values do not settle it.
    Unentered,
    /// Manual: the entered values make it run backwards.
    Negative,
    /// Manual: the values entered elsewhere give it another value than its own.
    Conflict,
    /// A storage lets nothing through because `port` is not connected.
    Blocked,
    /// It does not get to its limit, because of `port` if the solver can tell.
    Held,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct IssuePort {
    pub output: bool,
    pub port: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Issue {
    pub kind: IssueKind,
    /// The best one to look at comes first.
    pub nodes: Vec<String>,
    /// Those that have the same problem.
    pub connections: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub port: Option<IssuePort>,
}

/// Whether a connection that carries `part` can be at this port. A saved factory can
/// be older than the recipe. Unknown recipes have an issue of their own.
fn fits(node: &PlanNode, data: &GameData, output: bool, port: u32, part: &str) -> bool {
    let NodeKind::Recipe { recipe } = &node.kind else {
        return true;
    };
    let Some(recipe) = data.recipes.iter().find(|r| r.name == *recipe) else {
        return true;
    };
    let mut side = (recipe.parts.iter()).filter(|p| p.amount.0.is_negative() != output);
    side.nth(port as usize)
        .is_some_and(|own| part.is_empty() || own.part == part)
}

/// The issue of a connection that does not fit the recipe at one of its ends.
pub(crate) fn misfit(
    connection: &PlanConnection,
    [from, to]: [&PlanNode; 2],
    data: &GameData,
) -> Option<Issue> {
    let PlanConnection { part, .. } = connection;
    let ends = [
        (from, true, connection.from.port),
        (to, false, connection.to.port),
    ];
    let wrong = ends.into_iter();
    let wrong = wrong.filter(|&(node, output, port)| !fits(node, data, output, port, part));
    let wrong: Vec<_> = wrong.collect();
    let &(_, output, port) = wrong.first()?;
    Some(Issue {
        kind: IssueKind::WrongPart,
        nodes: wrong.iter().map(|(node, ..)| node.id.clone()).collect(),
        connections: vec![connection.id.clone()],
        port: Some(IssuePort { output, port }),
    })
}

/// Nodes that hang together through edges.
struct Group {
    halves: BTreeSet<Half>,
    edges: Vec<usize>,
}

/// These edges and nodes, by what they hang together with.
fn groups(problem: &Problem, edges: &[usize], nodes: impl Iterator<Item = usize>) -> Vec<Group> {
    let ends = |e: usize| {
        let edge = &problem.edges[e];
        [(edge.from.0, true), (edge.to.0, false)].map(|(node, output)| half(problem, node, output))
    };
    let mut at: HashMap<Half, Vec<usize>> = HashMap::new();
    for &e in edges {
        for end in ends(e) {
            at.entry(end).or_default().push(e);
        }
    }
    let mut seen = BTreeSet::new();
    let mut all = vec![];
    let nodes = nodes.map(|n| (n, false));
    for start in edges.iter().flat_map(|&e| ends(e)).chain(nodes) {
        if !seen.insert(start) {
            continue;
        }
        let mut group = Group {
            halves: BTreeSet::from([start]),
            edges: vec![],
        };
        let mut open = vec![start];
        while let Some(half) = open.pop() {
            for &e in at.get(&half).into_iter().flatten() {
                group.edges.push(e);
                for end in ends(e) {
                    if seen.insert(end) {
                        group.halves.insert(end);
                        open.push(end);
                    }
                }
            }
        }
        group.edges.sort_unstable();
        group.edges.dedup();
        all.push(group);
    }
    all
}

impl Draft {
    /// `unsolved` and `held` are those of the solution.
    pub(super) fn issues(
        &self,
        plan: &Plan,
        data: &GameData,
        scope: &Scope,
        numbers: &Numbers,
        unsolved: &[usize],
        held: &[Option<(bool, usize)>],
    ) -> Vec<Issue> {
        let mut issues = self.left_out(plan, data, scope);
        issues.extend(self.misfits.iter().cloned());
        issues.append(&mut self.without_number(plan, numbers, unsolved));
        if numbers.problem.mode == Mode::Manual {
            issues.append(&mut self.negative(plan, numbers));
        }
        for &n in &scope.nodes {
            let Some(&(id, _)) = self.shown.get(&n) else {
                continue;
            };
            let one = |kind, port: Option<(bool, usize)>| Issue {
                kind,
                nodes: vec![plan.nodes[n].id.clone()],
                connections: vec![],
                port: port.map(|(output, port)| IssuePort {
                    output,
                    port: port as u32,
                }),
            };
            let node = &numbers.problem.nodes[id];
            if let (Kind::Storage(fill), Mode::Full) = (node.kind, numbers.problem.mode) {
                let used = |output| numbers.sums.contains_key(&(id, output, 0));
                let missing = match (used(false), used(true)) {
                    (true, false) => true,
                    (false, true) => false,
                    _ => continue,
                };
                let blocks = match fill {
                    Fill::PartiallyFull => false,
                    Fill::Full => missing,
                    Fill::Empty => !missing,
                    Fill::InputEqualsOutput => true,
                };
                if blocks {
                    issues.push(one(IssueKind::Blocked, Some((missing, 0))));
                }
            }
            if let (Some(value), Some(limit)) = (&numbers.values[id], &node.limit) {
                if numbers.problem.mode != Mode::Manual {
                    if value < limit {
                        issues.push(one(IssueKind::Held, held[id]));
                    }
                } else if value != limit {
                    issues.push(one(IssueKind::Conflict, None));
                }
            }
        }
        issues
    }

    /// Nodes that the game data does not know.
    fn left_out(&self, plan: &Plan, data: &GameData, scope: &Scope) -> Vec<Issue> {
        let issue = |&n: &usize| {
            let node = &plan.nodes[n];
            let kind = match &node.kind {
                _ if self.shown.contains_key(&n) => return None,
                NodeKind::Recipe { recipe } if !data.recipes.iter().any(|r| r.name == *recipe) => {
                    IssueKind::UnknownRecipe
                }
                NodeKind::Recipe { .. } | NodeKind::Sink | NodeKind::Depot => {
                    IssueKind::UnknownSetting
                }
                _ => return None,
            };
            let connections = scope.connections.iter().map(|&c| &plan.connections[c]);
            Some(Issue {
                kind,
                nodes: vec![node.id.clone()],
                connections: connections
                    .filter(|c| c.from.node == node.id || c.to.node == node.id)
                    .map(|c| c.id.clone())
                    .collect(),
                port: None,
            })
        };
        scope.nodes.iter().filter_map(issue).collect()
    }

    fn without_number(&self, plan: &Plan, numbers: &Numbers, unsolved: &[usize]) -> Vec<Issue> {
        let problem = numbers.problem;
        let edges: Vec<usize> = (0..problem.edges.len())
            .filter(|&e| numbers.flows[e].is_none())
            .collect();
        let nodes = (0..problem.nodes.len()).filter(|&n| {
            let storage = matches!(problem.nodes[n].kind, Kind::Storage(_));
            // Nothing goes through a storage without edges.
            numbers.values[n].is_none() && !storage || self.unknown.contains(&n)
        });
        let mut blueprints: BTreeMap<usize, Issue> = BTreeMap::new();
        let mut issues = vec![];
        for group in groups(problem, &edges, nodes) {
            let any = |test: &dyn Fn(usize) -> bool| group.halves.iter().any(|h| test(h.0));
            let kind = if any(&|n| self.unknown.contains(&n)) {
                IssueKind::Blueprint
            } else if any(&|n| {
                // A storage has two sides, and the other one can be the problem.
                let split = problem.nodes[n].kind == Kind::Storage(Fill::PartiallyFull);
                !split && unsolved.contains(&n)
            }) {
                IssueKind::Unsolved
            } else if !any(&|n| !matches!(problem.nodes[n].kind, Kind::Junction { .. })) {
                IssueKind::Unconnected
            } else if problem.mode == Mode::Manual {
                IssueKind::Unentered
            } else {
                IssueKind::Unlimited
            };
            let mut issue = self.issue(plan, problem, kind, &group);
            if issue.nodes.is_empty() {
                // The port of an outpost that nothing is connected to.
                if group.edges.is_empty() {
                    continue;
                }
                let owners = group.halves.iter().map(|h| self.owners[h.0]);
                let owners: BTreeSet<usize> = owners.collect();
                issue.nodes = owners.iter().map(|&n| plan.nodes[n].id.clone()).collect();
            }
            if kind != IssueKind::Blueprint {
                issues.push(issue);
                continue;
            }
            // Its ports can each have a group of their own.
            let mut inside = group.halves.iter().filter(|h| self.unknown.contains(&h.0));
            let blueprint = self.owners[inside.next().unwrap().0];
            if let Some(known) = blueprints.get_mut(&blueprint) {
                issue.nodes.retain(|id| !known.nodes.contains(id));
                known.nodes.append(&mut issue.nodes);
                known.connections.append(&mut issue.connections);
            } else {
                blueprints.insert(blueprint, issue);
            }
        }
        issues.extend(blueprints.into_values());
        issues
    }

    fn negative(&self, plan: &Plan, numbers: &Numbers) -> Vec<Issue> {
        let problem = numbers.problem;
        let negative = |amount: &Option<Q>| amount.as_ref().is_some_and(Q::is_negative);
        let edges: Vec<usize> = (0..problem.edges.len())
            .filter(|&e| negative(&numbers.flows[e]))
            .collect();
        let nodes = (0..problem.nodes.len()).filter(|&n| negative(&numbers.values[n]));
        let groups = groups(problem, &edges, nodes).into_iter();
        groups
            .map(|mut group| {
                // A splurger can pass on a positive total next to such a flow.
                let below = |half: &&Half| negative(&numbers.values[half.0]);
                let below: BTreeSet<Half> = group.halves.iter().filter(below).copied().collect();
                if !below.is_empty() {
                    group.halves = below;
                }
                self.issue(plan, problem, IssueKind::Negative, &group)
            })
            .filter(|issue| !issue.nodes.is_empty())
            .collect()
    }

    /// With the machine that a number is best entered on first. Leaves out outposts:
    /// those only pass it on.
    fn issue(&self, plan: &Plan, problem: &Problem, kind: IssueKind, group: &Group) -> Issue {
        let rank = |id: usize| {
            let node = &problem.nodes[id];
            let outpost = matches!(plan.nodes[self.owners[id]].kind, NodeKind::Outpost { .. });
            match node.kind {
                _ if self.unknown.contains(&id) => Some(0),
                Kind::Machine if node.inputs.is_empty() => Some(1),
                Kind::Machine => Some(2),
                _ => (!outpost).then_some(3),
            }
        };
        let halves = group.halves.iter();
        let ranked = halves.filter_map(|&(id, _)| Some((rank(id)?, self.owners[id])));
        let mut nodes = vec![];
        for (_, n) in ranked.collect::<BTreeSet<_>>() {
            let id = &plan.nodes[n].id;
            if !nodes.contains(id) {
                nodes.push(id.clone());
            }
        }
        let edges = group.edges.iter().map(|&e| self.connections[e]);
        Issue {
            kind,
            nodes,
            connections: edges.map(|c| plan.connections[c].id.clone()).collect(),
            port: None,
        }
    }
}
