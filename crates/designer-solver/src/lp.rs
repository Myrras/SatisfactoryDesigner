//! Exact sparse simplex on a dictionary: every basic variable is written as
//! `constant + Σ coefficient · nonbasic`, with all nonbasic variables at zero.

use std::collections::{BTreeMap, BTreeSet};
use std::iter::Sum;
use std::sync::atomic::{AtomicBool, Ordering};

use num_traits::{One, Signed, Zero};

use crate::{SolveError, Q};

pub(crate) type Var = usize;
pub(crate) type Terms = BTreeMap<Var, Q>;

/// `finite + infinite · ∞`. The field order makes the comparison lexicographic.
#[derive(Clone, Debug, Default, PartialEq, Eq, PartialOrd, Ord)]
pub(crate) struct Amount {
    pub infinite: Q,
    pub finite: Q,
}

impl From<Q> for Amount {
    fn from(finite: Q) -> Self {
        Self {
            infinite: Q::zero(),
            finite,
        }
    }
}

impl Amount {
    fn is_zero(&self) -> bool {
        self.infinite.is_zero() && self.finite.is_zero()
    }

    fn add_scaled(&mut self, other: &Self, factor: &Q) {
        self.finite += factor * &other.finite;
        if !other.infinite.is_zero() {
            self.infinite += factor * &other.infinite;
        }
    }

    fn scaled(&self, factor: &Q) -> Self {
        let mut scaled = Self::default();
        scaled.add_scaled(self, factor);
        scaled
    }

    fn minus(mut self, other: &Self) -> Self {
        self.add_scaled(other, &-Q::one());
        self
    }

    pub fn into_finite(self) -> Option<Q> {
        self.infinite.is_zero().then_some(self.finite)
    }
}

impl<'a> Sum<&'a Amount> for Amount {
    fn sum<I: Iterator<Item = &'a Amount>>(amounts: I) -> Self {
        let mut sum = Self::default();
        amounts.for_each(|a| sum.add_scaled(a, &Q::one()));
        sum
    }
}

#[derive(Clone, Default)]
struct Row {
    constant: Amount,
    terms: Terms,
}

impl Row {
    fn add(&mut self, var: Var, coefficient: Q) {
        if coefficient.is_zero() {
            return;
        }
        let entry = self.terms.entry(var).or_default();
        *entry += coefficient;
        if entry.is_zero() {
            self.terms.remove(&var);
        }
    }

    fn add_scaled(&mut self, row: &Row, factor: &Q) {
        self.constant.add_scaled(&row.constant, factor);
        for (&var, coefficient) in &row.terms {
            self.add(var, factor * coefficient);
        }
    }

    fn negate(&mut self) {
        self.constant = self.constant.scaled(&-Q::one());
        for coefficient in self.terms.values_mut() {
            *coefficient = -std::mem::take(coefficient);
        }
    }
}

/// Variables are ≥ 0 in [`Lp::maximize`]; `equation` alone does not care about signs.
#[derive(Default)]
pub(crate) struct Lp {
    rows: BTreeMap<Var, Row>,
    /// For each nonbasic variable the basic variables whose row mentions it.
    columns: Vec<BTreeSet<Var>>,
    upper: Vec<Option<Amount>>,
    /// The dictionary holds `upper - x` instead of `x`.
    flipped: Vec<bool>,
    frozen: Vec<bool>,
}

impl Lp {
    pub fn var(&mut self, upper: Option<Amount>) -> Var {
        self.columns.push(BTreeSet::new());
        self.upper.push(upper);
        self.flipped.push(false);
        self.frozen.push(false);
        self.upper.len() - 1
    }

    fn reduce(&self, constant: Amount, terms: &Terms) -> Row {
        let mut reduced = Row {
            constant,
            terms: Terms::new(),
        };
        for (&var, coefficient) in terms {
            let mut factor = coefficient.clone();
            if self.flipped[var] {
                let upper = self.upper[var].as_ref().unwrap();
                reduced.constant.add_scaled(upper, &factor);
                factor = -factor;
            }
            match self.rows.get(&var) {
                Some(row) => reduced.add_scaled(row, &factor),
                None => reduced.add(var, factor),
            }
        }
        reduced
    }

    fn insert(&mut self, basic: Var, row: Row) {
        for &var in row.terms.keys() {
            self.columns[var].insert(basic);
        }
        self.rows.insert(basic, row);
    }

    fn remove(&mut self, basic: Var) -> Row {
        let row = self.rows.remove(&basic).unwrap();
        for &var in row.terms.keys() {
            self.columns[var].remove(&basic);
        }
        row
    }

    /// Adds a variable equal to `Σ terms`.
    pub fn define(&mut self, terms: &Terms) -> Var {
        let row = self.reduce(Amount::default(), terms);
        let var = self.var(None);
        self.insert(var, row);
        var
    }

    /// Adds `constant + Σ terms = 0`. Returns false, and adds nothing, if that is a contradiction.
    pub fn equation(&mut self, constant: Q, terms: &Terms) -> bool {
        let row = self.reduce(constant.into(), terms);
        let pivot = row.terms.keys().min_by_key(|&&v| self.columns[v].len());
        match pivot {
            Some(&var) => {
                self.solve_for(row, var, None);
                true
            }
            None => row.constant.is_zero(),
        }
    }

    /// Turns `leaving = row` (or `0 = row`) into a row for `entering` and substitutes it.
    fn solve_for(&mut self, mut row: Row, entering: Var, leaving: Option<Var>) {
        let factor = -row.terms.remove(&entering).unwrap().recip();
        if let Some(leaving) = leaving {
            row.terms.insert(leaving, -Q::one());
        }
        let mut solved = Row::default();
        solved.add_scaled(&row, &factor);
        for basic in std::mem::take(&mut self.columns[entering]) {
            let mut other = self.rows.remove(&basic).unwrap();
            let coefficient = other.terms.remove(&entering).unwrap();
            other.add_scaled(&solved, &coefficient);
            for &var in solved.terms.keys() {
                if other.terms.contains_key(&var) {
                    self.columns[var].insert(basic);
                } else {
                    self.columns[var].remove(&basic);
                }
            }
            self.rows.insert(basic, other);
        }
        self.insert(entering, solved);
    }

    fn flip(&mut self, var: Var) {
        let upper = self.upper[var].clone().unwrap();
        self.flipped[var] = !self.flipped[var];
        if let Some(row) = self.rows.get_mut(&var) {
            row.negate();
            row.constant.add_scaled(&upper, &Q::one());
            return;
        }
        for basic in &self.columns[var] {
            let row = self.rows.get_mut(basic).unwrap();
            let coefficient = row.terms.get_mut(&var).unwrap();
            row.constant.add_scaled(&upper, coefficient);
            *coefficient = -std::mem::take(coefficient);
        }
    }

    /// Maximises the defined variable `goal`, then freezes it at that maximum.
    pub fn maximize(&mut self, goal: Var, cancel: &AtomicBool) -> Result<(), SolveError> {
        let mut stalled = 0;
        loop {
            if cancel.load(Ordering::Relaxed) {
                return Err(SolveError::Cancelled);
            }
            let mut candidates = self.rows[&goal]
                .terms
                .iter()
                .filter(|(&v, c)| c.is_positive() && !self.frozen[v]);
            // Bland's rule cannot cycle but is slow, so it only takes over after a long stall.
            let entering = if stalled > 50 {
                candidates.next()
            } else {
                candidates.max_by(|a, b| a.1.cmp(b.1).then(b.0.cmp(a.0)))
            };
            let Some((&entering, _)) = entering else {
                break;
            };
            let mut step = self.upper[entering].clone().map(|upper| (upper, entering));
            for &basic in &self.columns[entering] {
                let row = &self.rows[&basic];
                let slope = &row.terms[&entering];
                let limit = if slope.is_negative() {
                    row.constant.scaled(&-slope.recip())
                } else if let Some(upper) = &self.upper[basic] {
                    upper.clone().minus(&row.constant).scaled(&slope.recip())
                } else {
                    continue;
                };
                if step.as_ref().is_none_or(|s| (&limit, basic) < (&s.0, s.1)) {
                    step = Some((limit, basic));
                }
            }
            let (length, leaving) = step.expect("every goal is a sum of bounded variables");
            stalled = if length.is_zero() { stalled + 1 } else { 0 };
            if leaving == entering {
                self.flip(entering);
                continue;
            }
            if self.rows[&leaving].terms[&entering].is_positive() {
                self.flip(leaving);
            }
            let row = self.remove(leaving);
            // `remove` dropped the leaving row from the column, so it is not substituted into itself.
            self.solve_for(row, entering, Some(leaving));
        }
        for &var in self.rows[&goal].terms.keys() {
            self.frozen[var] = true;
        }
        Ok(())
    }

    /// The value with all nonbasic variables at zero.
    pub fn value(&self, var: Var) -> Amount {
        let row = self.rows.get(&var);
        let value = row.map(|r| r.constant.clone()).unwrap_or_default();
        if self.flipped[var] {
            self.upper[var].clone().unwrap().minus(&value)
        } else {
            value
        }
    }

    /// The value if the equations alone pin it down.
    pub fn determined(&self, var: Var) -> Option<Q> {
        let row = self.rows.get(&var)?;
        row.terms.is_empty().then(|| row.constant.finite.clone())
    }
}
