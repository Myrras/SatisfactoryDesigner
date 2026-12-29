//! `cargo test --release --test speed -- --ignored --nocapture` prints the times.

mod common;

use std::time::{Duration, Instant};

use common::*;
use designer_solver::*;

/// 200 nodes in layers: machines with one to two inputs and outputs, junctions and priorities.
fn mixed() -> Graph {
    let mut g = Graph::new(Mode::Full);
    let mut open: Vec<(usize, usize)> = (0..20).map(|i| (g.source(60 + 15 * i), 0)).collect();
    for i in 0..180 {
        let from = open.remove(0);
        let second = open[i * 7 % open.len()];
        let node = match i % 6 {
            0 | 1 => g.junction(),
            2 => g.machine(&[300], &[200], Some(q(5, 1))),
            3 => g.machine(&[300, 600], &[50], None),
            4 => g.machine(&[300], &[200, 100], None),
            _ => g.priority(),
        };
        g.edge(from, (node, 0));
        if i % 6 == 3 || i % 6 == 5 {
            g.edge(second, (node, 1));
        }
        open.push((node, 0));
        if i % 6 > 3 {
            open.push((node, 1));
        }
    }
    g
}

#[test]
#[ignore = "only meaningful in release mode"]
fn speed() {
    for mode in [Mode::Full, Mode::Basic, Mode::Manual] {
        let graphs = [
            ("chain of 30", chain(30, 200).0),
            ("tree of 128", tree(7, 1000).0),
            ("mixed 200", mixed()),
        ];
        for (name, mut g) in graphs {
            g.0.mode = mode;
            let start = Instant::now();
            let solution = g.solve();
            let time = start.elapsed();
            let known = solution.values.iter().flatten().count();
            println!(
                "{mode:?} {name}: {time:?}, {known}/{} known",
                g.0.nodes.len()
            );
            assert!(time < Duration::from_secs(1));
        }
    }
}
