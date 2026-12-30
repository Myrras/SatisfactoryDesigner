//! From a solution to a factory on the canvas, and what it comes to.

use std::cmp::Ordering;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::sync::atomic::AtomicBool;

use num_rational::BigRational as Q;
use num_traits::{One, Signed, ToPrimitive};
use serde::Serialize;

use super::model::{Flow, Model, Step};
use super::{fuel, slowest, whole, Goal, Job, OptimiseError};
use crate::calc::{calculate, CalcError};
use crate::plan::{Format, NodeKind, Plan, PlanConnection, PlanNode, PortRef};
use crate::settings::{Solver, SummaryScope};
use crate::summary::{standby, summarise, PartAmount, Selection};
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
    /// On average, as in the summary: what the machines use, what the generators make, and
    /// what is left of that.
    pub power: String,
    pub made: String,
    pub net: String,
    pub cost: Vec<PartAmount>,
    pub plan: Plan,
    /// What goes over each connection of the plan, by its id.
    pub flows: BTreeMap<String, Option<Amount>>,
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
    /// Per minute, what all of them take if they are generators. Empty for the others.
    pub burns: Vec<PartRate>,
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

/// The machines of one node on the canvas.
struct Group {
    /// Its step in the model.
    step: usize,
    /// At 100% clock speed.
    run: Q,
    /// Whole machines.
    count: Q,
    /// 1 for 100%.
    clock: Q,
    /// Its output of this product is all left over.
    surplus: Option<usize>,
}

impl Job<'_> {
    /// The machines a solution takes: whole ones, at the highest clock speed or a little
    /// lower. What is left over of a product comes from machines of its own, because
    /// nothing else on the canvas divides an exact amount.
    fn groups(&self, model: &Model, flow: &Flow, goal: Goal) -> Vec<Group> {
        // Overclocking always takes more power.
        let most = match goal {
            Goal::Power => self.clock.clone().min(Q::one()),
            _ => self.clock.clone(),
        };
        let mut groups = vec![];
        let mut add = |step, run: Q, surplus| {
            let count = (&run / &most).ceil();
            // Slower than allowed is as slow as allowed, with pauses.
            let clock = (&run / &count).max(slowest());
            groups.push(Group {
                step,
                run,
                count,
                clock,
                surplus,
            });
        };
        let mut surplus = flow.surplus.clone();
        for (i, (step, run)) in model.steps.iter().zip(&flow.runs).enumerate() {
            let mut run = run.clone();
            for (product, (part, _)) in model.products.iter().enumerate() {
                let rate = step.outputs.iter().find(|(p, _)| p == part);
                let Some((_, rate)) = rate else { continue };
                let taken = (&surplus[product] / rate).min(run.clone());
                if taken.is_positive() {
                    surplus[product] -= rate * &taken;
                    run -= &taken;
                    add(i, taken, Some(product));
                }
            }
            if run.is_positive() {
                add(i, run, None);
            }
        }
        groups
    }

    pub(super) fn whole_machines(&self, model: &Model, flow: &Flow, goal: Goal) -> Q {
        let groups = self.groups(model, flow, goal);
        groups.into_iter().map(|group| group.count).sum()
    }

    /// Near enough to compare.
    fn power(&self, model: &Model, flow: &Flow, goal: Goal) -> f64 {
        let float = |q: &Q| q.to_f64().unwrap_or(f64::MAX);
        let groups = self.groups(model, flow, goal).into_iter();
        let power = groups.map(|group| {
            let step = &model.steps[group.step];
            let mut runs = self.game.data.machines.iter();
            let runs = runs.find(|m| m.name == step.recipe.machine);
            let exponent = runs.and_then(|m| m.overclock_power_exponent.as_ref());
            let count = group.run / &group.clock;
            let idle = if step.power.is_positive() {
                float(&((group.count - &count) * standby()))
            } else {
                0.0
            };
            let exponent = exponent.map_or(1.0, |e| float(&e.0));
            float(&step.power) * float(&count) * float(&group.clock).powf(exponent) + idle
        });
        power.sum()
    }

    pub(super) fn compare(&self, model: &Model, goal: Goal, a: &Flow, b: &Flow) -> Ordering {
        let resources = |flow: &Flow| -> Q {
            let taken = model.sources.iter().zip(&flow.taken);
            taken.map(|(source, taken)| &source.weight * taken).sum()
        };
        let machines = |flow| self.whole_machines(model, flow, goal);
        let by = |of| match of {
            Goal::Resources => resources(a).cmp(&resources(b)),
            Goal::Machines => machines(a).cmp(&machines(b)),
            Goal::Power => {
                let power = |flow| self.power(model, flow, goal);
                power(a).total_cmp(&power(b))
            }
        };
        // Whatever the goal, no more than needed of what there is not.
        let over = model.over(a).cmp(&model.over(b));
        goal.order().into_iter().map(by).fold(over, Ordering::then)
    }

    pub(super) fn design(
        &self,
        model: &Model,
        goal: Goal,
        scale: &Q,
        flow: &Flow,
        cancel: &AtomicBool,
    ) -> Result<Design, OptimiseError> {
        let groups = self.groups(model, flow, goal);
        let steps: Vec<&Step> = groups.iter().map(|g| &model.steps[g.step]).collect();
        let products: Vec<(&str, Q)> = self
            .products
            .iter()
            .map(|(part, rate)| (*part, rate * scale))
            .collect();

        let rate = |(part, rate): (&str, Q)| PartRate {
            part: part.to_owned(),
            per_minute: Amount(rate),
        };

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
        let inputs: Vec<(&str, bool)> = rest.keys().map(|part| (*part, false)).collect();
        // Power goes over no belt.
        let goes = |part: &str| fuel(part).is_none();
        for (part, rate) in products.iter().filter(|(part, _)| goes(part)) {
            *rest.entry(part).or_default() -= rate;
        }
        for (step, Group { run, .. }) in steps.iter().zip(&groups) {
            for (part, rate) in &step.inputs {
                *rest.entry(part).or_default() -= rate * run;
            }
            for (part, rate) in step.outputs.iter().filter(|(part, _)| goes(part)) {
                *rest.entry(part).or_default() += rate * run;
            }
        }
        rest.retain(|_, rate| rate.is_positive());
        // The products, and then what is left over: also of a product.
        let asked = |part: &str| products.iter().any(|(p, _)| *p == part);
        let sent = products.iter().filter(|(part, _)| goes(part));
        let mut outputs: Vec<(&str, bool)> = sent.map(|(part, _)| (*part, false)).collect();
        outputs.extend(rest.keys().map(|part| (*part, asked(part))));

        let mut outpost = PlanNode::new(
            OUTPOST.to_owned(),
            None,
            NodeKind::Outpost {
                title: match fuel(products[0].0) {
                    None => products[0].0.to_owned(),
                    Some("") => "Power".to_owned(),
                    Some(fuel) => format!("Power from {fuel}"),
                },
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
        let columns = columns(&steps);
        let mut order: Vec<usize> = (0..steps.len()).collect();
        order.sort_by_key(|&i| columns[i]);

        // Per part, apart for what is left over of a product, who gives and who takes.
        let mut parts: BTreeMap<(&str, bool), [Ends; 2]> = BTreeMap::new();
        for (side, ports) in [&inputs, &outputs].into_iter().enumerate() {
            for (i, key) in ports.iter().enumerate() {
                let ends = parts.entry(*key).or_default();
                ends[side].outside = Some(port(OUTPOST, i, true));
            }
        }
        for &i in &order {
            let (step, group) = (steps[i], &groups[i]);
            let clock = &group.clock * whole(100);
            let id = format!("m{i}");
            let mut node = PlanNode::new(
                id.clone(),
                Some(OUTPOST.to_owned()),
                NodeKind::Recipe {
                    recipe: step.recipe.name.clone(),
                },
            );
            node.limit = (&group.run / &group.clock).to_string();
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
                count: Amount(group.count.clone()),
                clock: Amount(clock),
                burns: if step.outputs.iter().all(|(part, _)| goes(part)) {
                    vec![]
                } else {
                    let burns = step.inputs.iter();
                    let burns = burns.map(|(part, each)| rate((*part, each * &group.run)));
                    burns.collect()
                },
            });
            for (side, rates) in [&step.outputs, &step.inputs].into_iter().enumerate() {
                let rates = rates.iter().enumerate();
                for (at, (part, _)) in rates.filter(|(_, (part, _))| goes(part)) {
                    let product = group.surplus.map(|product| model.products[product].0);
                    let left = side == 0 && product == Some(*part);
                    let ends = &mut parts.entry((part, left)).or_default()[side];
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
        for (i, ((part, _), [gives, takes])) in parts.into_iter().enumerate() {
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
            machines: Amount(groups.into_iter().map(|group| group.count).sum()),
            power: summary.power.used_average,
            made: summary.power.made_average,
            net: summary.power.net_average,
            cost: summary.costs,
            plan,
            flows: numbers.flows,
        })
    }
}

/// How far to the right each one goes: after all that it gets parts from, apart
/// from what goes round in a circle.
fn columns(steps: &[&Step]) -> Vec<usize> {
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
        (0..steps.len()).filter(|&i| makes(steps[i])).collect()
    };
    let before: Vec<Vec<usize>> = steps
        .iter()
        .map(|step| {
            let makers = step.inputs.iter().flat_map(|(part, _)| makers(part));
            makers.collect::<BTreeSet<_>>().into_iter().collect()
        })
        .collect();
    let (mut done, mut open) = (vec![None; steps.len()], vec![false; steps.len()]);
    (0..steps.len())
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
