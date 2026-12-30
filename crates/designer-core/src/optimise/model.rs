//! The choice of recipes as a linear program: how many machines run each recipe, so
//! that every part is made at least as fast as it is used.

use std::collections::{BTreeMap, HashSet};
use std::sync::atomic::AtomicBool;

use designer_solver::lp::{Amount, Lp, Terms, Var};
use designer_solver::SolveError;
use num_rational::BigRational as Q;
use num_traits::{One, Zero};

use super::Goal;

/// A recipe that may be used.
#[derive(Clone)]
pub struct Step<'a> {
    pub recipe: &'a crate::Recipe,
    /// Per minute of one machine at 100%.
    pub inputs: Vec<(&'a str, Q)>,
    pub outputs: Vec<(&'a str, Q)>,
    /// What one machine uses at 100%.
    pub power: Q,
}

/// A part that comes from outside.
pub struct Source<'a> {
    pub part: &'a str,
    /// Per minute, `None` for as much as is asked for.
    pub limit: Option<Q>,
    /// What one of it counts for among the resources.
    pub weight: Q,
    /// Out of the ground, and not from another factory. A part can come from both.
    pub raw: bool,
}

impl Source<'_> {
    /// What one of it counts for beyond its limit. Also what is free otherwise is not
    /// there then.
    pub fn over_weight(&self) -> Q {
        if self.weight.is_zero() {
            Q::one()
        } else {
            self.weight.clone()
        }
    }
}

pub struct Model<'a> {
    pub steps: Vec<Step<'a>>,
    pub sources: Vec<Source<'a>>,
    /// Per minute at scale 1.
    pub products: Vec<(&'a str, Q)>,
    pub fluids: HashSet<&'a str>,
}

/// Which parts may not be left over.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Exact {
    /// Liquids and gases, because no sink takes them, and the products.
    FluidsAndProducts,
    Fluids,
    Products,
    Nothing,
}

/// What to try in turn, each time with and without some of the products left over: that
/// can be better if one of them also comes from making another.
pub const EXACT: [[Exact; 2]; 2] = [
    [Exact::FluidsAndProducts, Exact::Fluids],
    [Exact::Products, Exact::Nothing],
];

/// What is asked of the cheapest solution.
#[derive(Clone, Copy)]
pub struct Ask<'a> {
    /// How often the products are made.
    pub scale: &'a Q,
    pub exact: Exact,
    pub goal: Goal,
    /// More than its limit may come from a source, but no more than needed.
    pub over: bool,
}

/// A solution that can still be changed.
#[derive(Clone)]
pub struct Solved {
    lp: Lp,
    goals: Vec<Var>,
    runs: Vec<Var>,
    taken: Vec<(Var, Option<Var>)>,
    surplus: Vec<Var>,
}

impl Solved {
    /// The cheapest without this step too, `None` if there is none.
    pub fn without(&self, step: usize, cancel: &AtomicBool) -> Result<Option<Self>, SolveError> {
        let mut next = self.clone();
        next.lp.forbid(next.runs[step]);
        let solved = next.lp.cheapest(&next.goals, cancel)?;
        Ok(solved.then_some(next))
    }

    pub fn flow(&self) -> Flow {
        let value = |var: Var| self.lp.value(var).into_finite().unwrap_or_default();
        let over = self.taken.iter().map(|(_, over)| over.map(value));
        let over: Vec<Q> = over.map(Option::unwrap_or_default).collect();
        let taken = self.taken.iter().zip(&over);
        Flow {
            runs: self.runs.iter().map(|run| value(*run)).collect(),
            taken: taken.map(|((w, _), over)| value(*w) + over).collect(),
            over,
            surplus: self.surplus.iter().map(|var| value(*var)).collect(),
        }
    }
}

#[derive(Clone, Debug)]
pub struct Flow {
    /// Machines at 100%, per step.
    pub runs: Vec<Q>,
    /// Per minute, per source.
    pub taken: Vec<Q>,
    /// What of that is over the limit.
    pub over: Vec<Q>,
    /// Per minute, what is made of each product beyond what is asked.
    pub surplus: Vec<Q>,
}

/// The program with a variable for each step and source, and what each part adds
/// up to: made and supplied, less what is used.
struct Draft<'a> {
    lp: Lp,
    runs: Vec<Var>,
    taken: Vec<(Var, Option<Var>)>,
    parts: BTreeMap<&'a str, Terms>,
}

impl<'a> Model<'a> {
    fn draft(&self, over: bool) -> Draft<'a> {
        let mut draft = Draft {
            lp: Lp::default(),
            runs: vec![],
            taken: vec![],
            parts: BTreeMap::new(),
        };
        // Also those that nothing makes.
        for (part, _) in &self.products {
            draft.parts.entry(part).or_default();
        }
        let parts = &mut draft.parts;
        let mut add = |part, var: Var, amount: Q| {
            *parts.entry(part).or_default().entry(var).or_default() += amount;
        };
        for step in &self.steps {
            let run = draft.lp.var(None);
            draft.runs.push(run);
            for (part, rate) in &step.inputs {
                add(part, run, -rate.clone());
            }
            for (part, rate) in &step.outputs {
                add(part, run, rate.clone());
            }
        }
        for source in &self.sources {
            let within = draft.lp.var(source.limit.clone().map(Into::into));
            add(source.part, within, Q::one());
            let over = (over && source.limit.is_some()).then(|| draft.lp.var(None));
            if let Some(over) = over {
                add(source.part, over, Q::one());
            }
            draft.taken.push((within, over));
        }
        for terms in draft.parts.values_mut() {
            terms.retain(|_, amount| !amount.is_zero());
        }
        draft
    }

    /// The one with the lowest cost for the goal, `None` if there is none.
    pub fn cheapest(&self, ask: Ask, cancel: &AtomicBool) -> Result<Option<Solved>, SolveError> {
        let Draft {
            mut lp,
            runs,
            taken,
            parts,
        } = self.draft(ask.over);
        let mut made = BTreeMap::new();
        for (part, terms) in parts {
            let wanted = self.products.iter().find(|(p, _)| *p == part);
            let exact = match ask.exact {
                Exact::FluidsAndProducts => wanted.is_some() || self.fluids.contains(part),
                Exact::Fluids => self.fluids.contains(part),
                Exact::Products => wanted.is_some(),
                Exact::Nothing => false,
            };
            let wanted = wanted.map_or_else(Q::zero, |(_, rate)| rate * ask.scale);
            made.insert(
                part,
                lp.bounded(-wanted, &terms, exact.then(Amount::default)),
            );
        }

        let sources = |over: bool| -> Terms {
            let taken = self.sources.iter().zip(&taken);
            let costs = taken.flat_map(|(source, (within, over_limit))| {
                let vars = [(!over).then_some(*within), *over_limit];
                let weight = if over {
                    source.over_weight()
                } else {
                    source.weight.clone()
                };
                vars.into_iter()
                    .flatten()
                    .map(move |v| (v, -weight.clone()))
            });
            costs.filter(|(_, cost)| !cost.is_zero()).collect()
        };
        let steps = |of: &dyn Fn(&Step) -> Q| -> Terms {
            let runs = self.steps.iter().zip(&runs);
            let costs = runs.map(|(step, run)| (*run, -of(step)));
            costs.filter(|(_, cost)| !cost.is_zero()).collect()
        };
        let mut goals = vec![];
        if ask.over {
            goals.push(lp.define(&sources(true)));
        }
        for goal in ask.goal.order() {
            goals.push(lp.define(&match goal {
                Goal::Resources => sources(false),
                Goal::Machines => steps(&|_| Q::one()),
                Goal::Power => steps(&|step| step.power.clone()),
            }));
        }
        let solved = lp.cheapest(&goals, cancel)?;
        Ok(solved.then_some(Solved {
            lp,
            goals,
            runs,
            taken,
            surplus: self.products.iter().map(|(part, _)| made[part]).collect(),
        }))
    }

    /// What a solution takes beyond the limits, by weight.
    pub fn over(&self, flow: &Flow) -> Q {
        let over = self.sources.iter().zip(&flow.over);
        over.map(|(source, over)| source.over_weight() * over).sum()
    }

    /// How often the products can be made at most, `None` if nothing limits it.
    pub fn most(&self, exact: Exact, cancel: &AtomicBool) -> Result<Option<Q>, SolveError> {
        let Draft {
            mut lp, mut parts, ..
        } = self.draft(false);
        let scale = lp.var(Some(Amount::infinite()));
        for (part, rate) in &self.products {
            let terms = parts.get_mut(part).expect("the draft has all products");
            terms.insert(scale, -rate.clone());
        }
        for (part, terms) in parts {
            if exact == Exact::Fluids && self.fluids.contains(part) {
                lp.equation(Q::zero(), &terms);
            } else {
                lp.define(&terms);
            }
        }
        let goal = lp.define(&Terms::from([(scale, Q::one())]));
        lp.maximize(goal, cancel)?;
        Ok(lp.value(scale).into_finite())
    }
}
