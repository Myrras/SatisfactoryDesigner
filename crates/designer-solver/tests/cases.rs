mod common;

use std::sync::atomic::AtomicBool;

use common::*;
use designer_solver::*;

fn whole(numbers: &[i64]) -> Vec<Option<Q>> {
    numbers.iter().map(|&n| Some(q(n, 1))).collect()
}

fn one() -> Option<Q> {
    Some(q(1, 1))
}

#[test]
fn mismatched_feedback_locks_up() {
    let mut g = Graph::new(Mode::Full);
    let machine = g.machine(&[300, 300], &[200, 400], one());
    g.edge((machine, 0), (machine, 0));
    g.edge((machine, 1), (machine, 1));
    assert_eq!(g.solve().values, whole(&[0]));
}

#[test]
fn undersupplied_loop_dies_out() {
    let mut g = Graph::new(Mode::Full);
    let first = g.machine(&[300], &[200], one());
    let second = g.machine(&[200], &[200], one());
    g.edge((first, 0), (second, 0));
    g.edge((second, 0), (first, 0));
    assert_eq!(g.solve().values, whole(&[0, 0]));
}

/// An unlimited source and a loopback merge into a machine. Returns [supply, loop, merged].
fn loopback(priority: bool, need: i64, returned: i64) -> (Graph, usize) {
    let mut g = Graph::new(Mode::Full);
    let source = g.machine(&[], &[10], None);
    let merge = g.node(NodeKind::Junction { priority }, None);
    let machine = g.machine(&[need * 10], &[returned * 10], one());
    g.edge((source, 0), (merge, 1));
    g.edge((machine, 0), (merge, 0));
    g.edge((merge, 0), (machine, 0));
    (g, machine)
}

#[test]
fn loopback_needs_a_priority_merge() {
    assert_eq!(loopback(false, 200, 120).0.solve().flows, whole(&[0, 0, 0]));
    let flows = loopback(true, 200, 120).0.solve().flows;
    assert_eq!(flows, whole(&[80, 120, 200]));
}

#[test]
fn loop_with_a_surplus_needs_an_overflow() {
    assert_eq!(loopback(false, 100, 120).0.solve().flows, whole(&[0, 0, 0]));
    let (mut g, machine) = loopback(true, 100, 120);
    assert_eq!(g.solve().flows, whole(&[0, 0, 0]));
    let split = g.priority();
    let sink = g.sink();
    g.0.edges[1].from = (split, 0);
    g.edge((machine, 0), (split, 0));
    g.edge((split, 1), (sink, 0));
    assert_eq!(g.solve().flows, whole(&[0, 100, 100, 120, 20]));
}

#[test]
fn priority_fills_and_takes_the_top_first() {
    let mut g = Graph::new(Mode::Full);
    let sources = [g.source(40), g.source(40)];
    let merge = g.priority();
    let split = g.priority();
    let machines = [(); 2].map(|_| g.machine(&[350], &[], one()));
    g.edge((sources[0], 0), (merge, 0));
    g.edge((sources[1], 0), (merge, 1));
    g.edge((merge, 0), (split, 0));
    g.edge((split, 0), (machines[0], 0));
    g.edge((split, 1), (machines[1], 0));
    assert_eq!(g.solve().flows, whole(&[40, 30, 70, 35, 35]));
    g.0.nodes[merge].limit = Some(q(50, 1));
    assert_eq!(g.solve().flows, whole(&[40, 10, 50, 35, 15]));
}

#[test]
fn storages() {
    use StorageMode::*;
    // [mode, flows when 100 is needed, flows when 40 is needed], with 60 coming in.
    for (mode, short, plenty) in [
        (PartiallyFull, [60, 100], [60, 40]),
        (Full, [60, 100], [40, 40]),
        (Empty, [60, 60], [60, 40]),
        (InputEqualsOutput, [60, 60], [40, 40]),
    ] {
        for (need, flows) in [(1000, short), (400, plenty)] {
            for calculation in [Mode::Full, Mode::Basic] {
                let mut g = Graph::new(calculation);
                let source = g.source(60);
                let storage = g.storage(mode);
                let machine = g.machine(&[need], &[], one());
                g.edge((source, 0), (storage, 0));
                g.edge((storage, 0), (machine, 0));
                let s = g.solve();
                assert_eq!(s.flows, whole(&flows), "{mode:?} {calculation:?}");
                let shown = flows[usize::from(mode != Empty)];
                assert_eq!(s.values[storage], Some(q(shown, 1)));
            }
        }
    }
}

#[test]
fn a_storage_with_one_side_open() {
    use StorageMode::*;
    // [mode, what goes in with no output, what goes out with no input], of 60.
    for (mode, sides) in [
        (PartiallyFull, [60, 60]),
        (Full, [0, 60]),
        (Empty, [60, 0]),
        (InputEqualsOutput, [0, 0]),
    ] {
        for (calculation, flows) in [(Mode::Full, sides), (Mode::Basic, [60, 60])] {
            let mut g = Graph::new(calculation);
            let source = g.source(60);
            let filled = g.storage(mode);
            let emptied = g.storage(mode);
            let machine = g.machine(&[600], &[], one());
            g.edge((source, 0), (filled, 0));
            g.edge((emptied, 0), (machine, 0));
            assert_eq!(g.solve().flows, whole(&flows), "{mode:?} {calculation:?}");
        }
    }
}

#[test]
fn unlimited_parts_stay_unknown() {
    let mut g = Graph::new(Mode::Full);
    let source = g.machine(&[], &[10], None);
    let machine = g.machine(&[150], &[], one());
    let sink = g.sink();
    g.edge((source, 0), (machine, 0));
    g.edge((source, 0), (sink, 0));
    let s = g.solve();
    assert_eq!(s.values, [None, one(), None]);
    assert_eq!(s.flows, [Some(q(15, 1)), None]);
}

#[test]
fn unlimited_parts_stay_unknown_at_any_ratio() {
    for mode in [Mode::Full, Mode::Basic] {
        let mut g = Graph::new(mode);
        let source = g.machine(&[], &[1], None);
        let machine = g.machine(&[1_000_000_000], &[], None);
        g.edge((source, 0), (machine, 0));
        let s = g.solve();
        assert_eq!(s.values, [None, None]);
        assert_eq!((s.flows, s.unsolved), (vec![None], vec![]));
    }
}

/// Both machines can run at full speed, but a loop that starts too full or too empty stops.
#[test]
fn loops_planned_in_exact_ratios_run() {
    let mut g = Graph::new(Mode::Full);
    let first = g.machine(&[40, 10], &[40], Some(q(8, 1)));
    let second = g.machine(&[60], &[50, 20], one());
    g.edge((first, 0), (second, 0));
    g.edge((first, 0), (first, 1));
    g.edge((second, 0), (first, 0));
    g.edge((second, 0), (second, 0));
    g.edge((second, 1), (first, 0));
    let s = g.solve();
    assert_eq!(s.values, whole(&[1, 1]));
    assert_eq!(s.flows, whole(&[3, 1, 2, 3, 2]));
}

/// The second machine returns exactly what it takes, so its loop fits any speed. All three run
/// steadily at 1, but it can go on until the first one gets as much as it can pass on.
#[test]
fn balanced_loop_keeps_speeding_up() {
    let mut g = Graph::new(Mode::Full);
    let first = g.machine(&[70], &[10, 30], Some(q(4, 1)));
    let second = g.machine(&[60], &[30, 60], None);
    let third = g.machine(&[80], &[80], one());
    g.edge((first, 0), (third, 0));
    g.edge((first, 1), (third, 0));
    g.edge((second, 0), (first, 0));
    g.edge((second, 1), (second, 0));
    g.edge((second, 1), (second, 0));
    g.edge((third, 0), (third, 0));
    g.edge((third, 0), (first, 0));
    let values = [q(8, 7), q(8, 7), q(1, 1)];
    assert_eq!(g.solve().values, values.map(Some));
}

/// If the loop locks up, the sink gets all 60 and the values add up to more.
#[test]
fn running_loop_beats_a_larger_flow() {
    let mut g = Graph::new(Mode::Full);
    let source = g.source(60);
    let sink = g.sink();
    let water = g.machine(&[], &[10], None);
    let merge = g.priority();
    let machine = g.machine(&[100, 10], &[5], None);
    g.edge((source, 0), (sink, 0));
    g.edge((source, 0), (machine, 0));
    g.edge((machine, 0), (merge, 0));
    g.edge((water, 0), (merge, 1));
    g.edge((merge, 0), (machine, 1));
    let flows = [q(30, 1), q(30, 1), q(3, 2), q(3, 2), q(3, 1)];
    assert_eq!(g.solve().flows, flows.map(Some));
}

#[test]
fn basic_maximises_instead_of_splitting_evenly() {
    let mut g = Graph::new(Mode::Basic);
    let source = g.source(60);
    let small = g.machine(&[100], &[], Some(q(4, 1)));
    let large = g.machine(&[300], &[], Some(q(2, 1)));
    g.edge((source, 0), (small, 0));
    g.edge((source, 0), (large, 0));
    assert_eq!(g.solve().flows, whole(&[40, 20]));
    g.0.mode = Mode::Full;
    assert_eq!(g.solve().flows, whole(&[30, 30]));
}

#[test]
fn basic_does_not_circulate() {
    let mut g = Graph::new(Mode::Basic);
    let source = g.source(60);
    let (first, second) = (g.junction(), g.junction());
    let sink = g.sink();
    g.edge((source, 0), (first, 0));
    g.edge((first, 0), (second, 0));
    g.edge((second, 0), (first, 0));
    g.edge((second, 0), (sink, 0));
    assert_eq!(g.solve().flows, whole(&[60, 60, 0, 60]));
}

/// A source that splits over two sinks, with a value entered on some of them.
fn entered(values: [Option<i64>; 3]) -> Solution {
    let mut g = Graph::new(Mode::Manual);
    let source = g.machine(&[], &[10], None);
    let sinks = [g.sink(), g.sink()];
    for sink in sinks {
        g.edge((source, 0), (sink, 0));
    }
    for (node, value) in g.0.nodes.iter_mut().zip(values) {
        node.limit = value.map(|v| q(v, 1));
    }
    g.solve()
}

#[test]
fn manual() {
    let s = entered([Some(60), None, None]);
    assert_eq!(s.values, [Some(q(60, 1)), None, None]);
    assert_eq!(s.flows, [None, None]);
    assert_eq!(
        entered([Some(60), Some(20), None]).values,
        whole(&[60, 20, 40])
    );
    assert_eq!(
        entered([Some(60), Some(100), None]).values,
        whole(&[60, 100, -40])
    );
    // The last entry conflicts with the first two and is ignored.
    assert_eq!(
        entered([Some(60), Some(20), Some(30)]).values,
        whole(&[60, 20, 40])
    );
}

#[test]
fn none_calculates_nothing() {
    let mut g = Graph::new(Mode::None);
    let source = g.source(60);
    let sink = g.sink();
    g.edge((source, 0), (sink, 0));
    let s = g.solve();
    assert_eq!((s.values, s.flows), (vec![None, None], vec![None]));
}

#[test]
fn errors() {
    let (mut g, _) = chain(8, 60);
    for mode in [Mode::Manual, Mode::Basic, Mode::Full] {
        g.0.mode = mode;
        let result = solve(&g.0, &AtomicBool::new(true));
        assert_eq!(result, Err(SolveError::Cancelled));
    }
    let go = AtomicBool::new(false);
    g.0.edges[3].to.1 = 2;
    assert_eq!(solve(&g.0, &go), Err(SolveError::InvalidEdge(3)));
    g.0.edges[3].to.1 = 0;
    g.0.nodes[0].outputs[0] = q(-1, 1);
    assert_eq!(solve(&g.0, &go), Err(SolveError::NegativeAmount(0)));
}
