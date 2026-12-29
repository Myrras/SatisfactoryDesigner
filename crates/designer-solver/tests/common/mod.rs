#![allow(dead_code)] // Every test binary uses another part of this.

use std::sync::atomic::AtomicBool;

use designer_solver::*;

pub fn q(n: i64, d: i64) -> Q {
    Q::new(n.into(), d.into())
}

pub struct Graph(pub Problem);

impl Graph {
    pub fn new(mode: Mode) -> Self {
        Self(Problem {
            nodes: vec![],
            edges: vec![],
            mode,
        })
    }

    /// Amounts are in tenths per minute.
    pub fn machine(&mut self, inputs: &[i64], outputs: &[i64], limit: Option<Q>) -> usize {
        let amounts = |list: &[i64]| list.iter().map(|&n| q(n, 10)).collect();
        self.0.nodes.push(Node {
            kind: NodeKind::Machine,
            inputs: amounts(inputs),
            outputs: amounts(outputs),
            limit,
        });
        self.0.nodes.len() - 1
    }

    pub fn source(&mut self, amount: i64) -> usize {
        self.machine(&[], &[10], Some(q(amount, 1)))
    }

    pub fn sink(&mut self) -> usize {
        self.machine(&[10], &[], None)
    }

    pub fn node(&mut self, kind: NodeKind, limit: Option<Q>) -> usize {
        self.0.nodes.push(Node {
            kind,
            inputs: vec![],
            outputs: vec![],
            limit,
        });
        self.0.nodes.len() - 1
    }

    pub fn junction(&mut self) -> usize {
        self.node(NodeKind::Junction { priority: false }, None)
    }

    pub fn priority(&mut self) -> usize {
        self.node(NodeKind::Junction { priority: true }, None)
    }

    pub fn storage(&mut self, mode: StorageMode) -> usize {
        self.node(NodeKind::Storage(mode), None)
    }

    pub fn edge(&mut self, from: (usize, usize), to: (usize, usize)) -> usize {
        self.0.edges.push(Edge { from, to });
        self.0.edges.len() - 1
    }

    pub fn solve(&self) -> Solution {
        solve(&self.0, &AtomicBool::new(false)).unwrap()
    }
}

/// `depth` levels of doubling junctions that feed `2^depth` coal generators.
pub fn tree(depth: u32, coal: i64) -> (Graph, Vec<usize>) {
    let mut g = Graph::new(Mode::Full);
    let source = g.source(coal);
    let mut level = vec![g.junction()];
    g.edge((source, 0), (level[0], 0));
    for d in 1..=depth {
        let mut next = vec![];
        for from in level {
            for _ in 0..2 {
                let to = if d == depth {
                    g.machine(&[150, 450], &[], Some(q(1, 1)))
                } else {
                    g.junction()
                };
                g.edge((from, 0), (to, 0));
                next.push(to);
            }
        }
        level = next;
    }
    (g, level)
}

/// Junctions in a row that each feed one coal generator and the next junction.
pub fn chain(length: usize, coal: i64) -> (Graph, Vec<usize>) {
    let mut g = Graph::new(Mode::Full);
    let mut from = g.source(coal);
    let mut generators = vec![];
    for _ in 0..length {
        let junction = g.junction();
        g.edge((from, 0), (junction, 0));
        let generator = g.machine(&[150, 450], &[], Some(q(1, 1)));
        g.edge((junction, 0), (generator, 0));
        generators.push(generator);
        from = junction;
    }
    (g, generators)
}
