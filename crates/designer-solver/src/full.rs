use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};

use num_traits::{One, ToPrimitive, Zero};

use crate::lp::{Amount, Lp, Terms, Var};
use crate::{balance, basic, limits, Part, SolveError, Unit, Q};

const MAX_SWEEPS: usize = 4096;

/// How full the edges start, seen from the source and from the target, relative to what all
/// limited units can move together. A loop can settle differently when it starts empty or full.
const STARTS: [[f64; 2]; 2] = [[1.0, 1.0], [0.0, 1000.0]];

/// How far the flows of a known state are raised to see whether its loops can run faster. The
/// regimes right next to that state show up in the first sweeps.
const RAISE: f64 = 1.001;
const NEARBY_SWEEPS: usize = 16;

/// What stops a unit from running faster.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
enum Bound {
    Limit,
    Leader,
    /// Everything this side can get or get rid of is used.
    Side(usize),
}

/// Which alternative holds at every unit and edge. With that fixed a steady state is linear.
#[derive(Clone, PartialEq, Eq, Hash)]
struct Regime {
    bounds: Vec<Bound>,
    /// Per side the port that takes the remainder: earlier ports are used up, later ones idle.
    marginal: Vec<Vec<usize>>,
    /// Per edge whether the source port has the lower level.
    from_source: Vec<bool>,
}

struct State {
    flows: Vec<Amount>,
    values: Vec<Amount>,
    bounds: Vec<Bound>,
}

impl State {
    /// Running units come first: a loop that has locked up leaves more for the others, so the
    /// largest flow alone could prefer a factory that partly stands still.
    fn rank(&self) -> (usize, Amount) {
        let idle = Amount::default();
        let running = self.values.iter().filter(|&v| *v != idle).count();
        (running, self.values.iter().sum())
    }
}

/// `[from the source, from the target]`: the most each end can move if the other end lets it.
type Offers = Vec<[f64; 2]>;

/// One component. Units and edges are numbered by their position in it.
struct Network {
    /// Edge numbers of the whole problem.
    edges: Vec<usize>,
    /// Per unit, side and port the edges.
    ports: Vec<Vec<Vec<Vec<usize>>>>,
    /// Per unit and side.
    is_output: Vec<Vec<bool>>,
    rates: Vec<Vec<Q>>,
    float_rates: Vec<Vec<f64>>,
    leaders: Vec<Option<usize>>,
    limits: Vec<Amount>,
    float_limits: Vec<f64>,
    /// What all units with a limit of their own can move together.
    scale: f64,
    /// Stands in for infinity in the floats.
    height: f64,
}

/// Solves one component for evenly splitting and merging ports.
///
/// A steady state gives every port a level and every edge the lower level of its two ends, and
/// lets every unit run until its limit or until one of its sides is used up.
/// 1. In floats, units repeatedly tell their neighbours how much they can deliver or accept, given
///    what the others told them. At a fixed point the minimum of both is a steady state.
/// 2. The regime read from those floats turns the rules into linear equations and inequalities.
///    An exact simplex takes the largest flow that meets them, so rounding can only pick a wrong
///    regime, which has no solution, and never a wrong number.
///
/// Every result is therefore an exact steady state. That it is the largest one is a heuristic:
/// loops can have several. The search starts from empty and from full edges and from the largest
/// flow without the even rules, and then keeps raising the best state until that gains nothing.
pub(crate) fn solve(
    units: &[Unit],
    component: &[usize],
    cancel: &AtomicBool,
) -> Result<Option<Part>, SolveError> {
    let network = Network::new(units, component);
    let uneven = basic(units, component, cancel)?.flows.into_iter();
    let uneven: Vec<f64> = uneven
        .map(|(_, flow)| flow.map_or(network.height, |f| float(&f)))
        .collect();
    let state = network.steady_state(&uneven, cancel)?;
    Ok(state.map(|state| {
        let flows = state.flows.into_iter().map(Amount::into_finite);
        Part {
            values: state.values.into_iter().map(Amount::into_finite).collect(),
            flows: network.edges.into_iter().zip(flows).collect(),
            held: state
                .bounds
                .into_iter()
                .map(|bound| match bound {
                    Bound::Side(s) => Some(s),
                    _ => None,
                })
                .collect(),
        }
    }))
}

fn float(q: &Q) -> f64 {
    q.to_f64().unwrap_or(f64::MAX)
}

/// The level at which `total` runs out over the others, who take at most their offer, and one
/// more edge that takes everything.
fn level(total: f64, others: &mut [f64]) -> f64 {
    others.sort_by(f64::total_cmp);
    let mut left = total;
    for (i, &offer) in others.iter().enumerate() {
        let share = left / (others.len() - i + 1) as f64;
        if offer >= share {
            return share;
        }
        left -= offer;
    }
    left
}

impl Network {
    fn new(units: &[Unit], component: &[usize]) -> Self {
        let of_component = || component.iter().map(|&u| &units[u]);
        let mut edges: Vec<usize> = of_component()
            .flat_map(|u| u.sides.iter().flat_map(|s| s.ports.iter().flatten()))
            .copied()
            .collect();
        edges.sort_unstable();
        edges.dedup();
        let port = |port: &Vec<usize>| {
            let position = |e| edges.binary_search(e).unwrap();
            port.iter().map(position).collect()
        };
        let mut network = Self {
            ports: of_component()
                .map(|u| {
                    let sides = u.sides.iter();
                    sides.map(|s| s.ports.iter().map(port).collect()).collect()
                })
                .collect(),
            edges,
            is_output: of_component()
                .map(|u| u.sides.iter().map(|s| s.output).collect())
                .collect(),
            rates: of_component()
                .map(|u| u.sides.iter().map(|s| s.rate.clone()).collect())
                .collect(),
            float_rates: of_component()
                .map(|u| u.sides.iter().map(|s| float(&s.rate)).collect())
                .collect(),
            leaders: of_component()
                .map(|u| u.follows.map(|l| component.binary_search(&l).unwrap()))
                .collect(),
            limits: limits(units, component),
            float_limits: vec![],
            scale: 0.0,
            height: 0.0,
        };
        for (unit, rates) in of_component().zip(&network.float_rates) {
            if let Some(limit) = &unit.limit {
                network.scale += rates.iter().copied().fold(1.0, f64::max) * float(limit);
            }
        }
        network.scale = network.scale.max(1.0);
        network.height = 1e6 * network.scale;
        let limits = network.limits.iter();
        network.float_limits = limits.map(|l| network.float(l)).collect();
        network
    }

    fn float(&self, amount: &Amount) -> f64 {
        float(&amount.finite) + float(&amount.infinite) * self.height
    }

    fn steady_state(
        &self,
        uneven: &[f64],
        cancel: &AtomicBool,
    ) -> Result<Option<State>, SolveError> {
        let mut best = None;
        let mut solvable = HashMap::new();
        for start in STARTS {
            let offers = vec![start.map(|s| s * self.scale); self.edges.len()];
            self.settle(offers, false, &mut best, &mut solvable, cancel)?;
        }
        let offers = uneven.iter().map(|&flow| [flow; 2]).collect();
        self.settle(offers, true, &mut best, &mut solvable, cancel)?;
        while let Some(state) = &best {
            let raised = state.flows.iter().map(|f| [self.float(f) * RAISE; 2]);
            if !self.settle(raised.collect(), true, &mut best, &mut solvable, cancel)? {
                break;
            }
        }
        Ok(best)
    }

    /// Returns whether this led to a better state than the best one so far.
    fn settle(
        &self,
        mut offers: Offers,
        nearby: bool,
        best: &mut Option<State>,
        solvable: &mut HashMap<Regime, bool>,
        cancel: &AtomicBool,
    ) -> Result<bool, SolveError> {
        for sweep in 1..=MAX_SWEEPS {
            if cancel.load(Ordering::Relaxed) {
                return Err(SolveError::Cancelled);
            }
            // Coupled ports can overshoot by their ratio, which takes ever more damping to stop.
            let damping = (1.0 - 1.0 / (1 + (sweep / 512).pow(2)) as f64).min(0.95);
            let units = 0..self.ports.len();
            let change = (units.clone().chain(units.rev()))
                .map(|u| self.update(u, &mut offers, damping))
                .fold(0.0, f64::max);
            let settled = change < 1e-13;
            let nearby = nearby && sweep <= NEARBY_SWEEPS;
            // Loops can approach their end state forever, while the regime is long clear.
            if settled || nearby || sweep % 64 == 0 {
                let regime = self.regime(&offers);
                let known = solvable.get(&regime).copied();
                let solved = match known {
                    Some(solved) => solved,
                    None => {
                        let state = self.exact(&regime, cancel)?;
                        solvable.insert(regime, state.is_some());
                        let rank = state.as_ref().map(State::rank);
                        if rank > best.as_ref().map(State::rank) {
                            *best = state;
                            return Ok(true);
                        }
                        rank.is_some()
                    }
                };
                if settled || (solved && !nearby) {
                    break;
                }
            }
        }
        Ok(false)
    }

    /// What the other ends of a side's edges offer, per port.
    fn available(&self, u: usize, s: usize, offers: &Offers) -> Vec<f64> {
        let other = usize::from(self.is_output[u][s]);
        let port = |port: &Vec<usize>| port.iter().map(|&e| offers[e][other]).sum();
        self.ports[u][s].iter().map(port).collect()
    }

    /// The highest value that each bound allows.
    fn allowed(&self, u: usize, offers: &Offers) -> Vec<(Bound, f64)> {
        let mut all = vec![(Bound::Limit, self.float_limits[u])];
        if let Some(leader) = self.leaders[u] {
            let least = self.allowed(leader, offers).into_iter().map(|a| a.1);
            all.push((Bound::Leader, least.fold(f64::INFINITY, f64::min)));
        }
        for (s, &rate) in self.float_rates[u].iter().enumerate() {
            if rate > 0.0 {
                let available: f64 = self.available(u, s, offers).iter().sum();
                all.push((Bound::Side(s), available / rate));
            }
        }
        all
    }

    /// Recomputes what a unit offers on its edges. Returns the largest relative change.
    fn update(&self, u: usize, offers: &mut Offers, damping: f64) -> f64 {
        let mut change = 0.0f64;
        for (s, side) in self.ports[u].iter().enumerate() {
            let allowed = self.allowed(u, offers).into_iter();
            let value = allowed
                .filter(|a| a.0 != Bound::Side(s))
                .fold(f64::INFINITY, |min, a| min.min(a.1));
            let mut total = value * self.float_rates[u][s];
            let other = usize::from(self.is_output[u][s]);
            let available = self.available(u, s, offers);
            for (port, available) in side.iter().zip(available) {
                let incoming: Vec<f64> = port.iter().map(|&e| offers[e][other]).collect();
                for (i, &e) in port.iter().enumerate() {
                    let mut others = incoming.clone();
                    others.swap_remove(i);
                    let offer = &mut offers[e][1 - other];
                    let new = damping * *offer + (1.0 - damping) * level(total, &mut others);
                    if new != *offer {
                        change = change.max((new - *offer).abs() / new.max(*offer));
                    }
                    *offer = new;
                }
                total = (total - available).max(0.0);
            }
        }
        change
    }

    /// Picks one bound per unit out of its tied ones. The two ends of an edge cannot both wait for
    /// each other, so a unit without a free choice moves to the front and the others start over.
    fn choose_bounds(&self, tied: &[Vec<Bound>]) -> Vec<Bound> {
        let mut order: Vec<usize> = (0..tied.len()).collect();
        let mut bounds: Vec<Bound> = tied.iter().map(|t| t[0]).collect();
        for _ in 0..tied.len() {
            let mut waiting = vec![false; self.edges.len()];
            let stuck = order.iter().position(|&u| {
                let edges = |bound: &Bound| match bound {
                    Bound::Side(s) => self.ports[u][*s].concat(),
                    _ => vec![],
                };
                let free = |b: &&Bound| edges(b).iter().all(|&e| !waiting[e]);
                let Some(&bound) = tied[u].iter().find(free) else {
                    return true;
                };
                bounds[u] = bound;
                edges(&bound).iter().for_each(|&e| waiting[e] = true);
                false
            });
            match stuck {
                Some(position) => order[..=position].rotate_right(1),
                None => break,
            }
        }
        bounds
    }

    fn regime(&self, offers: &Offers) -> Regime {
        let mut values = vec![];
        let mut tied = vec![];
        for u in 0..self.ports.len() {
            let allowed = self.allowed(u, offers);
            let value = allowed.iter().fold(f64::INFINITY, |min, a| min.min(a.1));
            let near = allowed.iter().filter(|a| a.1 * (1.0 - 1e-9) <= value);
            tied.push(near.map(|a| a.0).collect());
            values.push(value);
        }
        let bounds = self.choose_bounds(&tied);
        let marginal = |u: usize, s: usize| {
            let ports = self.ports[u][s].len();
            if bounds[u] == Bound::Side(s) {
                return ports;
            }
            let mut left = values[u] * self.float_rates[u][s];
            let available = self.available(u, s, offers);
            let enough = available.iter().position(|a| {
                left -= a;
                left <= 0.0
            });
            enough.unwrap_or(ports - 1)
        };
        Regime {
            marginal: (0..bounds.len())
                .map(|u| (0..self.ports[u].len()).map(|s| marginal(u, s)).collect())
                .collect(),
            bounds,
            from_source: offers.iter().map(|o| o[0] < o[1]).collect(),
        }
    }

    /// The largest steady state within a regime, or `None` if it has none.
    fn exact(&self, regime: &Regime, cancel: &AtomicBool) -> Result<Option<State>, SolveError> {
        #[derive(Clone, Copy)]
        enum End {
            /// Moves whatever the other end allows.
            Waiting,
            Level(Var),
            Idle,
        }
        let mut lp = Lp::default();
        let limits = self.limits.iter().cloned();
        let values: Vec<Var> = limits.map(|limit| lp.var(Some(limit))).collect();
        let mut ends = vec![[End::Waiting; 2]; self.edges.len()];
        for (u, sides) in self.ports.iter().enumerate() {
            for (s, side) in sides.iter().enumerate() {
                let marginal = regime.marginal[u][s];
                for (p, port) in side.iter().enumerate().skip(marginal) {
                    let end = if p == marginal {
                        End::Level(lp.var(None))
                    } else {
                        End::Idle
                    };
                    for &e in port {
                        ends[e][usize::from(!self.is_output[u][s])] = end;
                    }
                }
            }
        }

        let mut flows = vec![];
        let mut ordered = vec![];
        for (ends, &from_source) in ends.into_iter().zip(&regime.from_source) {
            flows.push(match ends {
                [End::Waiting, End::Waiting] => return Ok(None),
                [End::Idle, _] | [_, End::Idle] => None,
                [End::Level(level), End::Waiting] | [End::Waiting, End::Level(level)] => {
                    Some(level)
                }
                [End::Level(source), End::Level(target)] => {
                    let (low, high) = if from_source {
                        (source, target)
                    } else {
                        (target, source)
                    };
                    ordered.push((low, high));
                    Some(low)
                }
            });
        }
        for (u, &value) in values.iter().enumerate() {
            for (side, rate) in self.ports[u].iter().zip(&self.rates[u]) {
                lp.equation(Q::zero(), &balance(rate, side, value, |e| flows[e]));
            }
            if let Some(leader) = self.leaders[u] {
                if regime.bounds[u] == Bound::Leader {
                    let gap = [(values[leader], Q::one()), (value, -Q::one())];
                    lp.equation(Q::zero(), &Terms::from(gap));
                } else {
                    ordered.push((value, values[leader]));
                }
            }
        }
        for (low, high) in ordered {
            lp.define(&Terms::from([(high, Q::one()), (low, -Q::one())]));
        }

        let sum = |vars: &mut dyn Iterator<Item = Var>| vars.map(|v| (v, Q::one())).collect();
        let limited = || (0..values.len()).filter(|&u| regime.bounds[u] == Bound::Limit);
        let goal = lp.define(&sum(&mut limited().map(|u| values[u])));
        lp.maximize(goal, cancel)?;
        if limited().any(|u| lp.value(values[u]) != self.limits[u]) {
            return Ok(None);
        }
        let goal = lp.define(&sum(&mut values.iter().copied()));
        lp.maximize(goal, cancel)?;
        Ok(Some(State {
            flows: flows
                .into_iter()
                .map(|flow| flow.map_or_else(Amount::default, |v| lp.value(v)))
                .collect(),
            values: values.into_iter().map(|v| lp.value(v)).collect(),
            bounds: regime.bounds.clone(),
        }))
    }
}
