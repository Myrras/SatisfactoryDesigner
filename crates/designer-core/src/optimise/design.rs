//! From a solution to a factory on the canvas, and what it comes to.

use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::atomic::AtomicBool;

use num_rational::BigRational as Q;
use num_traits::{Signed, ToPrimitive};
use serde::Serialize;

use super::model::{Flow, Model, Step};
use super::{whole, Goal, Job, OptimiseError};
use crate::calc::{calculate, CalcError};
use crate::plan::{Format, NodeKind, Plan, PlanConnection, PlanNode, PortRef};
use crate::settings::{Solver, SummaryScope};
use crate::summary::{summarise, PartAmount, Selection};
use crate::{Amount, PartRate};

/// The room for a machine on the canvas, and for each of its ports.
const COLUMN: f64 = 260.0;
const GAP: f64 = 70.0;
const PORT: f64 = 48.0;
const MACHINE: f64 = 108.0;

const OUTPOST: &str = "outpost";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Design {
    pub goal: Goal,
    pub products: Vec<PartRate>,
    pub supplied: Vec<Supplied>,
    /// Made, but not asked for.
    pub left: Vec<Extra>,
    pub recipes: Vec<Used>,
    /// Whole machines.
    pub machines: Amount,
    /// On average, as in the summary.
    pub power: String,
    pub cost: Vec<PartAmount>,
    pub plan: Plan,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Supplied {
    pub part: String,
    pub per_minute: Amount,
    /// How much of it is more than there is.
    pub over: Amount,
    /// Out of the ground, and not from another factory.
    pub raw: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Extra {
    pub part: String,
    pub per_minute: Amount,
    /// No sink takes it.
    pub fluid: bool,
}

#[derive(Debug, Serialize)]
pub struct Used {
    pub recipe: String,
    pub machine: String,
    pub alternate: bool,
    /// Whole machines.
    pub count: Amount,
    /// Percent.
    pub clock: Amount,
}

/// What gives or takes a part inside the outpost.
#[derive(Default)]
struct Ends {
    machines: Vec<PortRef>,
    /// The port of the outpost.
    outside: Option<PortRef>,
}

fn port(node: &str, port: usize, inside: bool) -> PortRef {
    PortRef {
        node: node.to_owned(),
        port: port as u32,
        inside,
    }
}

impl Job<'_> {
    /// Whole machines at the highest clock speed or a little lower.
    fn count(&self, run: &Q) -> Q {
        (run / &self.clock).ceil()
    }

    pub(super) fn whole_machines(&self, flow: &Flow) -> Q {
        flow.runs.iter().map(|run| self.count(run)).sum()
    }

    /// Of the whole machines, near enough to compare.
    fn power(&self, model: &Model, flow: &Flow) -> f64 {
        let float = |q: &Q| q.to_f64().unwrap_or(f64::MAX);
        let used = model.steps.iter().zip(&flow.runs);
        let used = used.filter(|(_, run)| run.is_positive());
        used.map(|(step, run)| {
            let runs = self.game.data.machines.iter();
            let mut runs = runs.filter(|m| m.name == step.recipe.machine);
            let exponent = runs
                .next()
                .and_then(|m| m.overclock_power_exponent.as_ref());
            let count = self.count(run);
            let clock = float(&(run / &count));
            float(&step.power) * float(&count) * clock.powf(exponent.map_or(1.0, |e| float(&e.0)))
        })
        .sum()
    }

    pub(super) fn compare(&self, model: &Model, goal: Goal, a: &Flow, b: &Flow) -> Ordering {
        let resources = |flow: &Flow| -> Q {
            let taken = model.sources.iter().zip(&flow.taken);
            taken.map(|(source, taken)| &source.weight * taken).sum()
        };
        let by = |goal| match goal {
            Goal::Resources => resources(a).cmp(&resources(b)),
            Goal::Machines => self.whole_machines(a).cmp(&self.whole_machines(b)),
            Goal::Power => self.power(model, a).total_cmp(&self.power(model, b)),
        };
        let orders = goal.order().into_iter().map(by);
        orders.fold(Ordering::Equal, Ordering::then)
    }

    pub(super) fn design(
        &self,
        model: &Model,
        goal: Goal,
        scale: &Q,
        flow: &Flow,
        cancel: &AtomicBool,
    ) -> Result<Design, OptimiseError> {
        let runs = model.steps.iter().zip(&flow.runs);
        let runs: Vec<(&Step, &Q)> = runs.filter(|(_, run)| run.is_positive()).collect();
        let products: Vec<(&str, Q)> = self
            .products
            .iter()
            .map(|(part, rate)| (*part, rate * scale))
            .collect();

        let mut supplied: Vec<Supplied> = vec![];
        for ((source, taken), over) in model.sources.iter().zip(&flow.taken).zip(&flow.over) {
            if taken.is_positive() {
                supplied.push(Supplied {
                    part: source.part.to_owned(),
                    per_minute: Amount(taken.clone()),
                    over: Amount(over.clone()),
                    raw: self.game.raw.contains(&source.part),
                });
            }
        }
        // What comes in and is made, less what is used and asked for.
        let mut rest: BTreeMap<&str, Q> = BTreeMap::new();
        for source in &supplied {
            *rest.entry(&source.part).or_default() += &source.per_minute.0;
        }
        let inputs: Vec<&str> = rest.keys().copied().collect();
        for (part, rate) in &products {
            *rest.entry(part).or_default() -= rate;
        }
        for (step, run) in &runs {
            for (part, rate) in &step.inputs {
                *rest.entry(part).or_default() -= rate * *run;
            }
            for (part, rate) in &step.outputs {
                *rest.entry(part).or_default() += rate * *run;
            }
        }
        rest.retain(|_, rate| rate.is_positive());
        let mut outputs: Vec<&str> = products.iter().map(|(part, _)| *part).collect();
        let others = rest.keys().filter(|part| !outputs.contains(part));
        let others: Vec<&str> = others.copied().collect();
        outputs.extend(others);

        let mut outpost = PlanNode::new(
            OUTPOST.to_owned(),
            None,
            NodeKind::Outpost {
                title: products[0].0.to_owned(),
                blueprint: self.request.blueprint,
                inputs: inputs.len() as u32,
                outputs: outputs.len() as u32,
            },
        );
        if self.request.blueprint {
            outpost.limit = "1".to_owned();
        }
        let mut nodes = vec![outpost];
        let mut recipes = vec![];
        let columns = columns(&runs);
        let mut order: Vec<usize> = (0..runs.len()).collect();
        order.sort_by_key(|&i| columns[i]);

        let mut parts: BTreeMap<&str, [Ends; 2]> = BTreeMap::new();
        for (side, ports) in [&inputs, &outputs].into_iter().enumerate() {
            for (i, part) in ports.iter().enumerate() {
                let ends = parts.entry(part).or_default();
                ends[side].outside = Some(port(OUTPOST, i, true));
            }
        }
        for &i in &order {
            let (step, run) = runs[i];
            let count = self.count(run);
            let clock = run / &count * whole(100);
            let id = format!("m{i}");
            let mut node = PlanNode::new(
                id.clone(),
                Some(OUTPOST.to_owned()),
                NodeKind::Recipe {
                    recipe: step.recipe.name.clone(),
                },
            );
            node.limit = count.to_string();
            node.clock = (clock != whole(100)).then(|| clock.to_string());
            // Otherwise the defaults of the user would change the numbers.
            node.auto_round = Some(false);
            node.ppm = Some(false);
            node.x = columns[i] as f64 * 2.0 * COLUMN;
            nodes.push(node);
            recipes.push(Used {
                recipe: step.recipe.name.clone(),
                machine: step.recipe.machine.clone(),
                alternate: step.recipe.alternate,
                count: Amount(count),
                clock: Amount(clock),
            });
            for (side, rates) in [&step.outputs, &step.inputs].into_iter().enumerate() {
                for (at, (part, _)) in rates.iter().enumerate() {
                    let ends = &mut parts.entry(part).or_default()[side];
                    ends.machines.push(port(&id, at, false));
                }
            }
        }

        let mut connections = vec![];
        let mut connect = |part: &str, from: &PortRef, to: &PortRef| {
            connections.push(PlanConnection {
                id: format!("c{}", connections.len()),
                from: from.clone(),
                to: to.clone(),
                part: part.to_owned(),
                waypoints: vec![],
                built: false,
            });
        };
        for (i, (part, [gives, takes])) in parts.into_iter().enumerate() {
            // What is made here goes before what comes from outside, and what is
            // needed here before what leaves. Otherwise a machine could stand still.
            let both = |ends: &Ends| ends.outside.is_some() && !ends.machines.is_empty();
            let kind = match (both(&gives), both(&takes)) {
                (true, true) => Some(NodeKind::PrioritySplurger),
                (true, false) => Some(NodeKind::PriorityMerger),
                (false, true) => Some(NodeKind::PrioritySplitter),
                _ if gives.machines.len() > 1 && takes.machines.len() > 1 => {
                    Some(NodeKind::Splurger)
                }
                _ => None,
            };
            let Some(kind) = kind else {
                for from in gives.machines.iter().chain(&gives.outside) {
                    for to in takes.machines.iter().chain(&takes.outside) {
                        connect(part, from, to);
                    }
                }
                continue;
            };
            let id = format!("s{i}");
            let (first, last) = kind.ports().expect("only a recipe has none");
            for from in &gives.machines {
                connect(part, from, &port(&id, 0, false));
            }
            if let Some(from) = &gives.outside {
                connect(part, from, &port(&id, first as usize - 1, false));
            }
            for to in &takes.machines {
                connect(part, &port(&id, 0, false), to);
            }
            if let Some(to) = &takes.outside {
                connect(part, &port(&id, last as usize - 1, false), to);
            }
            // Just after the last machine that makes it.
            let column = gives.machines.iter().map(|end| {
                let node = nodes.iter().find(|n| n.id == end.node);
                node.map_or(0.0, |n| n.x)
            });
            let mut node = PlanNode::new(id, Some(OUTPOST.to_owned()), kind);
            node.x = column.fold(0.0, f64::max) + COLUMN;
            nodes.push(node);
        }
        stack(&mut nodes[1..], &connections);

        let plan = Plan {
            format: Format::default(),
            version: 1,
            nodes,
            connections,
            multipliers: self.request.multipliers.clone(),
        };
        let data = self.game.data;
        let numbers = calculate(&plan, data, Solver::Full, cancel)?;
        let everything = Selection {
            scope: SummaryScope::Everything,
            level: None,
            selected: vec![],
        };
        let summary = summarise(&plan, data, &numbers, &everything).map_err(CalcError::from)?;
        let rate = |(part, rate): (&str, Q)| PartRate {
            part: part.to_owned(),
            per_minute: Amount(rate),
        };
        let left = rest
            .into_iter()
            .map(|(part, rate)| Extra {
                fluid: self.game.fluids.contains(part),
                part: part.to_owned(),
                per_minute: Amount(rate),
            })
            .collect();
        Ok(Design {
            goal,
            products: products.into_iter().map(rate).collect(),
            supplied,
            left,
            recipes,
            machines: Amount(self.whole_machines(flow)),
            power: summary.power.used_average,
            cost: summary.costs,
            plan,
        })
    }
}

/// How far to the right each one goes: after all that it gets parts from, apart
/// from what goes round in a circle.
fn columns(runs: &[(&Step, &Q)]) -> Vec<usize> {
    fn visit(
        i: usize,
        before: &[Vec<usize>],
        done: &mut Vec<Option<usize>>,
        open: &mut Vec<bool>,
    ) -> usize {
        if let Some(column) = done[i] {
            return column;
        }
        open[i] = true;
        let mut column = 0;
        for &from in &before[i] {
            if !open[from] {
                column = column.max(visit(from, before, done, open) + 1);
            }
        }
        open[i] = false;
        done[i] = Some(column);
        column
    }
    let makers = |part: &str| -> Vec<usize> {
        let makes = |step: &Step| step.outputs.iter().any(|(p, _)| *p == part);
        (0..runs.len()).filter(|&i| makes(runs[i].0)).collect()
    };
    let before: Vec<Vec<usize>> = runs
        .iter()
        .map(|(step, _)| {
            let makers = step.inputs.iter().flat_map(|(part, _)| makers(part));
            makers.collect::<BTreeSet<_>>().into_iter().collect()
        })
        .collect();
    let (mut done, mut open) = (vec![None; runs.len()], vec![false; runs.len()]);
    (0..runs.len())
        .map(|i| visit(i, &before, &mut done, &mut open))
        .collect()
}

/// Puts what is in each column under each other, near what it gets parts from.
fn stack(nodes: &mut [PlanNode], connections: &[PlanConnection]) {
    let mut middles: HashMap<String, f64> = HashMap::new();
    nodes.sort_by(|a, b| a.x.total_cmp(&b.x));
    for column in nodes.chunk_by_mut(|a, b| a.x == b.x) {
        let near = |id: &str| {
            let from = connections.iter().filter(|c| c.to.node == id);
            let from = from.map(|c| {
                // The ports of the outpost are around the middle.
                let middle = middles.get(&c.from.node).copied();
                middle.unwrap_or(f64::from(c.from.port))
            });
            let from: Vec<f64> = from.collect();
            from.iter().sum::<f64>() / from.len().max(1) as f64
        };
        column.sort_by(|a, b| near(&a.id).total_cmp(&near(&b.id)));
        let height = |id: &str| {
            let ports = |ends: &dyn Fn(&PlanConnection) -> Option<u32>| {
                connections
                    .iter()
                    .filter_map(ends)
                    .max()
                    .map_or(0, |last| last + 1)
            };
            let takes = ports(&|c| (c.to.node == id).then_some(c.to.port));
            let gives = ports(&|c| (c.from.node == id).then_some(c.from.port));
            (f64::from(takes.max(gives)) * PORT).max(MACHINE)
        };
        let heights: Vec<f64> = column.iter().map(|n| height(&n.id)).collect();
        let total = heights.iter().sum::<f64>() + GAP * (heights.len() - 1) as f64;
        let mut y = -(total / 2.0).round();
        for (node, height) in column.iter_mut().zip(heights) {
            node.y = y;
            middles.insert(node.id.clone(), y + height / 2.0);
            y += height + GAP;
        }
    }
}
