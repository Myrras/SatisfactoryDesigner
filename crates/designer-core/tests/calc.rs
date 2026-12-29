//! From a plan to its numbers. The first two factories are also in
//! `designer-solver/tests/golden.rs`.

use std::collections::BTreeMap;
use std::sync::atomic::AtomicBool;
use std::time::Instant;

mod common;

use common::{node, plan};
use designer_core::calc::{calculate, CalcError, CalcResult, Issue, IssuePort};
use designer_core::plan::{Multipliers, Plan};
use designer_core::settings::Solver;
use designer_core::GameData;
use serde_json::{json, Value};

fn data() -> GameData {
    GameData::from_json(include_str!("fixtures/calc.json")).unwrap()
}

fn solve_in(solver: Solver, plan: &Plan) -> CalcResult {
    let result = calculate(plan, &data(), solver, &AtomicBool::new(false)).unwrap();
    // Whatever shows a "?" has a reason.
    for (id, _) in result.values.iter().filter(|value| value.1.is_none()) {
        assert!(result.issues.iter().any(|i| i.nodes.contains(id)), "{id}");
    }
    for (id, _) in result.flows.iter().filter(|flow| flow.1.is_none()) {
        let mut issues = result.issues.iter();
        assert!(issues.any(|i| i.connections.contains(id)), "{id}");
    }
    result
}

fn solve(plan: &Plan) -> CalcResult {
    solve_in(Solver::Full, plan)
}

/// `"id=2 other=?"`, for those that are asked for.
fn show(all: &BTreeMap<String, Option<designer_core::Amount>>, ids: &[&str]) -> String {
    let show = |id: &&str| match all.get(*id) {
        Some(Some(amount)) => format!("{id}={amount}"),
        Some(None) => format!("{id}=?"),
        None => format!("{id} is missing"),
    };
    ids.iter().map(show).collect::<Vec<_>>().join(", ")
}

/// `"Kind nodes | connections"`, with the port if there is one.
fn reasons(result: &CalcResult) -> Vec<String> {
    let reason = |issue: &Issue| {
        let mut text = format!("{:?} {}", issue.kind, issue.nodes.join(" "));
        if let Some(IssuePort { output, port }) = issue.port {
            text += &format!(" {}:{port}", if output { "out" } else { "in" });
        }
        if !issue.connections.is_empty() {
            text += &format!(" | {}", issue.connections.join(", "));
        }
        text
    };
    result.issues.iter().map(reason).collect()
}

/// The value of a lone machine and the totals of its first input and output.
fn alone(kind: &str, rest: Value) -> [String; 3] {
    let result = solve(&plan(vec![node("a", json!(kind), rest)], &[]));
    let text = |amount: Option<&Option<designer_core::Amount>>| match amount {
        Some(Some(amount)) => amount.to_string(),
        Some(None) => "?".into(),
        None => "-".into(),
    };
    [
        text(result.values.get("a")),
        text(result.ports.get("a:in:0")),
        text(result.ports.get("a:out:0")),
    ]
}

#[test]
fn rotors() {
    let links = [
        "ingot:0 rod:0",
        "ingot:0 screw:0",
        "ingot:0 plate:0",
        "rod:0 rotor:0",
        "screw:0 rotor:1",
    ];
    let result = solve(&plan(
        vec![
            node("ingot", json!("Ingot"), json!({"limit": "2"})),
            node("rod", json!("Rod"), json!({})),
            node("screw", json!("Cast Screw"), json!({})),
            node("plate", json!("Plate"), json!({})),
            node("rotor", json!("Rotor"), json!({})),
        ],
        &links,
    ));
    assert_eq!(
        show(&result.values, &["ingot", "rod", "screw", "plate", "rotor"]),
        "ingot=2, rod=8/7, screw=12/7, plate=5/7, rotor=6/7"
    );
    let flows = links.map(|link| result.flows[link].as_ref().unwrap().to_string());
    assert_eq!(flows, ["120/7", "150/7", "150/7", "120/7", "600/7"]);
    assert_eq!(
        show(
            &result.ports,
            &[
                "ingot:in:0",
                "ingot:out:0",
                "plate:out:0",
                "rotor:in:1",
                "rotor:out:0"
            ]
        ),
        "ingot:in:0=60, ingot:out:0=60, plate:out:0=100/7, rotor:in:1=600/7, rotor:out:0=24/7"
    );
    assert!(result.issues.is_empty(), "{:?}", result.issues);
}

const FRAME: [&str; 7] = [
    "ore",
    "ingot",
    "plate",
    "rod",
    "screw",
    "reinforced",
    "frame",
];

fn frame_nodes(inside: Value) -> Vec<Value> {
    vec![
        node("ore", json!("Ore"), json!({"limit": "60"})),
        node("ingot", json!("Ingot"), json!({})),
        node("plate", json!("Plate"), inside.clone()),
        node("rod", json!("Rod"), json!({})),
        node("screw", json!("Screw"), inside.clone()),
        node("reinforced", json!("Reinforced"), inside),
        node("frame", json!("Frame"), json!({})),
    ]
}

#[test]
fn modular_frames_flat_and_in_nested_outposts() {
    let flat = solve(&plan(
        frame_nodes(json!({})),
        &[
            "ore:0 ingot:0",
            "ingot:0 plate:0",
            "ingot:0 rod:0",
            "rod:0 screw:0",
            "rod:0 frame:1",
            "plate:0 reinforced:0",
            "screw:0 reinforced:1",
            "reinforced:0 frame:0",
        ],
    ));
    assert_eq!(
        show(&flat.values, &FRAME),
        "ore=60, ingot=2, plate=9/8, rod=7/4, screw=9/8, reinforced=3/4, frame=5/4"
    );
    let flows: Vec<_> = flat
        .flows
        .values()
        .flatten()
        .map(|f| f.to_string())
        .collect();
    // By name: ingot-plate, ingot-rod, ore, plate, reinforced, rod-frame, rod-screw, screw.
    assert_eq!(
        flows,
        ["135/4", "105/4", "60", "45/2", "15/4", "15", "45/4", "45"]
    );

    let mut nodes = frame_nodes(json!({"parent": "inner"}));
    nodes.push(node("outer", json!([2, 1]), json!({})));
    nodes.push(node("inner", json!([2, 1]), json!({"parent": "outer"})));
    let nested = solve(&plan(
        nodes,
        &[
            "ore:0 ingot:0",
            "ingot:0 outer:0",
            "@outer:0 inner:0",
            "@inner:0 plate:0",
            "ingot:0 rod:0",
            "rod:0 outer:1",
            "@outer:1 inner:1",
            "@inner:1 screw:0",
            "rod:0 frame:1",
            "plate:0 reinforced:0",
            "screw:0 reinforced:1",
            "reinforced:0 @inner:0",
            "inner:0 @outer:0",
            "outer:0 frame:0",
        ],
    ));
    // Neither outpost has a value.
    assert_eq!(nested.values, flat.values);
    for port in ["frame:out:0", "ingot:out:0", "reinforced:in:1"] {
        assert_eq!(nested.ports[port], flat.ports[port]);
    }
    assert_eq!(
        show(
            &nested.ports,
            &["outer:in:0", "inner:in:1", "inner:out:0", "outer:out:0"]
        ),
        "outer:in:0=135/4, inner:in:1=45/4, inner:out:0=15/4, outer:out:0=15/4"
    );
    assert_eq!(
        show(&nested.flows, &["outer:0 frame:0"]),
        "outer:0 frame:0=15/4"
    );
}

#[test]
fn an_outpost_port_used_on_one_face_is_open_on_the_other() {
    let nodes = || {
        vec![
            node("ingot", json!("Ingot"), json!({"limit": "2"})),
            node("o", json!([1, 1]), json!({})),
            node("rod", json!("Rod"), json!({"parent": "o", "limit": "3"})),
        ]
    };
    let outside = solve(&plan(nodes(), &["ingot:0 o:0"]));
    assert_eq!(
        show(&outside.ports, &["ingot:out:0", "o:in:0", "o:out:0"]),
        "ingot:out:0=60, o:in:0=60, o:out:0=?"
    );
    let inside = solve(&plan(nodes(), &["@o:0 rod:0", "rod:0 @o:0"]));
    assert_eq!(
        show(&inside.ports, &["o:in:0", "o:out:0"]),
        "o:in:0=45, o:out:0=45"
    );
}

#[test]
fn counts_machines_or_parts_per_minute() {
    // Per minute an ingot machine makes 30 and a rotor machine 4 out of 20 and 100.
    assert_eq!(alone("Ingot", json!({"limit": "2"})), ["2", "60", "60"]);
    let ppm = json!({"limit": "2", "ppm": true});
    assert_eq!(alone("Ingot", ppm.clone()), ["2", "2", "2"]);
    assert_eq!(alone("Rotor", ppm), ["2", "10", "2"]);
    // Without outputs it is the first input.
    assert_eq!(alone("Burn", json!({"limit": "2"})), ["2", "30", "-"]);
    let burn = json!({"limit": "2", "ppm": true});
    assert_eq!(alone("Burn", burn), ["2", "2", "-"]);
    // A miner counts parts unless told otherwise.
    assert_eq!(alone("Ore", json!({"limit": "90"})), ["90", "-", "90"]);
    let count = json!({"limit": "3/2", "ppm": false});
    assert_eq!(alone("Ore", count), ["3/2", "-", "90"]);
    // Without parts there is nothing to count but machines.
    assert_eq!(alone("Steam", json!({"limit": "2"})), ["2", "-", "-"]);
    assert_eq!(
        alone("Steam", json!({"limit": "2", "ppm": true})),
        ["2", "-", "-"]
    );
}

#[test]
fn applies_the_variant_and_capacity() {
    let ore = |rest: Value| {
        let mut node = json!({"limit": "1", "ppm": false});
        let fields = node.as_object_mut().unwrap();
        fields.extend(rest.as_object().cloned().unwrap());
        alone("Ore", node)[2].clone()
    };
    assert_eq!(ore(json!({})), "60");
    assert_eq!(ore(json!({"capacity": "Pure"})), "120");
    assert_eq!(ore(json!({"machine": "Miner Mk.3"})), "240");
    let best = json!({"machine": "Miner Mk.3", "capacity": "Impure"});
    assert_eq!(ore(best), "120");
    // One without variants.
    let oil = json!({"limit": "1", "ppm": false, "capacity": "Pure"});
    assert_eq!(alone("Oil", oil), ["1", "-", "240"]);

    let pure = json!({"limit": "480", "machine": "Miner Mk.3", "capacity": "Pure"});
    assert_eq!(alone("Ore", pure), ["480", "-", "480"]);
    let sink = json!({"limit": "2", "ppm": false, "capacity": "Mk.5 Belt"});
    assert_eq!(alone("sink", sink), ["2", "1560", "-"]);
    assert_eq!(
        alone("sink", json!({"limit": "2", "ppm": false})),
        ["2", "120", "-"]
    );
    assert_eq!(alone("sink", json!({"limit": "90"})), ["90", "90", "-"]);
    assert_eq!(
        alone("depot", json!({"limit": "2", "ppm": false})),
        ["2", "30", "-"]
    );
}

#[test]
fn applies_the_clock_and_shards() {
    let rotor = |rest: &str| {
        let mut node: Value = serde_json::from_str(rest).unwrap();
        node["limit"] = "1".into();
        alone("Rotor", node)
    };
    assert_eq!(rotor(r#"{"clock": "250"}"#), ["1", "50", "10"]);
    assert_eq!(rotor(r#"{"clock": "33 1/3"}"#), ["1", "20/3", "4/3"]);
    // Shards leave the inputs alone.
    assert_eq!(rotor(r#"{"shards": 1}"#), ["1", "20", "6"]);
    assert_eq!(rotor(r#"{"shards": 2, "clock": "50"}"#), ["1", "10", "4"]);
    assert_eq!(rotor(r#"{"shards": 0}"#), ["1", "20", "4"]);
    // In parts per minute they only change how many machines that takes.
    let ppm = r#"{"shards": 2, "clock": "50", "ppm": true}"#;
    assert_eq!(rotor(ppm), ["1", "5/2", "1"]);
    // Not a clock speed, so as if left out.
    assert_eq!(rotor(r#"{"clock": "fast"}"#), ["1", "20", "4"]);
    assert_eq!(rotor(r#"{"clock": "0"}"#), ["1", "0", "0"]);
    assert_eq!(rotor(r#"{"clock": "0", "ppm": true}"#), ["0", "0", "0"]);
    // More than fit.
    assert_eq!(rotor(r#"{"shards": 3}"#), ["?", "-", "-"]);
    let miner = json!({"limit": "1", "shards": 1});
    assert_eq!(alone("Ore", miner), ["?", "-", "-"]);
}

#[test]
fn an_empty_or_invalid_limit_is_none() {
    for limit in ["", " ", "1/0", "-2", "2,5", "x"] {
        assert_eq!(alone("Ingot", json!({ "limit": limit })), ["?", "?", "?"]);
    }
    assert_eq!(alone("Ingot", json!({"limit": "1 1/5"}))[0], "6/5");
    assert_eq!(alone("Ingot", json!({"limit": " 4.32/3.6"}))[0], "6/5");
    assert_eq!(alone("Ingot", json!({"limit": "0"})), ["0", "0", "0"]);
}

/// The value and clock speed of `"a"`, then its first input and output.
fn rounded(kind: &str, rest: Value) -> [String; 4] {
    let result = solve(&plan(vec![node("a", json!(kind), rest.clone())], &[]));
    let clock = result.clocks.get("a");
    let [value, input, output] = alone(kind, rest);
    let clock = clock.map_or("-".into(), ToString::to_string);
    [value, clock, input, output]
}

#[test]
fn auto_round_runs_whole_machines_at_a_lower_clock_speed() {
    let rod = |limit: &str| rounded("Rod", json!({"limit": limit, "autoRound": true}));
    assert_eq!(rod("2"), ["2", "100", "30", "30"]);
    // The flows stay, and it is never more than one machine too many.
    assert_eq!(rod("5/2"), ["3", "250/3", "75/2", "75/2"]);
    assert_eq!(rod("2 1/1000000")[0], "3");
    assert_eq!(rod("1/1000000"), ["1", "1/10000", "3/200000", "3/200000"]);
    assert_eq!(rod("0"), ["0", "0", "0", "0"]);
    assert_eq!(rod(""), ["?", "-", "?", "?"]);
    // The limit counts at 100%, whatever clock speed is also set.
    let fast = json!({"limit": "5/2", "autoRound": true, "clock": "250"});
    assert_eq!(rounded("Rod", fast), ["3", "250/3", "75/2", "75/2"]);
    // In parts per minute the value stays: 20 take one machine and a third.
    let ppm = json!({"limit": "20", "autoRound": true, "ppm": true});
    assert_eq!(rounded("Rod", ppm), ["20", "200/3", "20", "20"]);
    // Somersloops add to the output, not to the machines that are counted.
    let shards = json!({"limit": "3/2", "autoRound": true, "shards": 2, "clock": "50"});
    assert_eq!(rounded("Rotor", shards), ["2", "75", "30", "12"]);
    let off = json!({"limit": "5/2", "autoRound": false});
    assert_eq!(rounded("Rod", off), ["5/2", "-", "75/2", "75/2"]);
    // Only recipes and blueprints.
    let sink = json!({"limit": "90", "autoRound": true});
    assert_eq!(rounded("sink", sink)[1], "-");
}

#[test]
fn auto_round_in_every_solver() {
    let nodes = vec![
        node("ingot", json!("Ingot"), json!({"limit": "3/4"})),
        node("rod", json!("Rod"), json!({"autoRound": true})),
    ];
    let plan = plan(nodes, &["ingot:0 rod:0"]);
    for solver in [Solver::Full, Solver::Basic, Solver::Manual] {
        let result = solve_in(solver, &plan);
        let clock = result.clocks.get("rod").map(ToString::to_string);
        if solver == Solver::Manual {
            // Only the entries themselves: the rod machines have none.
            let value = show(&result.values, &["rod"]);
            assert_eq!(value == "rod=?", clock.is_none(), "{value}");
        } else {
            assert_eq!(show(&result.values, &["ingot", "rod"]), "ingot=3/4, rod=2");
            assert_eq!(clock.as_deref(), Some("75"));
            assert_eq!(
                show(&result.flows, &["ingot:0 rod:0"]),
                "ingot:0 rod:0=45/2"
            );
        }
    }
    let own = vec![node(
        "rod",
        json!("Rod"),
        json!({"autoRound": true, "limit": "3/2"}),
    )];
    let result = solve_in(Solver::Manual, &self::plan(own, &[]));
    assert_eq!(show(&result.values, &["rod"]), "rod=2");
    assert_eq!(result.clocks["rod"].to_string(), "75");
}

#[test]
fn auto_round_on_a_blueprint_lowers_what_is_inside() {
    let mut nodes = blueprint("5/2", "2");
    nodes[0]["autoRound"] = true.into();
    let result = solve(&plan(nodes.clone(), &THROUGH));
    // Outside nothing changes: 3 copies make what 2.5 did.
    assert_eq!(
        show(&result.values, &["b", "rod", "ingot", "sink"]),
        "b=3, rod=5/3, ingot=5/2, sink=75"
    );
    assert_eq!(result.clocks["b"].to_string(), "250/3");
    assert_eq!(
        show(&result.flows, &THROUGH),
        "ingot:0 b:0=75, @b:0 rod:0=25, rod:0 @b:0=25, b:0 sink:0=75"
    );
    assert_eq!(
        show(&result.ports, &["b:in:0", "b:out:0", "rod:out:0"]),
        "b:in:0=75, b:out:0=75, rod:out:0=25"
    );
    // A machine inside rounds what is left of it.
    nodes[1]["autoRound"] = true.into();
    let both = solve(&plan(nodes, &THROUGH));
    assert_eq!(show(&both.values, &["b", "rod"]), "b=3, rod=2");
    assert_eq!(both.clocks["rod"].to_string(), "250/3");
}

#[test]
fn auto_round_on_nested_blueprints() {
    let mut nodes = blueprint("3", "2");
    nodes[0]["parent"] = "o".into();
    nodes.push(node(
        "o",
        json!([1, 1]),
        json!({"blueprint": true, "limit": "3/2", "autoRound": true}),
    ));
    let links = [
        "ingot:0 o:0",
        "@o:0 b:0",
        "@b:0 rod:0",
        "rod:0 @b:0",
        "b:0 @o:0",
        "o:0 sink:0",
    ];
    // Two copies of "o" at 75%, so each needs 9/4 of "b".
    let result = solve(&plan(nodes.clone(), &links));
    assert_eq!(
        show(&result.values, &["o", "b", "rod", "ingot"]),
        "o=2, b=9/4, rod=2, ingot=9/2"
    );
    assert_eq!(show(&result.flows, &["@o:0 b:0"]), "@o:0 b:0=135/2");
    assert_eq!(show(&result.flows, &["@b:0 rod:0"]), "@b:0 rod:0=30");
    nodes[0]["autoRound"] = true.into();
    nodes[1]["autoRound"] = true.into();
    let all = solve(&plan(nodes, &links));
    assert_eq!(show(&all.values, &["o", "b", "rod"]), "o=2, b=3, rod=2");
    assert_eq!(all.clocks["b"].to_string(), "75");
    assert_eq!(all.clocks["rod"].to_string(), "75");
    assert_eq!(show(&all.flows, &["@b:0 rod:0"]), "@b:0 rod:0=45/2");
}

#[test]
fn applies_the_multipliers() {
    let set = |input: Option<&str>, elevator: Option<&str>, kind: &str, rest: Value| {
        let mut plan = plan(vec![node("a", json!(kind), rest)], &[]);
        plan.multipliers = Some(Multipliers {
            input: input.map(Into::into),
            power: Some("7".into()),
            space_elevator: elevator.map(Into::into),
        });
        let result = solve(&plan);
        let port = |key: &str| result.ports.get(key).cloned().flatten();
        let text = |a: Option<designer_core::Amount>| a.map_or("-".into(), |a| a.to_string());
        [
            show(&result.values, &["a"]),
            text(port("a:in:0")),
            text(port("a:out:0")),
        ]
    };
    let one = || json!({"limit": "1"});
    assert_eq!(set(Some("2"), None, "Rod", one()), ["a=1", "30", "15"]);
    assert_eq!(set(Some("1/2"), None, "Rod", one()), ["a=1", "15/2", "15"]);
    assert_eq!(set(None, Some("3"), "Rod", one()), ["a=1", "15", "15"]);
    // This one ignores it.
    assert_eq!(set(Some("2"), Some("3"), "Burn", one()), ["a=1", "15", "-"]);
    assert_eq!(set(None, Some("3"), "Deliver", one()), ["a=1", "30", "-"]);
    // The elevator has its own multiplier only.
    assert_eq!(
        set(Some("2"), Some("3"), "Deliver", one()),
        ["a=1", "30", "-"]
    );
    // Parts per minute of a recipe without outputs follow its inputs.
    let ppm = json!({"limit": "60", "ppm": true});
    assert_eq!(
        set(Some("2"), Some("3"), "Deliver", ppm),
        ["a=60", "60", "-"]
    );
}

/// One copy: two machines that turn 30 ingots into 30 rods.
fn blueprint(limit: &str, rod: &str) -> Vec<Value> {
    vec![
        node(
            "b",
            json!([1, 1]),
            json!({"blueprint": true, "limit": limit}),
        ),
        node("rod", json!("Rod"), json!({"parent": "b", "limit": rod})),
        node("ingot", json!("Ingot"), json!({"limit": "10"})),
        node("sink", json!("sink"), json!({})),
    ]
}

const THROUGH: [&str; 4] = ["ingot:0 b:0", "@b:0 rod:0", "rod:0 @b:0", "b:0 sink:0"];

#[test]
fn a_blueprint_is_a_machine_of_copies() {
    let limited = solve(&plan(blueprint("3", "2"), &THROUGH));
    assert_eq!(
        show(&limited.values, &["b", "rod", "ingot", "sink"]),
        "b=3, rod=2, ingot=3, sink=90"
    );
    assert_eq!(
        show(&limited.flows, &THROUGH),
        "ingot:0 b:0=90, @b:0 rod:0=30, rod:0 @b:0=30, b:0 sink:0=90"
    );
    let unconnected = solve(&plan(blueprint("3", "2"), &THROUGH[1..3]));
    assert_eq!(
        show(&unconnected.ports, &["b:in:0", "b:out:0", "rod:out:0"]),
        "b:in:0=90, b:out:0=90, rod:out:0=30"
    );
    // Without a limit: as many as there are ingots for.
    let free = solve(&plan(blueprint("", "2"), &THROUGH));
    assert_eq!(show(&free.values, &["b", "rod"]), "b=10, rod=2");
}

#[test]
fn a_blueprint_in_an_outpost_and_one_in_a_blueprint() {
    for (blueprint_around, ingots, around) in [(false, "3", "o"), (true, "6", "o=2")] {
        let mut nodes = blueprint("3", "2");
        nodes[0]["parent"] = "o".into();
        let mut rest = json!({"limit": "2"});
        if blueprint_around {
            rest["blueprint"] = true.into();
        }
        nodes.push(node("o", json!([1, 1]), rest));
        let result = solve(&plan(
            nodes,
            &[
                "ingot:0 o:0",
                "@o:0 b:0",
                "@b:0 rod:0",
                "rod:0 @b:0",
                "b:0 @o:0",
                "o:0 sink:0",
            ],
        ));
        assert_eq!(show(&result.values, &["b", "rod"]), "b=3, rod=2");
        assert_eq!(show(&result.values, &["ingot"]), format!("ingot={ingots}"));
        assert_eq!(show(&result.flows, &["@o:0 b:0"]), "@o:0 b:0=90");
        if blueprint_around {
            assert_eq!(show(&result.values, &["o"]), around);
        } else {
            assert!(!result.values.contains_key("o"));
        }
    }
}

#[test]
fn a_blueprint_without_a_limit_inside_is_unknown_with_all_it_affects() {
    let mut nodes = blueprint("3", "");
    nodes.push(node("other", json!("Ingot"), json!({"limit": "1"})));
    // What fills up from it runs on its own.
    let mode = json!({"type": "storage", "mode": "partiallyFull"});
    nodes.push(node("store", mode, json!({})));
    nodes.push(node("rotor", json!("Rotor"), json!({"limit": "1"})));
    let mut links = THROUGH.to_vec();
    links.extend(["b:0 store:0", "store:0 rotor:0"]);
    let plan = plan(nodes, &links);
    for solver in [Solver::Full, Solver::Basic] {
        let result = solve_in(solver, &plan);
        let ids = ["b", "rod", "ingot", "sink", "other", "store", "rotor"];
        assert_eq!(
            show(&result.values, &ids),
            "b=?, rod=?, ingot=?, sink=?, other=1, store=?, rotor=1"
        );
        let ports = ["b:in:0", "b:out:0", "store:in:0", "store:out:0"];
        assert_eq!(
            show(&result.ports, &ports),
            "b:in:0=?, b:out:0=?, store:in:0=?, store:out:0=20"
        );
        assert!(THROUGH.iter().all(|link| result.flows[*link].is_none()));
        assert_eq!(
            reasons(&result),
            [
                "Blueprint b ingot sink store | ingot:0 b:0, b:0 sink:0, b:0 store:0",
                "Unlimited rod | @b:0 rod:0, rod:0 @b:0",
            ]
        );
    }
    // There the entries stay what they are.
    let manual = solve_in(Solver::Manual, &plan);
    assert_eq!(show(&manual.values, &["b", "ingot"]), "b=?, ingot=10");
}

#[test]
fn an_unused_port_does_not_make_a_blueprint_unknown() {
    let mut nodes = blueprint("3", "2");
    nodes[0]["kind"]["inputs"] = 3.into();
    let mut links = THROUGH.to_vec();
    links.push("ingot:0 b:2");
    let result = solve(&plan(nodes, &links));
    assert_eq!(
        show(&result.values, &["b", "rod", "ingot"]),
        "b=3, rod=2, ingot=10"
    );
    assert_eq!(show(&result.flows, &["ingot:0 b:2"]), "ingot:0 b:2=210");
}

#[test]
fn leaves_out_what_the_game_data_does_not_know() {
    for unknown in [
        node("x", json!("Gone"), json!({})),
        node("x", json!("Rod"), json!({"machine": "Miner Mk.3"})),
        node("x", json!("Ore"), json!({"capacity": "Purest"})),
        node("x", json!("sink"), json!({"machine": "Gone"})),
    ] {
        let nodes = vec![
            node("ingot", json!("Ingot"), json!({"limit": "2"})),
            unknown,
            node("rod", json!("Rod"), json!({})),
        ];
        let result = solve(&plan(nodes, &["ingot:0 x:0", "ingot:0 rod:0"]));
        assert_eq!(
            show(&result.values, &["ingot", "x", "rod"]),
            "ingot=2, x=?, rod=4"
        );
        let reason = &reasons(&result)[0];
        assert!(reason.starts_with("Unknown"), "{reason}");
        assert_eq!(
            show(&result.flows, &["ingot:0 x:0", "ingot:0 rod:0"]),
            "ingot:0 x:0=?, ingot:0 rod:0=60"
        );
    }
}

/// As after an update of the game: the plan has the parts of before.
#[test]
fn leaves_out_connections_that_no_longer_fit_the_recipe() {
    let result = |links: &[(&str, &str)]| {
        let nodes = vec![
            node("rod", json!("Rod"), json!({"limit": "10"})),
            node("screw", json!("Screw"), json!({"limit": "10"})),
            node("rotor", json!("Rotor"), json!({"limit": "1"})),
            node("split", json!("splurger"), json!({})),
        ];
        let ends: Vec<_> = links.iter().map(|link| link.0).collect();
        let mut plan = plan(nodes, &ends);
        for (connection, (_, part)) in plan.connections.iter_mut().zip(links) {
            connection.part = (*part).into();
        }
        let solvers = [Solver::Full, Solver::Basic, Solver::Manual];
        let mut results = solvers.map(|solver| solve_in(solver, &plan)).into_iter();
        let full = results.next().unwrap();
        let wrong = |result: &CalcResult| {
            let reasons = reasons(result).into_iter();
            let wrong: Vec<_> = reasons.filter(|r| r.starts_with("WrongPart")).collect();
            wrong
        };
        assert!(results.all(|other| wrong(&other) == wrong(&full)));
        (wrong(&full), full)
    };

    let fine = [("rod:0 rotor:0", "Rod"), ("screw:0 rotor:1", "Screw")];
    let (wrong, all) = result(&fine);
    assert!(wrong.is_empty());
    let flows = ["rod:0 rotor:0", "screw:0 rotor:1"];
    let shown = "rod:0 rotor:0=20, screw:0 rotor:1=100";
    assert_eq!(show(&all.flows, &flows), shown);

    // Swapped: what goes in is the wrong way around.
    let (wrong, all) = result(&[("rod:0 rotor:1", "Rod"), ("screw:0 rotor:0", "Screw")]);
    let both = [
        "WrongPart rotor in:1 | rod:0 rotor:1",
        "WrongPart rotor in:0 | screw:0 rotor:0",
    ];
    assert_eq!(wrong, both);
    let ports = ["rotor:in:0", "rotor:in:1", "rod:out:0"];
    let open = "rotor:in:0=20, rotor:in:1=100, rod:out:0=150";
    assert_eq!(show(&all.ports, &ports), open);

    // Replaced at the output, and at both ends by the same part.
    let (wrong, _) = result(&[("rod:0 split:0", "Wire"), fine[1]]);
    assert_eq!(wrong, ["WrongPart rod out:0 | rod:0 split:0"]);
    let (wrong, _) = result(&[("rod:0 rotor:0", "Wire"), fine[1]]);
    assert_eq!(wrong, ["WrongPart rod rotor out:0 | rod:0 rotor:0"]);

    // The port is gone. The rest keeps its numbers.
    let (wrong, all) = result(&[("rod:0 rotor:2", "Rod"), fine[1]]);
    assert_eq!(wrong, ["WrongPart rotor in:2 | rod:0 rotor:2"]);
    let shown = "rod:0 rotor:2=?, screw:0 rotor:1=100";
    let flows = ["rod:0 rotor:2", "screw:0 rotor:1"];
    assert_eq!(show(&all.flows, &flows), shown);

    // No part yet, or one that a special node only passes on.
    let passed = ("split:0 rotor:0", "Rod");
    let (wrong, _) = result(&[("rod:0 split:0", ""), passed, fine[1]]);
    assert!(wrong.is_empty());
}

#[test]
fn special_nodes_and_their_ports() {
    let nodes = |mode: &str| {
        vec![
            node("ore", json!("Ore"), json!({"limit": "60"})),
            node("split", json!("prioritySplitter"), json!({})),
            node("burn", json!("Burn"), json!({"limit": "3"})),
            node("store", json!({"type": "storage", "mode": mode}), json!({})),
            node("ingot", json!("Ingot"), json!({"limit": "1"})),
        ]
    };
    let links = [
        "ore:0 split:0",
        "split:0 burn:0",
        "split:1 store:0",
        "store:0 ingot:0",
    ];
    let ports = [
        "split:in:0",
        "split:out:0",
        "split:out:1",
        "store:in:0",
        "store:out:0",
    ];
    // The burner takes 45 first, which leaves 15.
    let result = solve(&plan(nodes("partiallyFull"), &links));
    assert_eq!(
        show(&result.ports, &ports),
        "split:in:0=60, split:out:0=45, split:out:1=15, store:in:0=15, store:out:0=30"
    );
    assert_eq!(
        show(&result.values, &["split", "store"]),
        "split=60, store=15"
    );
    assert_eq!(show(&result.stored, &["store"]), "store=-15");
    let result = solve(&plan(nodes("empty"), &links));
    assert_eq!(
        show(&result.ports, &ports),
        "split:in:0=60, split:out:0=45, split:out:1=15, store:in:0=15, store:out:0=15"
    );

    // Its free port: closed beside the other one, else open.
    let result = solve(&plan(nodes("empty"), &links[..2]));
    assert_eq!(
        show(&result.ports, &ports[1..3]),
        "split:out:0=45, split:out:1=0"
    );
    let result = solve(&plan(nodes("empty"), &links[..1]));
    assert_eq!(
        show(&result.ports, &ports[1..3]),
        "split:out:0=60, split:out:1=0"
    );
}

#[test]
fn a_storage_without_a_consumer() {
    for (mode, miner) in [("partiallyFull", "60"), ("empty", "60"), ("full", "0")] {
        let nodes = vec![
            node("ore", json!("Ore"), json!({"limit": "60"})),
            node("store", json!({"type": "storage", "mode": mode}), json!({})),
        ];
        let result = solve(&plan(nodes, &["ore:0 store:0"]));
        assert_eq!(
            show(&result.values, &["ore", "store"]),
            format!("ore={miner}, store=0"),
            "{mode}"
        );
        assert_eq!(show(&result.stored, &["store"]), format!("store={miner}"));
        // Its open side is no loose end.
        assert!(!result.ports.contains_key("store:out:0"));
    }
}

#[test]
fn ignores_the_machine_set_on_a_storage_container() {
    let factory = |rest: Value| {
        let nodes = vec![
            node("ore", json!("Ore"), json!({"limit": "60"})),
            node(
                "store",
                json!({"type": "storage", "mode": "partiallyFull"}),
                rest,
            ),
            node("ingot", json!("Ingot"), json!({"limit": "1"})),
        ];
        solve(&plan(nodes, &["ore:0 store:0", "store:0 ingot:0"]))
    };
    let industrial = factory(json!({"machine": "Industrial Storage Container"}));
    assert_eq!(industrial, factory(json!({})));
    assert_eq!(show(&industrial.values, &["store"]), "store=30");
}

#[test]
fn manual_mode_takes_limits_as_entries() {
    let nodes = |rod: &str| {
        vec![
            node("ingot", json!("Ingot"), json!({"limit": "2"})),
            node("rod", json!("Rod"), json!({ "limit": rod })),
            node("plate", json!("Plate"), json!({})),
        ]
    };
    let links = ["ingot:0 rod:0", "ingot:0 plate:0"];
    let result = solve_in(Solver::Manual, &plan(nodes(""), &links));
    assert_eq!(
        show(&result.values, &["ingot", "rod", "plate"]),
        "ingot=2, rod=?, plate=?"
    );
    let result = solve_in(Solver::Manual, &plan(nodes("5"), &links));
    assert_eq!(show(&result.values, &["plate"]), "plate=-1/2");

    // A copy that uses a negative amount is none.
    let mut inside = nodes("5");
    for node in &mut inside {
        node["parent"] = "b".into();
    }
    inside.push(node(
        "b",
        json!([0, 1]),
        json!({"blueprint": true, "limit": "2"}),
    ));
    inside.push(node("sink", json!("sink"), json!({})));
    let links = [links[0], links[1], "plate:0 @b:0", "b:0 sink:0"];
    let result = solve_in(Solver::Manual, &plan(inside, &links));
    assert_eq!(
        show(&result.values, &["b", "plate", "sink"]),
        "b=?, plate=-1/2, sink=?"
    );
}

#[test]
fn tells_what_is_not_limited() {
    let of = |solver, limit: &str, links: &[&str]| {
        let nodes = vec![
            node("rod", json!("Rod"), json!({"limit": limit})),
            node("split", json!("splurger"), json!({})),
            node("ore", json!("Ore"), json!({})),
            node("ingot", json!("Ingot"), json!({})),
            node("o", json!([1, 1]), json!({})),
        ];
        reasons(&solve_in(solver, &plan(nodes, links)))
    };
    let line = ["ore:0 split:0", "split:0 ingot:0", "ingot:0 rod:0"];
    for (solver, kind) in [
        (Solver::Full, "Unlimited"),
        (Solver::Basic, "Unlimited"),
        (Solver::Manual, "Unentered"),
    ] {
        // One problem for all of them; at the source a limit does the most.
        let all = format!("{kind} ore rod ingot split | {}", line.join(", "));
        assert_eq!(of(solver, "", &line), [all]);
        assert_eq!(of(solver, "1", &line), [""; 0]);
        // Apart. An outpost's open ports are no problem.
        let apart = of(solver, "1", &[]);
        assert!(apart.ends_with(&[format!("{kind} ore"), format!("{kind} ingot")]));
        // The basic solver has a 0 for a splurger with nothing to pass on.
        let loose = |text: &str| match solver {
            Solver::Basic => vec![],
            _ => vec![format!("Unconnected {text}")],
        };
        assert_eq!(apart[..apart.len() - 2], loose("split"));
        let through = ["split:0 o:0", "@o:0 @o:0"];
        let nodes = vec![
            node("split", json!("splurger"), json!({})),
            node("o", json!([1, 1]), json!({})),
        ];
        let through = solve_in(solver, &plan(nodes, &through));
        assert_eq!(reasons(&through), loose("split | split:0 o:0, @o:0 @o:0"));
        let nodes = vec![node("o", json!([1, 1]), json!({}))];
        let only = solve_in(solver, &plan(nodes, &["@o:0 @o:0"]));
        assert_eq!(reasons(&only), loose("o | @o:0 @o:0"));
    }
}

#[test]
fn tells_which_port_holds_a_machine_back() {
    let of = |solver, rod: &str, screw: &str, rotor: &str| {
        let nodes = vec![
            node("rod", json!("Rod"), json!({"limit": rod})),
            node("screw", json!("Screw"), json!({"limit": screw})),
            node("rotor", json!("Rotor"), json!({"limit": rotor})),
        ];
        let links = ["rod:0 rotor:0", "screw:0 rotor:1"];
        reasons(&solve_in(solver, &plan(nodes, &links)))
    };
    // 15 rods and 40 screws a minute, for 20 and 100.
    assert_eq!(of(Solver::Full, "4/3", "5/2", "1"), [""; 0]);
    let rods = of(Solver::Full, "1", "5/2", "1");
    assert_eq!(rods, ["Held screw out:0", "Held rotor in:0"]);
    let screws = of(Solver::Full, "4/3", "2", "1");
    assert_eq!(screws, ["Held rod out:0", "Held rotor in:1"]);
    // The other one follows without a limit, so nothing falls short.
    assert_eq!(of(Solver::Full, "", "2", ""), [""; 0]);
    let basic = of(Solver::Basic, "1", "5/2", "1");
    assert_eq!(basic, ["Held screw", "Held rotor"]);
}

#[test]
fn tells_where_entries_do_not_match() {
    let of = |ingot: &str, rod: &str, extra: &str| {
        let nodes = vec![
            node("ingot", json!("Ingot"), json!({"limit": ingot})),
            node("rod", json!("Rod"), json!({"limit": rod})),
            node("split", json!("splurger"), json!({})),
            node("plate", json!("Plate"), json!({"limit": extra})),
            node("screw", json!("Screw"), json!({})),
        ];
        let links = [
            "ingot:0 split:0",
            "split:0 rod:0",
            "split:0 plate:0",
            "rod:0 screw:0",
        ];
        reasons(&solve_in(Solver::Manual, &plan(nodes, &links)))
    };
    // 60 ingots: 30 for the rods and 30 for the plates.
    assert_eq!(of("2", "2", "1"), [""; 0]);
    let nodes = vec![
        node("ingot", json!("Ingot"), json!({"limit": "2"})),
        node(
            "rod",
            json!("Rod"),
            json!({"limit": "3", "autoRound": true}),
        ),
    ];
    let two = solve_in(Solver::Manual, &plan(nodes, &["ingot:0 rod:0"]));
    assert_eq!(reasons(&two), ["Conflict rod"]);
    // More rods than there are ingots for: the plates would have to make them.
    let backwards = of("1", "4", "");
    assert_eq!(backwards, ["Negative plate | split:0 plate:0"]);
}

#[test]
fn tells_which_storage_blocks() {
    let of = |mode: &str, links: &[&str]| {
        let kind = json!({"type": "storage", "mode": mode});
        let nodes = vec![
            node("ingot", json!("Ingot"), json!({"limit": "2"})),
            node("store", kind, json!({})),
            node("rod", json!("Rod"), json!({"limit": "4"})),
        ];
        reasons(&solve(&plan(nodes, links)))
    };
    let (into, from) = (["ingot:0 store:0"], ["store:0 rod:0"]);
    let both = ["ingot:0 store:0", "store:0 rod:0"];
    for mode in ["partiallyFull", "full", "empty", "inputEqualsOutput"] {
        assert_eq!(of(mode, &both), [""; 0], "{mode}");
        assert_eq!(of(mode, &[]), [""; 0], "{mode}");
    }
    assert_eq!(of("partiallyFull", &into), [""; 0]);
    assert_eq!(of("partiallyFull", &from), [""; 0]);
    assert_eq!(of("empty", &into), [""; 0]);
    assert_eq!(of("full", &from), [""; 0]);
    let stuck = ["Held ingot out:0", "Blocked store out:0"];
    assert_eq!(of("full", &into), stuck);
    assert_eq!(of("inputEqualsOutput", &into), stuck);
    let starved = ["Blocked store in:0", "Held rod in:0"];
    assert_eq!(of("empty", &from), starved);
    assert_eq!(of("inputEqualsOutput", &from), starved);
}

#[test]
fn stops_when_told_and_refuses_a_broken_plan() {
    let mut plan = plan(blueprint("3", "2"), &THROUGH);
    let result = calculate(&plan, &data(), Solver::Full, &AtomicBool::new(true));
    assert!(matches!(result, Err(CalcError::Cancelled)));
    assert_eq!(solve_in(Solver::None, &plan), CalcResult::default());
    plan.nodes.remove(0);
    let result = calculate(&plan, &data(), Solver::Full, &AtomicBool::new(false));
    assert!(matches!(result, Err(CalcError::Plan(_))));
}

/// 57 times the modular frames on one line of ore: 400 nodes that all
/// influence each other. `--release -- --nocapture 400` prints the time.
#[test]
fn a_factory_of_400_nodes() {
    let mut nodes = vec![node("ore", json!("Ore"), json!({"limit": "3420"}))];
    let mut links = vec![];
    for i in 0..57 {
        let id = |name: &str| format!("{name}{i}");
        let mut line = frame_nodes(json!({}));
        line[0] = node("belt", json!("splurger"), json!({}));
        for mut node in line {
            node["id"] = id(node["id"].as_str().unwrap()).into();
            nodes.push(node);
        }
        links.push(match i {
            0 => "ore:0 belt0:0".to_owned(),
            _ => format!("belt{}:0 belt{i}:0", i - 1),
        });
        for (from, to) in [
            ("belt", "ingot:0"),
            ("ingot", "plate:0"),
            ("ingot", "rod:0"),
            ("rod", "screw:0"),
            ("rod", "frame:1"),
            ("plate", "reinforced:0"),
            ("screw", "reinforced:1"),
            ("reinforced", "frame:0"),
        ] {
            let (to, port) = to.split_once(':').unwrap();
            links.push(format!("{}:0 {}:{port}", id(from), id(to)));
        }
    }
    let links: Vec<&str> = links.iter().map(String::as_str).collect();
    let plan = plan(nodes, &links);
    assert_eq!(plan.nodes.len(), 400);
    for solver in [Solver::Full, Solver::Basic, Solver::Manual] {
        let start = Instant::now();
        let result = solve_in(solver, &plan);
        println!("{solver:?}: {:?}", start.elapsed());
        assert_eq!(show(&result.values, &["ore"]), "ore=3420");
        // By hand the splits have to be entered too.
        assert_eq!(result.issues.is_empty(), solver != Solver::Manual);
    }
}

/// The names that the code relies on.
#[test]
fn matches_the_game_data() {
    let data = GameData::from_json(include_str!("../../../game/game_data.json")).unwrap();
    let one = |id: &str, kind: &str, capacity: &str| {
        let rest = json!({"limit": "1", "ppm": false, "capacity": capacity});
        node(id, json!(kind), rest)
    };
    let mut ore = one("ore", "Iron Ore", "Pure");
    ore["machine"] = "Miner Mk.3".into();
    let nodes = vec![
        ore,
        one("oil", "Crude Oil", "Impure"),
        one("well", "Nitrogen Gas", "Pure"),
        one("sink", "sink", "Mk.5 Belt"),
        one("depot", "depot", "240/min"),
    ];
    let plan = plan(nodes, &[]);
    let result = calculate(&plan, &data, Solver::Full, &AtomicBool::new(false)).unwrap();
    let ports = [
        "ore:out:0",
        "oil:out:0",
        "well:out:0",
        "sink:in:0",
        "depot:in:0",
    ];
    assert_eq!(
        show(&result.ports, &ports),
        "ore:out:0=480, oil:out:0=60, well:out:0=120, sink:in:0=780, depot:in:0=240"
    );
}
