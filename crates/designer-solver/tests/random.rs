//! Checks the rules on random graphs, straight from the solution and without the solver's code.

mod common;

use common::*;
use designer_solver::*;
use num_traits::{Signed, Zero};

struct Random(u64);

impl Random {
    fn below(&mut self, n: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) as usize % n
    }
}

fn random_graph(random: &mut Random, loops: bool) -> Graph {
    let mut g = Graph::new(Mode::Full);
    let mut ports = [vec![], vec![]];
    for n in 0..5 + random.below(26) {
        let mut amounts = |count: usize| -> Vec<i64> {
            let amount = |_| [100, 125, 150, 200, 300, 450, 600][random.below(7)];
            (0..count).map(amount).collect()
        };
        let kind = amounts(1)[0] as usize + n;
        let (inputs, outputs) = [(0, 1), (1, 1), (2, 1), (1, 2), (2, 2), (1, 0)][kind % 6];
        let machine = [amounts(inputs), amounts(outputs)];
        let counts = match random.below(10) {
            0..=4 => {
                g.machine(&machine[0], &machine[1], None);
                [inputs, outputs]
            }
            5 | 6 => {
                g.junction();
                [1, 1]
            }
            7 | 8 => {
                g.priority();
                [2, 2]
            }
            _ => {
                use StorageMode::*;
                g.storage([PartiallyFull, Full, Empty, InputEqualsOutput][random.below(4)]);
                [1, 1]
            }
        };
        for (ports, count) in ports.iter_mut().zip(counts) {
            ports.extend((0..count).map(|p| (n, p)));
        }
    }
    let [inputs, outputs] = ports;
    for from in outputs {
        for _ in 0..random.below(4) {
            let to = inputs[random.below(inputs.len())];
            if loops || from.0 < to.0 {
                g.edge(from, to);
            }
        }
    }
    // Everything without supply gets a limit, so that without loops nothing is unbounded.
    for n in 0..g.0.nodes.len() {
        let supplied = g.0.edges.iter().any(|e| e.to.0 == n);
        let storage = matches!(g.0.nodes[n].kind, NodeKind::Storage(_));
        if !supplied || storage || random.below(3) == 0 {
            g.0.nodes[n].limit = Some(q(1 + random.below(40) as i64, 4));
        }
    }
    g
}

/// Returns whether everything was calculated. Panics if that breaks a rule.
fn check(problem: &Problem, s: &Solution) -> bool {
    let known = |list: &[Option<Q>]| list.iter().cloned().collect::<Option<Vec<Q>>>();
    let (Some(values), Some(flows)) = (known(&s.values), known(&s.flows)) else {
        return false;
    };
    assert!(values.iter().chain(&flows).all(|x| !x.is_negative()));
    // Ports of plain junctions and storages all count as port 0.
    let end = |e: usize, output: bool| {
        let edge = &problem.edges[e];
        let (node, port) = if output { edge.from } else { edge.to };
        match problem.nodes[node].kind {
            NodeKind::Machine | NodeKind::Junction { priority: true } => (node, port, output),
            _ => (node, 0, output),
        }
    };
    let at = |port| (0..flows.len()).filter(move |&e| end(e, port_is_output(port)) == port);
    let highest = |port| at(port).map(|e| &flows[e]).max().unwrap();
    for (e, flow) in flows.iter().enumerate() {
        let is_highest = |output| flow == highest(end(e, output));
        assert!(is_highest(true) || is_highest(false), "edge {e} is uneven");
    }
    for (n, node) in problem.nodes.iter().enumerate() {
        assert!(node.limit.as_ref().is_none_or(|limit| values[n] <= *limit));
        let total = |port| at(port).map(|e| &flows[e]).sum::<Q>();
        let connected = |port| at(port).next().is_some();
        // Nothing more can go through: every edge is at the level of its other end.
        let used_up =
            |port: Port| at(port).all(|e| flows[e] == *highest(end(e, !port_is_output(port))));
        let ports = |output: bool| {
            (0..2)
                .map(move |p| (n, p, output))
                .filter(|&p| connected(p))
        };
        let mut stopped = node.limit.as_ref() == Some(&values[n]);
        for output in [false, true] {
            let sum: Q = ports(output).map(total).sum();
            match node.kind {
                NodeKind::Machine => {
                    let rates = if output { &node.outputs } else { &node.inputs };
                    for port in ports(output) {
                        assert_eq!(total(port), &rates[port.1] * &values[n]);
                        stopped |= used_up(port);
                    }
                }
                NodeKind::Junction { .. } => {
                    if ports(output).next().is_some() {
                        assert_eq!(sum, values[n]);
                        stopped |= ports(output).all(used_up);
                    }
                    if connected((n, 0, output)) && !total((n, 1, output)).is_zero() {
                        assert!(used_up((n, 0, output)), "bottom of {n} used too early");
                    }
                }
                NodeKind::Storage(_) => stopped = true,
            }
        }
        assert!(stopped, "node {n} could run faster");
        if let NodeKind::Storage(mode) = node.kind {
            let [input, output] = [(n, 0, false), (n, 0, true)];
            if connected(input) && connected(output) {
                let (input, output) = (total(input), total(output));
                match mode {
                    StorageMode::PartiallyFull => {}
                    StorageMode::Full => assert!(input <= output),
                    StorageMode::Empty => assert!(output <= input),
                    StorageMode::InputEqualsOutput => assert_eq!(input, output),
                }
            }
        }
    }
    true
}

/// (node, port, is output)
type Port = (usize, usize, bool);

fn port_is_output(port: Port) -> bool {
    port.2
}

#[test]
fn random_graphs_follow_the_rules() {
    let mut random = Random(20_261_228);
    for _ in 0..300 {
        let g = random_graph(&mut random, false);
        assert!(check(&g.0, &g.solve()), "not solved: {:?}", g.0);
    }
    let solved = (0..30).filter(|_| {
        let g = random_graph(&mut random, true);
        check(&g.0, &g.solve())
    });
    // Loops without any limit rightly stay unknown.
    let solved = solved.count();
    println!("{solved} of 30 graphs with loops fully solved");
    assert!(solved > 15);
}
