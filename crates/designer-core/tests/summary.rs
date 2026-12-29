//! What a factory adds up to. The numbers are worked out by hand.

mod common;

use std::sync::atomic::AtomicBool;

use common::{node, plan};
use designer_core::calc::calculate;
use designer_core::plan::{Multipliers, Plan};
use designer_core::settings::{Solver, SummaryScope};
use designer_core::summary::{summarise, PartTotals, Selection, Summary};
use designer_core::GameData;
use serde_json::{json, Value};

fn data() -> GameData {
    GameData::from_json(include_str!("fixtures/summary.json")).unwrap()
}

fn add_up(plan: &Plan, scope: SummaryScope, level: Option<&str>, selected: &[&str]) -> Summary {
    let result = calculate(plan, &data(), Solver::Full, &AtomicBool::new(false)).unwrap();
    let selection = Selection {
        scope,
        level: level.map(str::to_owned),
        selected: selected.iter().map(ToString::to_string).collect(),
    };
    summarise(plan, &data(), &result, &selection).unwrap()
}

fn all(plan: &Plan) -> Summary {
    add_up(plan, SummaryScope::Everything, None, &[])
}

/// One machine of a recipe with these fields.
fn alone(recipe: &str, rest: Value) -> Summary {
    all(&plan(vec![node("a", json!(recipe), rest)], &[]))
}

fn number(text: &str) -> f64 {
    text.parse().unwrap()
}

fn costs(summary: &Summary) -> String {
    let costs = summary.costs.iter();
    let costs: Vec<_> = costs.map(|c| format!("{} {}", c.amount, c.part)).collect();
    costs.join(", ")
}

/// What is not zero, such as `Ore: mined=60 consumed=60`.
fn parts(summary: &Summary) -> Vec<String> {
    let show = |p: &PartTotals| {
        let mut text = format!("{}:", p.part);
        for (name, amount) in [
            ("mined", &p.mined),
            ("produced", &p.produced),
            ("incoming", &p.incoming),
            ("unmade", &p.unmade),
            ("from_storage", &p.from_storage),
            ("consumed", &p.consumed),
            ("outgoing", &p.outgoing),
            ("unused", &p.unused),
            ("sunk", &p.sunk),
            ("into_storage", &p.into_storage),
        ] {
            if amount.to_string() != "0" {
                text += &format!(" {name}={amount}");
            }
        }
        text
    };
    summary.parts.iter().map(show).collect()
}

fn balanced(summary: &Summary) {
    for p in &summary.parts {
        let into = [
            &p.mined,
            &p.produced,
            &p.incoming,
            &p.unmade,
            &p.from_storage,
        ];
        let out = [
            &p.consumed,
            &p.outgoing,
            &p.unused,
            &p.sunk,
            &p.into_storage,
        ];
        let sum = |side: [&designer_core::Amount; 5]| {
            let sum = side.iter().map(|a| a.0.clone()).reduce(|a, b| a + b);
            sum.unwrap().to_string()
        };
        assert_eq!(sum(into), sum(out), "{}", p.part);
    }
}

#[test]
fn power_at_other_clock_speeds_and_with_somersloops() {
    let power = |rest: Value| alone("Ingot", rest).power.used_average;
    assert_eq!(power(json!({"limit": "1"})), "4");
    // The idle half of the third machine takes 0.1 MW a machine.
    assert_eq!(power(json!({"limit": "5/2"})), "201/20");
    // 4 × 2.5^1.321929 and 4 × 0.5^1.321929.
    let fast = number(&power(json!({"limit": "1", "clock": "250"})));
    assert!((fast - 13.431_002_46).abs() < 1e-6, "{fast}");
    let slow = number(&power(json!({"limit": "1", "clock": "50"})));
    assert!((slow - 1.599_998_996).abs() < 1e-6, "{slow}");
    // 4 × (1 + 1 × 1)^2 for twice the output.
    let shard = alone("Ingot", json!({"limit": "1", "shards": 1}));
    assert_eq!(shard.power.used_average, "16");
    assert_eq!(shard.power.used_max, "16");
    assert_eq!(shard.parts[0].part, "Ingot");
    assert_eq!(shard.parts[0].produced.to_string(), "60");
    let both = power(json!({"limit": "1", "shards": 1, "clock": "250"}));
    assert!((number(&both) - 4.0 * 13.431_002_46).abs() < 1e-6, "{both}");
    // Parts per minute: 45 a minute is one and a half machines.
    assert_eq!(power(json!({"limit": "45", "ppm": true})), "121/20");
}

#[test]
fn machines_that_stand_still_count_in_the_power() {
    let used = |plan: &Plan| {
        let power = all(plan).power;
        [power.used_average, power.used_max]
    };
    let rods = |rest: Value| plan(vec![node("a", json!("Rod"), rest)], &[]);
    let mut one_and_a_half = rods(json!({"limit": "3/2"}));
    assert_eq!(used(&one_and_a_half), ["121/20", "8"]);
    // At any clock speed the idle half takes 0.05 MW.
    let [slow, slow_max] = used(&rods(json!({"limit": "3/2", "clock": "50"})));
    let idle = number(&slow) - number(&slow_max) * 0.75;
    assert!((idle - 0.05).abs() < 1e-6, "{slow} {slow_max}");
    // With auto round none stands still.
    let [rounded, max] = used(&rods(json!({"limit": "3/2", "autoRound": true})));
    assert_eq!(rounded, max);
    // 2.5 copies of 1.5 machines: 3 × 2 are built and 3.75 run.
    let nodes = vec![
        node(
            "b",
            json!([0, 0]),
            json!({"blueprint": true, "limit": "5/2"}),
        ),
        node("rod", json!("Rod"), json!({"parent": "b", "limit": "3/2"})),
        node("plate", json!("Plate"), json!({"limit": "1"})),
    ];
    // 19.225
    assert_eq!(used(&plan(nodes, &[])), ["769/40", "28"]);

    one_and_a_half.multipliers = Some(Multipliers {
        power: Some("5".into()),
        ..Multipliers::default()
    });
    assert_eq!(used(&one_and_a_half), ["121/4", "40"]);
}

#[test]
fn power_of_a_recipe_that_varies_and_of_generators() {
    let matrix = alone("Matrix", json!({"limit": "2"})).power;
    assert_eq!([&*matrix.used_average, &*matrix.used_max], ["500", "800"]);

    let burn = alone("Burn", json!({"limit": "3"})).power;
    assert_eq!([&*burn.made_average, &*burn.made_min], ["225", "225"]);
    // Made power has no exponent but the machine's.
    let fast = alone("Burn", json!({"limit": "1", "clock": "250"})).power;
    assert_eq!(fast.made_average, "375/2");

    for (capacity, average, low) in [
        ("Impure", "200", "100"),
        ("Normal", "400", "200"),
        ("Pure", "800", "400"),
    ] {
        let geyser = alone("Steam", json!({"limit": "2", "capacity": capacity})).power;
        assert_eq!([&*geyser.made_average, &*geyser.made_min], [average, low]);
        assert_eq!([&*geyser.net_average, &*geyser.net_min], [average, low]);
    }
}

#[test]
fn augmenters_boost_all_made_power_more_when_fueled() {
    let plan = plan(
        vec![
            node("burn", json!("Burn"), json!({"limit": "4"})),
            node("fueled", json!("Augment"), json!({"limit": "1"})),
            node("bare", json!("Augment"), json!({"limit": "2"})),
            node("matrix", json!("Matrix"), json!({})),
        ],
        &["matrix:0 fueled:0"],
    );
    let power = all(&plan).power;
    // 4 × 75 + 3 × 500, times 1 + 3/10 + 2 × 1/10.
    assert_eq!([&*power.made_average, &*power.made_min], ["1800", "1800"]);
    assert_eq!(power.boost.to_string(), "50");
    assert_eq!(
        [&*power.boosted_average, &*power.boosted_min],
        ["2700", "2700"]
    );
    // Two converters make the 5 a minute.
    assert_eq!([&*power.used_average, &*power.used_max], ["500", "800"]);
    assert_eq!([&*power.net_average, &*power.net_min], ["2200", "1900"]);
    // The boost is the grid's, whatever is added up.
    let one = add_up(&plan, SummaryScope::Selected, None, &["burn"]).power;
    assert_eq!([&*one.made_average, &*one.boosted_average], ["300", "450"]);
}

#[test]
fn augmenters_count_whole_ones_and_boost_by_how_far_they_are_fed() {
    let made = |limit: &str| {
        let power = alone("Augment", json!({ "limit": limit })).power;
        [power.made_average, power.boost.to_string()]
    };
    assert_eq!(made("2"), ["1000", "20"]);
    assert_eq!(made("3/2"), ["1000", "20"]);

    // An eighth fed: 10% + 20% / 8.
    let eighth = plan(
        vec![
            node("fed", json!("Augment"), json!({"limit": "1"})),
            node("matrix", json!("Matrix"), json!({"limit": "1/4"})),
            node("bare", json!("Augment"), json!({"limit": "0"})),
        ],
        &["matrix:0 fed:0"],
    );
    let power = all(&eighth).power;
    assert_eq!(power.boost.to_string(), "25/2");
    assert_eq!(power.made_average, "500");
}

#[test]
fn an_augmenter_without_fuel_shows_zero() {
    let plan = plan(
        vec![node("a", json!("Augment"), json!({"limit": "2"}))],
        &[],
    );
    for solver in [Solver::Full, Solver::Manual] {
        let result = calculate(&plan, &data(), solver, &AtomicBool::new(false)).unwrap();
        assert_eq!(result.values["a"].as_ref().unwrap().to_string(), "0");
        assert!(result.ports.is_empty());
        // That is allowed, and so no mistake.
        assert!(result.issues.is_empty());
    }
}

#[test]
fn the_multiplier_is_for_used_power_only() {
    let mut plan = plan(
        vec![
            node("ingot", json!("Ingot"), json!({"limit": "2"})),
            node("burn", json!("Burn"), json!({"limit": "1"})),
        ],
        &[],
    );
    plan.multipliers = Some(Multipliers {
        power: Some("1.5".into()),
        ..Multipliers::default()
    });
    let summary = all(&plan);
    assert_eq!(summary.power.used_average, "12");
    assert_eq!(summary.power.made_average, "75");
}

#[test]
fn auto_round_runs_whole_machines_slower() {
    let rounded = alone("Burn", json!({"limit": "3/2", "autoRound": true}));
    // Two at 75% make what one and a half make at 100%.
    assert_eq!(rounded.power.made_average, "225/2");
    let row = &rounded.machines[0];
    assert_eq!(
        [&row.clock, &row.count, &row.built].map(ToString::to_string),
        ["75", "2", "2"]
    );
    let ppm = alone(
        "Ingot",
        json!({"limit": "45", "ppm": true, "autoRound": true}),
    );
    assert_eq!(ppm.nodes["a"].count.to_string(), "2");
    assert_eq!(ppm.nodes["a"].clock.to_string(), "75");
}

#[test]
fn costs_and_power_of_blueprints_in_blueprints() {
    let plan = plan(
        vec![
            node(
                "outer",
                json!([0, 0]),
                json!({"blueprint": true, "limit": "2"}),
            ),
            node(
                "inner",
                json!([0, 0]),
                json!({"blueprint": true, "limit": "3", "parent": "outer"}),
            ),
            node(
                "ingot",
                json!("Ingot"),
                json!({"limit": "3/2", "parent": "inner"}),
            ),
            node("loose", json!("Ingot"), json!({"limit": "1/2"})),
        ],
        &[],
    );
    let summary = all(&plan);
    // 2 × 3 × 2 in the blueprints and 1 beside them, at 5 plates each.
    assert_eq!(costs(&summary), "65 Plate");
    // 9 machines in the blueprints and a half beside them; 3.5 stand still.
    assert_eq!(summary.power.used_average, "767/20");
    assert_eq!(summary.power.used_max, "52");
    let row = &summary.machines[0];
    assert_eq!(row.count.to_string(), "19/2");
    assert_eq!(row.built.to_string(), "13");
    // A node's own numbers are those of one copy.
    assert_eq!(summary.nodes["ingot"].count.to_string(), "3/2");
    assert_eq!(summary.nodes["ingot"].cost[0].amount.to_string(), "10");
    let inside = add_up(&plan, SummaryScope::Outpost, Some("inner"), &[]);
    assert_eq!(costs(&inside), "60 Plate");
}

/// Ore from a miner into a storage, which feeds an outpost and a burner. In the
/// outpost a splurger feeds a smelter and nothing else; its ingots go out to a
/// blueprint of plates that a sink takes, and to rods in an inner outpost.
fn factory() -> Plan {
    let mut nodes = vec![
        node("miner", json!("Ore"), json!({"limit": "120"})),
        node(
            "store",
            json!({"type": "storage", "mode": "partiallyFull"}),
            json!({}),
        ),
        node("burn", json!("Burn"), json!({"limit": "1"})),
        node("site", json!([1, 1]), json!({})),
        node("belt", json!("splurger"), json!({"parent": "site"})),
        node(
            "ingot",
            json!("Ingot"),
            json!({"parent": "site", "limit": "2"}),
        ),
        node("deep", json!([1, 0]), json!({"parent": "site"})),
        node("rod", json!("Rod"), json!({"parent": "deep", "limit": "1"})),
        node(
            "print",
            json!([1, 1]),
            json!({"blueprint": true, "limit": "3"}),
        ),
        node(
            "plate",
            json!("Plate"),
            json!({"parent": "print", "limit": "1/2"}),
        ),
        node("sink", json!("sink"), json!({})),
    ];
    // A smelter with nothing connected: an open input and output.
    nodes.push(node("spare", json!("Ingot"), json!({"limit": "1"})));
    plan(
        nodes,
        &[
            "miner:0 store:0",
            "store:0 burn:0",
            "store:0 site:0",
            "@site:0 belt:0",
            "belt:0 ingot:0",
            "ingot:0 @site:0",
            "ingot:0 deep:0",
            "@deep:0 rod:0",
            "site:0 print:0",
            "@print:0 plate:0",
            "plate:0 @print:0",
            "print:0 sink:0",
        ],
    )
}

/// The parts of the lines, as the calculation takes them from the canvas.
fn with_parts(mut plan: Plan) -> Plan {
    for connection in &mut plan.connections {
        let from = connection.from.node.as_str();
        let to = connection.to.node.as_str();
        connection.part = match (from, to) {
            ("ingot", _) | ("site", "print") | ("print", "plate") | ("deep", "rod") => "Ingot",
            ("plate", _) | ("print", "sink") => "Plate",
            _ => "Ore",
        }
        .into();
    }
    plan
}

#[test]
fn every_part_adds_up_in_every_scope() {
    let plan = with_parts(factory());
    let summary = all(&plan);
    // The blueprint takes 45 ingots a minute and the rods 15, of the 60 made;
    // the spare smelter has 30 open on both sides.
    assert_eq!(
        parts(&summary),
        [
            "Ingot: produced=90 consumed=60 unused=30",
            "Ore: mined=120 unmade=30 consumed=105 into_storage=45",
            "Plate: produced=30 sunk=30",
            "Rod: produced=15 unused=15",
        ]
    );
    balanced(&summary);
    assert_eq!(summary.points.to_string(), "180");
    assert_eq!(summary.nodes["plate"].input_points.to_string(), "30");
    assert_eq!(summary.nodes["plate"].output_points.to_string(), "60");
    assert_eq!(summary.unknown, 0);
    let ore = &summary.parts[1];
    let nodes: Vec<_> = ore.nodes.iter().map(String::as_str).collect();
    assert_eq!(nodes, ["burn", "ingot", "miner", "spare"]);

    let top = add_up(&plan, SummaryScope::Outpost, None, &[]);
    balanced(&top);
    assert_eq!(
        parts(&top)[1],
        "Ore: mined=120 unmade=30 consumed=45 outgoing=60 into_storage=45"
    );

    let site = add_up(&plan, SummaryScope::Outpost, Some("site"), &[]);
    balanced(&site);
    assert_eq!(
        parts(&site),
        [
            "Ingot: produced=60 outgoing=60",
            "Ore: incoming=60 consumed=60",
        ]
    );
    let below = add_up(&plan, SummaryScope::OutpostBelow, Some("site"), &[]);
    balanced(&below);
    assert_eq!(
        parts(&below),
        [
            "Ingot: produced=60 consumed=15 outgoing=45",
            "Ore: incoming=60 consumed=60",
            "Rod: produced=15 unused=15",
        ]
    );
    // Inside the blueprint: all three copies.
    let print = add_up(&plan, SummaryScope::Outpost, Some("print"), &[]);
    balanced(&print);
    assert_eq!(
        parts(&print),
        [
            "Ingot: incoming=45 consumed=45",
            "Plate: produced=30 outgoing=30",
        ]
    );

    let selected = add_up(
        &plan,
        SummaryScope::Selected,
        None,
        &["site", "sink", "burn"],
    );
    balanced(&selected);
    assert_eq!(
        parts(&selected),
        ["Ore: incoming=15 consumed=15", "Plate: incoming=30 sunk=30",]
    );
    let deep = add_up(&plan, SummaryScope::SelectedBelow, None, &["site", "sink"]);
    balanced(&deep);
    assert_eq!(
        parts(&deep),
        [
            "Ingot: produced=60 consumed=15 outgoing=45",
            "Ore: incoming=60 consumed=60",
            "Plate: incoming=30 sunk=30",
            "Rod: produced=15 unused=15",
        ]
    );
    for level in ["site", "deep", "print"] {
        for scope in [SummaryScope::Outpost, SummaryScope::OutpostBelow] {
            balanced(&add_up(&plan, scope, Some(level), &[]));
        }
    }
    for node in &plan.nodes {
        for scope in [SummaryScope::Selected, SummaryScope::SelectedBelow] {
            let level = node.parent.as_deref();
            balanced(&add_up(&plan, scope, level, &[&node.id]));
        }
    }
}

#[test]
fn counts_sinks_and_storage() {
    let plan = with_parts(plan(
        vec![
            node("miner", json!("Ore"), json!({"limit": "90"})),
            node("sink", json!("sink"), json!({})),
            node(
                "store",
                json!({"type": "storage", "mode": "partiallyFull"}),
                json!({}),
            ),
            node("burn", json!("Burn"), json!({"limit": "2"})),
        ],
        &["miner:0 sink:0", "store:0 burn:0"],
    ));
    let summary = all(&plan);
    assert_eq!(
        parts(&summary),
        ["Ore: mined=90 from_storage=30 consumed=30 sunk=90"]
    );
    balanced(&summary);
    // One and a half sinks of 60 a minute; a storage is no machine to build.
    assert_eq!(summary.nodes["sink"].count.to_string(), "3/2");
    assert_eq!(summary.power.used_average, "263/5");
    assert_eq!(costs(&summary), "68 Rod, 20 Plate");
    assert_eq!(summary.machines.len(), 3);
}

#[test]
fn a_sink_gets_nothing_from_a_connection_that_does_not_fit() {
    let mut plan = with_parts(plan(
        vec![
            node("miner", json!("Ore"), json!({"limit": "90"})),
            node("sink", json!("sink"), json!({"limit": "1"})),
        ],
        &["miner:0 sink:0"],
    ));
    assert_eq!(parts(&all(&plan)).len(), 1);
    assert_ne!(all(&plan).points.to_string(), "0");
    // The recipe made this when the factory was saved.
    plan.connections[0].part = "Rod".into();
    let summary = all(&plan);
    assert_eq!(parts(&summary), ["Ore: mined=90 unused=90"]);
    assert_eq!(summary.points.to_string(), "0");
    assert_eq!(summary.nodes["sink"].input_points.to_string(), "0");
}

#[test]
fn leaves_out_what_has_no_number() {
    let summary = all(&plan(
        vec![
            node("a", json!("Ingot"), json!({})),
            node("b", json!("Gone"), json!({"limit": "1"})),
        ],
        &[],
    ));
    assert_eq!(summary.unknown, 2);
    assert!(summary.nodes.is_empty() && summary.machines.is_empty());
}

#[test]
fn an_outpost_port_is_open_on_the_face_that_is_not_used() {
    let plan = with_parts(plan(
        vec![
            node("o", json!([1, 1]), json!({})),
            node("rod", json!("Rod"), json!({"parent": "o", "limit": "1"})),
            node("miner", json!("Ore"), json!({"limit": "10"})),
            node(
                "store",
                json!({"type": "storage", "mode": "partiallyFull"}),
                json!({}),
            ),
            node("burn", json!("Burn"), json!({"limit": "1"})),
        ],
        &[
            "@o:0 rod:0",
            "rod:0 @o:0",
            "miner:0 store:0",
            "store:0 burn:0",
        ],
    ));
    let mut plan = plan;
    plan.connections[0].part = "Ingot".into();
    plan.connections[1].part = "Rod".into();
    let summary = all(&plan);
    assert_eq!(
        parts(&summary),
        [
            "Ingot: unmade=15 consumed=15",
            "Ore: mined=10 from_storage=5 consumed=15",
            "Rod: produced=15 unused=15",
        ]
    );
    balanced(&summary);
}
