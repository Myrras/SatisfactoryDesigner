use std::sync::atomic::AtomicBool;

use designer_core::calc::{calculate, Issue, IssueKind};
use designer_core::import::{import, Code, Imported};
use designer_core::plan::{NodeKind, PlanError, PlanNode, Point, PortRef, StorageMode};
use designer_core::settings::Solver;
use designer_core::GameData;
use serde_json::{json, Value};

/// What the rules need: a multi-machine, a machine that takes somersloops, two
/// inputs and two outputs.
fn data() -> GameData {
    let machine = |name: &str| json!({ "name": name, "tier": "0", "cost": [] });
    let part = |name: &str| json!({ "name": name, "tier": "0", "sinkPoints": 1 });
    let recipe = |name: &str, machine: &str, parts: &[(&str, &str)]| {
        let parts: Vec<_> = parts
            .iter()
            .map(|(part, amount)| json!({ "part": part, "amount": amount }))
            .collect();
        json!({ "name": name, "machine": machine, "batchTime": "60", "tier": "0", "parts": parts })
    };
    let multi = |name: &str| {
        json!({ "name": name, "showPpm": true,
                "capacities": [{ "name": "Mk.1", "partsRatio": "60", "default": true }] })
    };
    let mut press = machine("Press");
    press["maxProductionShards"] = json!(2);
    press["productionShardMultiplier"] = json!("1/2");
    press["overclockPowerExponent"] = json!("1");
    let value = json!({
        "machines": [machine("Drill Mk.1"), machine("Drill Mk.3"), press,
                     machine("Storage Container"), machine("Industrial Storage Container")],
        "multiMachines": [
            { "name": "Drill", "showPpm": true, "defaultMax": "60", "machines": [
                { "name": "Drill Mk.1", "partsRatio": "60", "default": true },
                { "name": "Drill Mk.3", "partsRatio": "240" }], "capacities": [
                { "name": "Normal", "default": true },
                { "name": "Pure", "partsRatio": "2" }] },
            multi("AWESOME Sink"), multi("Dimensional Depot Uploader")],
        "parts": [part("Ore"), part("Plate"), part("Slag")],
        "recipes": [
            recipe("Ore", "Drill", &[("Ore", "1")]),
            recipe("Plate", "Press", &[("Ore", "-4"), ("Plate", "2"), ("Slag", "1")]),
            recipe("Gear", "Press", &[("Plate", "-4"), ("Slag", "-1"), ("Ore", "1")]),
        ],
    });
    GameData::from_json(&value.to_string()).unwrap()
}

fn read(file: &Value) -> Result<Imported, PlanError> {
    let data = data();
    let imported = import(file.to_string().as_bytes(), || Ok::<_, PlanError>(&data))?;
    // Whatever comes in, its connections carry the parts of the recipes.
    let never = AtomicBool::new(false);
    let result = calculate(&imported.plan, &data, Solver::Full, &never).unwrap();
    let wrong = |issue: &&Issue| issue.kind == IssueKind::WrongPart;
    assert_eq!(result.issues.iter().find(wrong), None, "{file}");
    Ok(imported)
}

fn sfmd(nodes: Value) -> Value {
    json!({ "Version": "1.0", "Data": nodes })
}

fn imported(nodes: Value) -> Imported {
    let imported = read(&sfmd(nodes)).unwrap();
    imported.plan.validate().unwrap();
    imported
}

fn node(name: &str, more: Value) -> Value {
    let mut node = json!({ "Name": name, "X": 100, "Y": 200 });
    node.as_object_mut()
        .unwrap()
        .extend(more.as_object().unwrap().clone());
    node
}

/// Connections as `from>to part`, a port as `node:port`, an inner one with `'`.
fn wires(imported: &Imported) -> Vec<String> {
    let port = |p: &PortRef| {
        let inside = if p.inside { "'" } else { "" };
        format!("{}:{}{inside}", p.node, p.port)
    };
    let connections = imported.plan.connections.iter();
    let mut wires: Vec<_> = connections
        .map(|c| format!("{}>{} {}", port(&c.from), port(&c.to), c.part))
        .collect();
    wires.sort();
    wires
}

fn remarks(imported: &Imported) -> Vec<(Code, &str, usize)> {
    let remarks = imported.remarks.iter();
    remarks
        .map(|r| (r.code, r.detail.as_str(), r.count))
        .collect()
}

#[test]
fn reads_recipes_and_every_shape_of_source() {
    let plan = imported(json!([
        node("Ore", json!({ "Inputs": {} })),
        node("Priority Splitter", json!({ "Inputs": [[[0, "Ore"]]] })),
        node(
            "Plate",
            json!({ "Inputs": { "Ore": [0, [0, [[1, 2], [3.5, -4]]], [1, 1], [1, 0, [[5, 6]]]] } })
        ),
        node("Gear", json!({ "Inputs": { "Slag": [2], "Plate": [2] } })),
    ]));
    assert_eq!(
        wires(&plan),
        [
            "0:0>1:0 Ore",
            "0:0>2:0 Ore",
            "0:0>2:0 Ore",
            "1:0>2:0 Ore",
            "1:1>2:0 Ore",
            "2:0>3:0 Plate",
            "2:1>3:1 Slag",
        ]
    );
    let waypoints: Vec<_> = plan
        .plan
        .connections
        .iter()
        .filter(|c| !c.waypoints.is_empty())
        .map(|c| c.waypoints.clone())
        .collect();
    assert_eq!(
        waypoints,
        [
            vec![Point { x: 1.0, y: 2.0 }, Point { x: 3.5, y: -4.0 }],
            vec![Point { x: 5.0, y: 6.0 }],
        ]
    );
    assert!(plan.remarks.is_empty(), "{:?}", plan.remarks);
}

#[test]
fn puts_the_ports_where_they_were() {
    let plan = imported(json!([
        node("Ore", json!({})),
        node("Gear", json!({})),
        node("Outpost", json!({ "Title": "Iron", "Inputs": [[]] })),
    ]));
    let at = |n: &PlanNode| (n.x, n.y);
    // One port: 92 wide would be two; its middle is 2 + 21 below the top.
    assert_eq!(at(&plan.plan.nodes[0]), (100.0 - 36.0, 200.0 - 18.0 - 23.0));
    // Two inputs: 24 apart, so 2 + 24 below the top is their middle.
    assert_eq!(at(&plan.plan.nodes[1]), (100.0 - 48.0, 200.0 - 18.0 - 26.0));
    // A title widens it.
    assert_eq!(at(&plan.plan.nodes[2]), (100.0 - 48.0, 200.0 - 18.0 - 23.0));
}

#[test]
fn reads_outposts_with_both_faces_of_their_ports() {
    let plan = imported(json!([
        node("Ore", json!({})),
        // 1: in from 0, one input passed through, one output.
        node(
            "Outpost",
            json!({ "Title": "A", "Inputs": [[[0, "Ore"]], []],
             "InteriorInputs": [[[3, "Plate"]], [[1, 0]]], "PanX": 1, "PanY": 2, "Zoom": 0.5 })
        ),
        node(
            "Outpost",
            json!({ "Title": "B", "Parent": 1, "Inputs": [[[1, 0]]] })
        ),
        node(
            "Plate",
            json!({ "Parent": 1, "Inputs": { "Ore": [[1, 0]] } })
        ),
        node("Storage Container", json!({ "Inputs": [[[1, 0]]] })),
    ]));
    assert_eq!(
        wires(&plan),
        [
            "0:0>1:0 Ore",
            "1:0'>2:0 Ore",
            "1:0'>3:0 Ore",
            "1:0'>1:1' Ore",
            "1:0>4:0 Plate",
            "3:0>1:0' Plate",
        ]
        .map(String::from)
        .into_iter()
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .collect::<Vec<_>>()
    );
    assert_eq!(
        plan.plan.nodes[1].kind,
        NodeKind::Outpost {
            title: "A".into(),
            blueprint: false,
            inputs: 2,
            outputs: 2
        }
    );
    assert_eq!(plan.plan.nodes[2].parent.as_deref(), Some("1"));
    assert!(plan.remarks.is_empty(), "{:?}", plan.remarks);
}

#[test]
fn gives_special_nodes_the_part_of_their_neighbours() {
    let plan = imported(json!([
        node("Priority Merger", json!({ "Inputs": [[[1, 0]], []] })),
        node("Priority Splitter", json!({ "Inputs": [[[2, "Ore"]]] })),
        node("Ore", json!({})),
        node("AWESOME Sink", json!({ "Inputs": [[[0, 0]]] })),
        node("Dimensional Depot", json!({ "Inputs": [[]] })),
    ]));
    assert_eq!(wires(&plan), ["0:0>3:0 Ore", "1:0>0:0 Ore", "2:0>1:0 Ore"]);
    assert_eq!(plan.plan.nodes[4].kind, NodeKind::Depot);
}

#[test]
fn takes_over_what_is_set_on_a_node() {
    let plan = imported(json!([
        node("Ore", json!({ "Machine": "Drill Mk.3", "Max": "300" })),
        node(
            "Ore",
            json!({ "Machine": "Drill Mk.1", "ShowPpm": false, "Max": "2 2/3" })
        ),
        node(
            "Plate",
            json!({ "ShowPpm": true, "Max": "4.5", "ProductionShards": 2 })
        ),
        node(
            "Storage Container",
            json!({ "Machine": "Industrial Storage Container", "ShowPpm": true })
        ),
        node("Dimensional Depot", json!({ "Max": "88/375" })),
        node("Priority Merger", json!({ "Title": "Merge" })),
        node("Outpost", json!({ "Title": "North" })),
        node("Ore", json!({ "Title": "" })),
    ]));
    let titles: Vec<_> = plan.plan.nodes[4..]
        .iter()
        .map(|n| n.title.as_deref())
        .collect();
    assert_eq!(titles, [None, Some("Merge"), None, None]);
    let set: Vec<_> = plan
        .plan
        .nodes
        .iter()
        .take(5)
        .map(|n| (n.machine.as_deref(), n.limit.as_str(), n.ppm, n.shards))
        .collect();
    assert_eq!(
        set,
        [
            (Some("Drill Mk.3"), "300", None, None),
            (None, "2 2/3", Some(false), None),
            (None, "4.5", Some(true), Some(2)),
            (Some("Industrial Storage Container"), "", None, None),
            (None, "88/375", None, None),
        ]
    );
    assert!(plan.remarks.is_empty(), "{:?}", plan.remarks);
}

#[test]
fn takes_over_clock_speed_auto_round_and_capacity() {
    let plan = imported(json!([
        node(
            "Plate",
            json!({ "ClockSpeed": "50", "ProductionShards": 1 })
        ),
        node("Plate", json!({ "ClockSpeed": "100", "AutoRound": false })),
        node("Plate", json!({ "AutoRound": true })),
        node(
            "Ore",
            json!({ "Machine": "Drill Mk.3", "Capacity": "Pure", "Max": "240" })
        ),
        node("Ore", json!({ "Capacity": "Normal" })),
        node(
            "Blueprint",
            json!({ "AutoRound": true, "Max": "2.5", "Title": "Rods" })
        ),
    ]));
    let nodes = plan.plan.nodes.iter();
    let set: Vec<_> = nodes
        .map(|n| (n.clock.as_deref(), n.auto_round, n.capacity.as_deref()))
        .collect();
    assert_eq!(
        set,
        [
            (Some("50"), None, None),
            (None, None, None),
            (None, Some(true), None),
            (None, None, Some("Pure")),
            (None, None, None),
            (None, Some(true), None),
        ]
    );
    assert_eq!(plan.plan.nodes[0].shards, Some(1));
    let blueprint = &plan.plan.nodes[5];
    assert_eq!(blueprint.limit, "2.5");
    assert!(
        matches!(&blueprint.kind, NodeKind::Outpost { title, blueprint: true, .. } if title == "Rods")
    );
    assert!(plan.remarks.is_empty(), "{:?}", plan.remarks);
}

#[test]
fn reads_splurgers_and_storage_modes() {
    let plan = imported(json!([
        node("Splurger", json!({ "Inputs": [[[2, "Ore"]]] })),
        node("Priority Splurger", json!({ "Inputs": [[], [[0, 0]]] })),
        node("Ore", json!({})),
        node("Storage Container", json!({ "Capacity": "Full" })),
        node("Storage Container", json!({ "Capacity": "Empty" })),
        node("Storage Container", json!({ "Capacity": "Partially Full" })),
    ]));
    let kinds: Vec<_> = plan.plan.nodes.iter().map(|n| n.kind.clone()).collect();
    let storage = |mode| NodeKind::Storage { mode };
    assert_eq!(
        [&kinds[..2], &kinds[3..]].concat(),
        [
            NodeKind::Splurger,
            NodeKind::PrioritySplurger,
            storage(StorageMode::Full),
            storage(StorageMode::Empty),
            storage(StorageMode::PartiallyFull),
        ]
    );
    assert_eq!(wires(&plan), ["0:0>1:1 Ore", "2:0>0:0 Ore"]);
    assert!(plan.remarks.is_empty(), "{:?}", plan.remarks);
}

#[test]
fn reports_clock_speeds_and_capacities_that_do_not_fit() {
    let plan = imported(json!([
        node("Plate", json!({ "ClockSpeed": "251", "Capacity": "Pure" })),
        node("Plate", json!({ "ClockSpeed": "0" })),
        node(
            "AWESOME Sink",
            json!({ "ClockSpeed": "50", "AutoRound": true })
        ),
        node("Storage Container", json!({ "Capacity": "Half" })),
    ]));
    use Code::NotCarriedOver;
    assert_eq!(
        remarks(&plan),
        [
            (NotCarriedOver, "AutoRound: true (AWESOME Sink)", 1),
            (NotCarriedOver, "Capacity: Half (Storage Container)", 1),
            (NotCarriedOver, "Capacity: Pure (Plate)", 1),
            (NotCarriedOver, "ClockSpeed: 0 (Plate)", 1),
            (NotCarriedOver, "ClockSpeed: 251 (Plate)", 1),
            (NotCarriedOver, "ClockSpeed: 50 (AWESOME Sink)", 1),
        ]
    );
    let nodes = &plan.plan.nodes;
    assert!(nodes
        .iter()
        .all(|n| n.clock.is_none() && n.capacity.is_none()));
}

#[test]
fn reports_what_it_cannot_carry_over() {
    let nodes = json!([
        node(
            "Ore",
            json!({ "Title": "North", "Machine": "Drill Mk.9", "Max": "lots", "Purity": 1 })
        ),
        node("Plate", json!({ "ProductionShards": 3, "Purity": 2 })),
        node(
            "Storage Container",
            json!({ "Max": "1", "ShowPpm": false, "Machine": "Barn" })
        ),
        node(
            "Gadget",
            json!({ "Inputs": { "Ore": [0], "Wire": [[3, "Cog"]] } })
        ),
        node(
            "Gizmo",
            json!({ "Inputs": [[[0, "Ore"]], [3]], "InteriorInputs": [[5]] })
        ),
        node("Sprocket", json!({ "Parent": 4, "InteriorThing": 1 })),
    ]);
    let file = json!({ "Version": "2.0", "Data": nodes, "PowerMultiplier": "2", "InputMultiplier": "1",
        "Zoom": 1.5, "PanX": 1, "PanY": 2, "Path": "2D", "Solver": "Full", "Language": "en-GB",
        "Outpost": 4, "UseBuildingGrid": true, "BuildingGridX": "10", "ConnectionGridY": "10",
        "Theme": "dark" });
    let plan = read(&file).unwrap();
    use Code::*;
    assert_eq!(
        remarks(&plan),
        [
            (UnknownNode, "Gadget", 1),
            (UnknownNode, "Sprocket", 1),
            (UnknownContainer, "Gizmo", 1),
            (UnknownKey, "InteriorThing", 1),
            (UnknownKey, "Purity", 2),
            (UnknownKey, "Theme", 1),
            (NotCarriedOver, "Machine: Barn", 1),
            (NotCarriedOver, "Machine: Drill Mk.9", 1),
            (NotCarriedOver, "Max: 1 (Storage Container)", 1),
            (NotCarriedOver, "Max: lots (Ore)", 1),
            (NotCarriedOver, "ProductionShards: 3 (Plate)", 1),
            (NotCarriedOver, "ShowPpm: false (Storage Container)", 1),
            (NotCarriedOver, "Version: \"2.0\"", 1),
        ]
    );
    assert_eq!(plan.plan.nodes[0].title.as_deref(), Some("North"));
    let multipliers = plan.plan.multipliers.as_ref().unwrap();
    assert_eq!(
        (multipliers.power.as_deref(), multipliers.input.as_deref()),
        (Some("2"), None)
    );
    // Unknown nodes keep their place and connections.
    assert_eq!(
        plan.plan.nodes[3].kind,
        NodeKind::Recipe {
            recipe: "Gadget".into()
        }
    );
    assert_eq!(
        wires(&plan),
        [
            "0:0>3:0 Ore",
            "0:0>4:0 Ore",
            "3:0>3:1 Wire",
            "3:0>4:1 Wire",
            "5:0>4:0' ",
        ]
    );
    assert!(
        matches!(&plan.plan.nodes[4].kind, NodeKind::Outpost { title, .. } if title == "Gizmo")
    );
}

#[test]
fn takes_over_the_multipliers() {
    let file = json!({ "Data": [], "InputMultiplier": "1.5", "PowerMultiplier": "1.0",
        "SpaceElevatorMultiplier": "often" });
    let plan = read(&file).unwrap();
    let multipliers = plan.plan.multipliers.clone().unwrap();
    assert_eq!(multipliers.input.as_deref(), Some("1.5"));
    assert_eq!(
        (multipliers.power, multipliers.space_elevator),
        (None, None)
    );
    assert_eq!(
        remarks(&plan),
        [(Code::NotCarriedOver, "SpaceElevatorMultiplier: often", 1)]
    );
    assert_eq!(imported(json!([])).plan.multipliers, None);
}

#[test]
fn leaves_out_connections_from_sources_that_do_not_exist() {
    let plan = imported(json!([
        node("Ore", json!({})),
        node("AWESOME Sink", json!({ "Inputs": [[[0, "Plate"]], [0]] })),
        node(
            "Plate",
            json!({ "Inputs": { "Ore": [1, [0, 0], [2, "Slag"], [3, 5], [3], 4], "Cheese": [0] } })
        ),
        node("Priority Splitter", json!({ "Inputs": [[0]] })),
        node("Ore", json!({ "Parent": 5 })),
        node("Outpost", json!({})),
    ]));
    assert_eq!(wires(&plan), ["0:0>3:0 Ore"]);
    let left_out: usize = remarks(&plan)
        .iter()
        .map(|&(code, _, count)| {
            assert_eq!(code, Code::Connection);
            count
        })
        .sum();
    assert_eq!(left_out, 9, "{:?}", plan.remarks);
}

#[test]
fn refuses_malformed_files() {
    let one = |more: Value| sfmd(json!([node("Ore", more)]));
    let source = |source: Value| {
        sfmd(json!([node(
            "Plate",
            json!({ "Inputs": { "Ore": [source] } })
        )]))
    };
    for file in [
        json!({ "Data": 1 }),
        sfmd(json!([1])),
        sfmd(json!([{ "X": 0, "Y": 0 }])),
        sfmd(json!([{ "Name": "Ore", "Y": 0 }])),
        sfmd(json!([{ "Name": 1, "X": 0, "Y": 0 }])),
        one(json!({ "X": "0" })),
        one(json!({ "X": 1e300 })),
        one(json!({ "Max": 5 })),
        one(json!({ "ShowPpm": "yes" })),
        one(json!({ "ClockSpeed": 50 })),
        one(json!({ "AutoRound": "yes" })),
        one(json!({ "Capacity": 1 })),
        one(json!({ "Machine": null })),
        one(json!({ "ProductionShards": -1 })),
        one(json!({ "Parent": -1 })),
        one(json!({ "Parent": 1 })),
        one(json!({ "Parent": 0 })),
        one(json!({ "Inputs": 1 })),
        one(json!({ "Inputs": [] })),
        sfmd(json!([node("AWESOME Sink", json!({ "Inputs": {} }))])),
        sfmd(json!([node("AWESOME Sink", json!({ "Inputs": [1] }))])),
        sfmd(json!([
            node("Outpost", json!({ "Parent": 1 })),
            node("Outpost", json!({ "Parent": 0 }))
        ])),
        sfmd(json!([node("Outpost", json!({ "InteriorInputs": 1 }))])),
        sfmd(json!([
            node("Ore", json!({})),
            node("Ore", json!({ "Parent": 0 }))
        ])),
        source(json!(1)),
        source(json!(18446744073709551615_u64)),
        source(json!(-1)),
        source(json!(0.5)),
        source(json!("0")),
        source(json!([])),
        source(json!([0, "Ore", 1])),
        source(json!([0, [[1, 2]], 1])),
        source(json!([0, [[1]]])),
        source(json!([0, [["1", 2]]])),
        source(json!([0, [[1, 1e300]]])),
        source(json!([0, -1])),
        json!({ "Data": [], "PowerMultiplier": 1 }),
    ] {
        assert!(matches!(read(&file), Err(PlanError::Sfmd(_))), "{file}");
    }
    let deep = format!(
        r#"{{"Data":{}{}}}"#,
        "[".repeat(100_000),
        "]".repeat(100_000)
    );
    let huge = r#"{"Data":[{"Name":"Ore","X":1e999,"Y":0}]}"#;
    for text in [deep.as_str(), huge, "{", ""] {
        let none = || Err::<&GameData, _>(PlanError::Invalid("no data".into()));
        assert!(import(text.as_bytes(), none).is_err());
    }
}

#[test]
fn reads_our_own_files_without_game_data() {
    let none = || Err::<&GameData, _>(PlanError::Invalid("no data".into()));
    let ours = r#"{"format":"satisfactory-designer","version":1,"nodes":[],"connections":[]}"#;
    let older = r#"{"version":1,"nodes":[],"connections":[]}"#;
    for text in [ours, older] {
        let imported = import(text.as_bytes(), none).unwrap();
        assert!(imported.remarks.is_empty() && imported.plan.nodes.is_empty());
    }
    let other = ours.replace("satisfactory-designer", "something-else");
    let error = import(other.as_bytes(), none).unwrap_err();
    assert!(matches!(error, PlanError::UnknownFormat(_)), "{error}");
    assert!(error.to_string().contains("something-else"));
}
