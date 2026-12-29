//! Common factories, with numbers that can be checked by hand.

mod common;

use common::*;
use designer_solver::*;

fn all(numbers: &[Q]) -> Vec<Option<Q>> {
    numbers.iter().cloned().map(Some).collect()
}

#[test]
fn rotor() {
    let mut g = Graph::new(Mode::Full);
    let smelter = g.machine(&[300], &[300], Some(q(2, 1)));
    let rod = g.machine(&[150], &[150], None);
    let screw = g.machine(&[125], &[500], None);
    let plate = g.machine(&[300], &[200], None);
    let rotor = g.machine(&[200, 1000], &[40], None);
    for to in [rod, screw, plate] {
        g.edge((smelter, 0), (to, 0));
    }
    g.edge((rod, 0), (rotor, 0));
    g.edge((screw, 0), (rotor, 1));
    let s = g.solve();
    let flows = [q(120, 7), q(150, 7), q(150, 7), q(120, 7), q(600, 7)];
    assert_eq!(s.flows, all(&flows));
    let values = [q(2, 1), q(8, 7), q(12, 7), q(5, 7), q(6, 7)];
    assert_eq!(s.values, all(&values));
}

#[test]
fn modular_frame() {
    let mut g = Graph::new(Mode::Full);
    let ore = g.source(60);
    let smelter = g.machine(&[300], &[300], None);
    let plate = g.machine(&[300], &[200], None);
    let rod = g.machine(&[150], &[150], None);
    let screw = g.machine(&[100], &[400], None);
    let reinforced = g.machine(&[300, 600], &[50], None);
    let frame = g.machine(&[30, 120], &[20], None);
    g.edge((ore, 0), (smelter, 0));
    g.edge((smelter, 0), (plate, 0));
    g.edge((smelter, 0), (rod, 0));
    g.edge((rod, 0), (screw, 0));
    g.edge((rod, 0), (frame, 1));
    g.edge((plate, 0), (reinforced, 0));
    g.edge((screw, 0), (reinforced, 1));
    g.edge((reinforced, 0), (frame, 0));
    let s = g.solve();
    let flows = [
        q(60, 1),
        q(135, 4),
        q(105, 4),
        q(45, 4),
        q(15, 1),
        q(45, 2),
        q(45, 1),
        q(15, 4),
    ];
    assert_eq!(s.flows, all(&flows));
    let values = [
        q(60, 1),
        q(2, 1),
        q(9, 8),
        q(7, 4),
        q(9, 8),
        q(3, 4),
        q(5, 4),
    ];
    assert_eq!(s.values, all(&values));
}

#[test]
fn balanced_coal_tree() {
    let (g, generators) = tree(3, 60);
    let s = g.solve();
    for generator in generators {
        assert_eq!(s.values[generator], Some(q(1, 2)));
    }
    let flows: Vec<Q> = [(1, 60), (2, 30), (4, 15)]
        .iter()
        .flat_map(|&(n, flow)| vec![q(flow, 1); n])
        .chain(vec![q(15, 2); 8])
        .collect();
    assert_eq!(s.flows, all(&flows));
}

#[test]
fn coal_manifold() {
    let (g, generators) = chain(8, 60);
    let s = g.solve();
    let coal = [
        q(15, 1),
        q(15, 1),
        q(15, 1),
        q(15, 2),
        q(15, 4),
        q(15, 8),
        q(15, 16),
        q(15, 16),
    ];
    for (generator, coal) in generators.into_iter().zip(coal) {
        assert_eq!(s.values[generator], Some(coal / q(15, 1)));
    }
}

#[test]
fn oil() {
    let mut g = Graph::new(Mode::Full);
    // a. Plastic, Residual Fuel and Recycled Rubber.
    let crude = g.source(600);
    let plastic = g.machine(&[300], &[200, 100], None);
    let residual_fuel = g.machine(&[600], &[400], None);
    let rubber = g.machine(&[300, 300], &[600], None);
    let sink = g.sink();
    g.edge((crude, 0), (plastic, 0));
    g.edge((plastic, 1), (residual_fuel, 0));
    let a = [
        g.edge((plastic, 0), (sink, 0)),
        g.edge((plastic, 0), (rubber, 0)),
        g.edge((residual_fuel, 0), (rubber, 1)),
    ];
    let a_values = [plastic, residual_fuel, rubber];

    // b. Fuel, Recycled Plastic and Recycled Rubber that feed each other.
    let crude = g.source(600);
    let fuel = g.machine(&[600], &[400, 300], None);
    let water = g.source(300);
    // Polyester Fabric: the only polymer resin recipe with 30 + 30 → 30.
    let fabric = g.machine(&[300, 300], &[300], None);
    let recycled = recycling(&mut g, (fuel, 0));
    g.edge((crude, 0), (fuel, 0));
    g.edge((fuel, 1), (fabric, 0));
    g.edge((water, 0), (fabric, 1));

    // c. Heavy Oil Residue and Diluted Fuel.
    let crude = g.source(600);
    let heavy = g.machine(&[300], &[400, 200], None);
    let diluted = g.machine(&[500, 1000], &[1000], None);
    let extractor = g.machine(&[], &[1200], None);
    let more_fabric = g.machine(&[300, 300], &[300], None);
    let more_recycled = recycling(&mut g, (diluted, 0));
    g.edge((crude, 0), (heavy, 0));
    g.edge((heavy, 0), (diluted, 0));
    g.edge((extractor, 0), (diluted, 1));
    g.edge((heavy, 1), (more_fabric, 0));
    g.edge((extractor, 0), (more_fabric, 1));

    let s = g.solve();
    let flows = |edges: &[usize]| -> Vec<_> { edges.iter().map(|&e| s.flows[e].clone()).collect() };
    let values =
        |nodes: &[usize]| -> Vec<_> { nodes.iter().map(|&n| s.values[n].clone()).collect() };
    assert_eq!(flows(&a), all(&[q(800, 3), q(400, 3), q(400, 3)]));
    assert_eq!(values(&a_values), all(&[q(20, 1), q(10, 3), q(40, 9)]));
    assert_eq!(values(&[fuel, fabric]), all(&[q(10, 1), q(10, 1)]));
    assert_eq!(values(&recycled.0), all(&vec![q(20, 3); 2]));
    assert_eq!(flows(&recycled.1), all(&vec![q(200, 1); 6]));
    assert_eq!(values(&[heavy, diluted]), all(&[q(20, 1), q(16, 1)]));
    assert_eq!(values(&more_recycled.0), all(&vec![q(80, 3); 2]));
    assert_eq!(flows(&more_recycled.1), all(&vec![q(800, 1); 6]));
    assert_eq!(
        values(&[more_fabric, extractor]),
        all(&[q(40, 3), q(50, 3)])
    );
}

/// Recycled Plastic and Recycled Rubber on one fuel supply, each with a sink.
fn recycling(g: &mut Graph, fuel: (usize, usize)) -> (Vec<usize>, Vec<usize>) {
    let machines = [(); 2].map(|_| g.machine(&[300, 300], &[600], None));
    let mut edges = vec![];
    for (from, to) in [(0, 1), (1, 0)] {
        let sink = g.sink();
        edges.push(g.edge(fuel, (machines[from], 1)));
        edges.push(g.edge((machines[from], 0), (machines[to], 0)));
        edges.push(g.edge((machines[from], 0), (sink, 0)));
    }
    (machines.to_vec(), edges)
}

#[test]
fn seven_way_balancer() {
    let mut g = Graph::new(Mode::Full);
    let source = g.source(7);
    let first = g.junction();
    g.edge((source, 0), (first, 0));
    let mut ends = vec![];
    for _ in 0..3 {
        let second = g.junction();
        g.edge((first, 0), (second, 0));
        for _ in 0..3 {
            let to = if ends.len() < 2 { first } else { g.sink() };
            ends.push(g.edge((second, 0), (to, 0)));
        }
    }
    let s = g.solve();
    assert_eq!(s.values[first], Some(q(9, 1)));
    for end in ends {
        assert_eq!(s.flows[end], Some(q(1, 1)));
    }
}
