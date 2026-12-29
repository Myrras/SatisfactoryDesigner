use std::sync::atomic::AtomicBool;

use designer_core::calc::{calculate, IssueKind};
use designer_core::optimise::{catalogue, optimise, Design, Need, OptimiseError, Outcome, Request};
use designer_core::plan::NodeKind;
use designer_core::settings::Solver;
use designer_core::{Amount, GameData};
use num_rational::BigRational;
use serde_json::{json, Value};

const GAME: &str = include_str!("../../../game/game_data.json");

fn request(change: Value) -> Request {
    let mut request = json!({
        "products": [], "available": null, "elsewhere": [], "avoid": [], "alternates": [],
        "maxTier": null, "clock": "100", "round": null, "blueprint": false, "multipliers": null,
    });
    let fields = change.as_object().unwrap().clone();
    request.as_object_mut().unwrap().extend(fields);
    serde_json::from_value(request).unwrap()
}

fn ask(change: Value) -> Outcome {
    let data = GameData::from_json(GAME).unwrap();
    optimise(&request(change), &data, &AtomicBool::new(false)).unwrap()
}

fn entries(list: &[(&str, &str)]) -> Value {
    list.iter()
        .map(|(part, rate)| json!({"part": part, "perMinute": rate}))
        .collect()
}

fn designs(change: Value) -> Vec<Design> {
    match ask(change) {
        Outcome::Designs { designs } => designs,
        other => panic!("{other:?}"),
    }
}

fn amount(text: &str) -> Amount {
    serde_json::from_value(json!(text)).unwrap()
}

/// The amounts of the first product and of a resource, which is 0 if it is not used.
fn made(design: &Design) -> String {
    design.products[0].per_minute.to_string()
}

fn used(design: &Design, part: &str) -> String {
    let found = design.supplied.iter().find(|s| s.part == part);
    found.map_or("0".to_owned(), |s| s.per_minute.to_string())
}

fn watt(design: &Design) -> f64 {
    // A fraction or a decimal.
    let (n, d) = design.power.split_once('/').unwrap_or((&design.power, "1"));
    n.parse::<f64>().unwrap() / d.parse::<f64>().unwrap()
}

/// The factory on the canvas does what the design says: the ordinary calculation finds
/// nothing wrong, and as much comes out.
fn check(design: &Design) {
    let data = GameData::from_json(GAME).unwrap();
    let cancel = AtomicBool::new(false);
    let result = calculate(&design.plan, &data, Solver::Full, &cancel).unwrap();
    assert!(result.issues.is_empty(), "{:?}", result.issues);
    for (i, product) in design.products.iter().enumerate() {
        let port = &result.ports[&format!("outpost:out:{i}")];
        assert_eq!(port.as_ref(), Some(&product.per_minute), "{}", product.part);
    }
    for (i, left) in design.left.iter().enumerate() {
        let port = &result.ports[&format!("outpost:out:{}", design.products.len() + i)];
        assert_eq!(port.as_ref(), Some(&left.per_minute), "{}", left.part);
    }
    let whole: BigRational = design.recipes.iter().map(|r| &r.count.0).sum();
    assert_eq!(design.machines.0, whole);
    let slowest = amount("1").0;
    assert!(design.recipes.iter().all(|r| r.clock.0 >= slowest));
}

#[test]
fn makes_a_steel_outpost() {
    let products = entries(&[
        ("Steel Beam", "60"),
        ("Steel Pipe", "30"),
        ("Encased Industrial Beam", "6"),
    ]);
    let standard = designs(json!({"products": products}));
    assert_eq!(standard.len(), 3);
    for design in &standard {
        check(design);
        assert_eq!(used(design, "Iron Ore"), "357");
        assert_eq!(used(design, "Coal"), "357");
        assert_eq!(used(design, "Limestone"), "108");
        assert_eq!(design.machines, amount("20"));
        assert!(design.left.is_empty());
        assert!(design.recipes.iter().all(|r| !r.alternate));
        assert!(design.cost.iter().any(|c| c.part == "Concrete"));
        assert!(watt(design) > 0.0);
    }
    let all = designs(json!({"products": products, "alternates": null}));
    all.iter().for_each(check);
    // Each is the best at its own goal, and better than without alternates.
    let [resources, machines, power] = &all[..] else {
        panic!("one for each goal")
    };
    assert!(machines.machines.0 < resources.machines.0);
    assert!(machines.machines.0 < standard[0].machines.0);
    assert!(watt(power) < watt(machines) && watt(power) < watt(resources));
    assert!(watt(power) < watt(&standard[0]));
}

#[test]
fn follows_other_game_data() {
    let mut data = GameData::from_json(GAME).unwrap();
    let rod = data.recipes.iter_mut().find(|r| r.name == "Iron Rod");
    let input = rod
        .unwrap()
        .parts
        .iter_mut()
        .find(|p| p.part == "Iron Ingot");
    input.unwrap().part = "Copper Ingot".to_owned();

    let cancel = AtomicBool::new(false);
    let change = json!({"products": entries(&[("Iron Rod", "15")])});
    let old = designs(change.clone()).remove(0);
    let Outcome::Designs { designs } = optimise(&request(change), &data, &cancel).unwrap() else {
        panic!("a rod can be made")
    };
    assert_eq!(used(&designs[0], "Copper Ore"), "15");
    let issues = |design: &Design| {
        let result = calculate(&design.plan, &data, Solver::Full, &cancel).unwrap();
        result.issues
    };
    assert!(issues(&designs[0]).is_empty());
    // A design from before is a factory like any other: what no longer fits is marked.
    let wrong = issues(&old);
    assert!(
        wrong.iter().any(|i| i.kind == IssueKind::WrongPart),
        "{wrong:?}"
    );
}

#[test]
fn uses_only_unlocked_alternates() {
    let change = |alternates| json!({"products": entries(&[("Iron Ingot", "65")]), "alternates": alternates});
    let resources = |alternates| designs(change(alternates)).remove(0);
    let without = resources(json!([]));
    assert_eq!(used(&without, "Iron Ore"), "65");
    let pure = resources(json!(["Pure Iron Ingot"]));
    check(&pure);
    assert_eq!(used(&pure, "Iron Ore"), "35");
    assert_eq!(pure.recipes[0].recipe, "Pure Iron Ingot");
    assert!(pure.recipes[0].alternate);
}

#[test]
fn uses_a_by_product_again_before_new_water() {
    let aluminium = json!({"products": entries(&[("Aluminum Ingot", "60")])});
    for design in designs(aluminium) {
        check(&design);
        // Water left over would stop the factory: nothing sinks it.
        assert!(design.left.iter().all(|extra| !extra.fluid));
        let refineries = design.recipes.iter().filter(|r| r.machine == "Refinery");
        assert_eq!(refineries.count(), 2);
    }
}

#[test]
fn makes_as_much_as_there_is() {
    let request = json!({
        "products": entries(&[("Iron Plate", "2"), ("Iron Rod", "1")]),
        "available": entries(&[("Iron Ore", "100"), ("Water", "")]),
    });
    // 2 plates take 3 ore and a rod takes 1.
    for design in designs(request) {
        check(&design);
        assert_eq!(made(&design), "50");
        assert_eq!(design.products[1].per_minute, amount("25"));
        assert_eq!(used(&design, "Iron Ore"), "100");
    }
    let endless = json!({
        "products": entries(&[("Iron Plate", "1")]),
        "available": entries(&[("Iron Ore", "")]),
    });
    assert!(matches!(ask(endless), Outcome::Unlimited));
}

#[test]
fn rounds_to_amounts_that_end() {
    let rounded = |ore: &str, decimals: u32, up: bool| {
        let request = json!({
            "products": entries(&[("Iron Plate", "1")]),
            "available": entries(&[("Iron Ore", ore)]),
            "round": {"decimals": decimals, "up": up},
        });
        let design = designs(request).remove(0);
        check(&design);
        (
            made(&design),
            used(&design, "Iron Ore"),
            design.supplied[0].over.to_string(),
        )
    };
    let text = |a: &str, b: &str, c: &str| (a.to_owned(), b.to_owned(), c.to_owned());
    // Half an ore makes 1/3 plate, which never ends.
    assert_eq!(rounded("1/2", 2, false), text("33/100", "99/200", "0"));
    assert_eq!(rounded("1/2", 2, true), text("17/50", "51/100", "1/100"));
    // This makes 2.25 already.
    for up in [false, true] {
        assert_eq!(rounded("27/8", 2, up), text("9/4", "27/8", "0"));
    }
    assert_eq!(rounded("27/8", 1, false).0, "11/5");
    assert_eq!(rounded("27/8", 0, true).0, "3");

    let nothing = json!({
        "products": entries(&[("Iron Plate", "1")]),
        "available": entries(&[("Iron Ore", "1/2")]),
        "round": {"decimals": 0, "up": false},
    });
    let Outcome::Nothing { least } = ask(nothing) else {
        panic!("a third is less than one")
    };
    assert_eq!(least, [amount("1")]);
}

#[test]
fn takes_no_more_than_needed_beyond_what_there_is() {
    let request = json!({
        "products": entries(&[("Iron Rod", "1")]),
        "available": entries(&[("Iron Ore", "100"), ("Coal", "100"), ("Water", "")]),
        "alternates": null,
        "round": {"decimals": 1, "up": true},
    });
    let over: Vec<Vec<(String, String)>> = designs(request)
        .iter()
        .map(|design| {
            check(design);
            let over = design.supplied.iter().filter(|s| s.over != amount("0"));
            assert!(
                over.clone().all(|s| s.over.0 < amount("1").0),
                "{:?}",
                design.supplied
            );
            over.map(|s| (s.part.clone(), s.over.to_string())).collect()
        })
        .collect();
    assert!(!over[0].is_empty());
    assert!(over.iter().all(|other| *other == over[0]), "{over:?}");
}

#[test]
fn leaves_a_product_over_if_that_takes_less() {
    // Making scrap gives far more silica than this.
    let products = entries(&[("Aluminum Scrap", "60"), ("Silica", "1")]);
    let all = designs(json!({"products": products, "avoid": ["SAM"]}));
    assert_eq!(used(&all[0], "Bauxite"), "40");
    for design in &all {
        check(design);
        assert_eq!(design.products[1].per_minute, amount("1"));
    }
    let left = all[0].left.iter().find(|left| left.part == "Silica");
    assert_eq!(left.unwrap().per_minute, amount("47/3"));
}

#[test]
fn a_higher_clock_speed_does_not_raise_the_least_power() {
    let least = |clock: &str| {
        let products = entries(&[("Steel Beam", "60"), ("Iron Plate", "50")]);
        let all = designs(json!({"products": products, "clock": clock}));
        all.iter().for_each(check);
        (watt(&all[2]), all[1].machines.clone())
    };
    let (normal, fast) = (least("100"), least("250"));
    assert!(fast.0 <= normal.0);
    assert!(fast.1 .0 < normal.1 .0);
}

#[test]
fn counts_the_power_of_machines_that_stand_still() {
    for (part, rate) in [
        ("Screw", "1"),
        ("Iron Plate", "1/10"),
        ("Steel Pipe", "1/2"),
    ] {
        for alternates in [json!([]), Value::Null] {
            let products = entries(&[(part, rate)]);
            let all = designs(json!({"products": products, "alternates": alternates}));
            all.iter().for_each(check);
            // A little slack: some of the factors are no fractions.
            let least = watt(&all[2]) - 1e-6;
            let watts: Vec<f64> = all.iter().map(watt).collect();
            assert!(
                watts.iter().all(|other| least <= *other),
                "{part}: {watts:?}"
            );
        }
    }
}

#[test]
fn no_machine_is_slower_than_the_game_allows() {
    let design = designs(json!({"products": entries(&[("Iron Plate", "1/10")])})).remove(0);
    check(&design);
    assert_eq!(design.machines, amount("2"));
    assert!(design.recipes.iter().all(|r| r.clock == amount("1")));
}

#[test]
fn rounds_all_products_together() {
    let round = |up: bool| {
        let request = json!({
            "products": entries(&[("Iron Plate", "10/3"), ("Iron Rod", "5/2")]),
            "round": {"decimals": 1, "up": up},
        });
        let design = designs(request).remove(0);
        check(&design);
        (made(&design), design.products[1].per_minute.to_string())
    };
    // 4 to 3 is the proportion, so the steps are 0.4 and 0.3.
    assert_eq!(round(false), ("16/5".to_owned(), "12/5".to_owned()));
    assert_eq!(round(true), ("18/5".to_owned(), "27/10".to_owned()));
}

#[test]
fn does_without_what_is_avoided() {
    let products = entries(&[("Rubber", "20")]);
    let Outcome::Impossible { part, needs } =
        ask(json!({"products": products, "avoid": ["Crude Oil"], "alternates": null}))
    else {
        panic!("rubber is made of oil")
    };
    assert_eq!(part, "Rubber");
    assert_eq!(needs, [Need::Avoided("Crude Oil".to_owned())]);

    let products = entries(&[("Copper Sheet", "10")]);
    let all = designs(json!({"products": products, "avoid": ["Water"], "alternates": null}));
    for design in all {
        check(&design);
        assert_eq!(used(&design, "Water"), "0");
    }
}

#[test]
fn takes_parts_from_elsewhere_up_to_their_limit() {
    let request = |limit: &str| {
        json!({
            "products": entries(&[("Iron Plate", "20")]),
            "elsewhere": entries(&[("Iron Ingot", limit)]),
        })
    };
    let all = &designs(request(""))[0];
    check(all);
    assert_eq!(
        (used(all, "Iron Ingot"), used(all, "Iron Ore")),
        ("30".into(), "0".into())
    );
    assert!(!all.supplied[0].raw);
    let some = &designs(request("10"))[0];
    check(some);
    assert_eq!(
        (used(some, "Iron Ingot"), used(some, "Iron Ore")),
        ("10".into(), "20".into())
    );
}

#[test]
fn keeps_to_the_tier_and_the_clock_speed() {
    let motor = |tier: Value| json!({"products": entries(&[("Motor", "5")]), "maxTier": tier});
    let Outcome::Impossible { needs, .. } = ask(motor(json!(2))) else {
        panic!("a motor is of a later tier")
    };
    assert!(!needs.is_empty() && needs.iter().all(|n| matches!(n, Need::Tier(_))));
    check(&designs(motor(json!(5)))[0]);

    let plates = |clock: &str| {
        let request = json!({"products": entries(&[("Iron Plate", "60")]), "clock": clock});
        let design = designs(request).remove(0);
        check(&design);
        let plate = design
            .recipes
            .iter()
            .find(|r| r.recipe == "Iron Plate")
            .unwrap();
        (plate.count.to_string(), plate.clock.to_string())
    };
    assert_eq!(plates("100"), ("3".into(), "100".into()));
    assert_eq!(plates("250"), ("2".into(), "150".into()));
    assert_eq!(plates("75"), ("4".into(), "75".into()));
}

#[test]
fn says_what_is_missing() {
    let short = json!({
        "products": entries(&[("Iron Plate", "20")]),
        "elsewhere": entries(&[("Iron Ingot", "15")]),
        "avoid": ["Iron Ore"],
    });
    let Outcome::Short { percent, parts } = ask(short) else {
        panic!("half of the ingots are there")
    };
    assert_eq!(
        (percent, &parts[..]),
        (amount("50"), &["Iron Ingot".to_owned()][..])
    );

    let need = |change| match ask(change) {
        Outcome::Impossible { needs, .. } => needs,
        other => panic!("{other:?}"),
    };
    let no_coal = json!({
        "products": entries(&[("Steel Beam", "1")]),
        "available": entries(&[("Iron Ore", "60")]),
    });
    assert_eq!(need(no_coal), [Need::Resource("Coal".into())]);
    // None of it is the same as not on the list.
    let none = json!({
        "products": entries(&[("Iron Plate", "1")]),
        "available": entries(&[("Iron Ore", "0"), ("Coal", "5")]),
    });
    assert_eq!(need(none), [Need::Resource("Iron Ore".into())]);
    // Not what the least round amount is, if there can be none at all.
    let round = json!({
        "products": entries(&[("Rubber", "1/2")]),
        "avoid": ["Crude Oil"],
        "round": {"decimals": 0, "up": false},
    });
    assert_eq!(need(round), [Need::Avoided("Crude Oil".into())]);
    let waste = json!({"products": entries(&[("Non-Fissile Uranium", "1")])});
    assert_eq!(need(waste), [Need::Supply("Uranium Waste".into())]);
    let locked = json!({"products": entries(&[("Compacted Coal", "1")])});
    assert_eq!(need(locked), [Need::Alternate("Compacted Coal".into())]);
}

#[test]
fn places_an_outpost_or_a_blueprint() {
    for blueprint in [false, true] {
        let request = json!({"products": entries(&[("Screw", "80")]), "blueprint": blueprint});
        let design = &designs(request)[0];
        check(design);
        let plan = &design.plan;
        let outpost = &plan.nodes[0];
        assert!(matches!(outpost.kind, NodeKind::Outpost { blueprint: b, .. } if b == blueprint));
        assert!(plan.nodes[1..]
            .iter()
            .all(|n| n.parent.as_deref() == Some("outpost")));
    }
}

#[test]
fn refuses_what_makes_no_sense_and_can_be_cancelled() {
    let data = GameData::from_json(GAME).unwrap();
    let run = |change: Value, cancelled: bool| {
        optimise(&request(change), &data, &AtomicBool::new(cancelled)).unwrap_err()
    };
    let plate = entries(&[("Iron Plate", "1")]);
    for wrong in [
        json!({}),
        json!({"products": entries(&[("Iron Plate", "")])}),
        json!({"products": entries(&[("Iron Plate", "0")])}),
        json!({"products": entries(&[("Iron Plate", "-1")])}),
        json!({"products": entries(&[("Nonsense", "1")])}),
        json!({"products": entries(&[("Iron Plate", "1"), ("Iron Plate", "2")])}),
        json!({"products": entries(&[("Iron Ore", "1")])}),
        json!({"products": plate, "elsewhere": plate}),
        json!({"products": plate, "clock": "0"}),
        json!({"products": plate, "clock": "0.9"}),
        json!({"products": plate, "clock": "251"}),
        json!({"products": plate, "round": {"decimals": 11, "up": true}}),
    ] {
        assert!(matches!(run(wrong, false), OptimiseError::Invalid(_)));
    }
    let cancelled = run(json!({"products": plate}), true);
    assert!(matches!(cancelled, OptimiseError::Cancelled));
}

#[test]
fn the_catalogue_has_what_can_be_asked() {
    let catalogue = catalogue(&GameData::from_json(GAME).unwrap());
    let has = |list: &[String], part: &str| list.iter().any(|p| p == part);
    assert!(has(&catalogue.products, "Steel Beam") && !has(&catalogue.products, "Iron Ore"));
    assert!(has(&catalogue.raw, "Water") && !has(&catalogue.raw, "Steel Beam"));
    assert_eq!(catalogue.tier, 9);
}

/// Every part with and without alternates. Takes minutes, so run it by hand:
/// `cargo test -p designer-core --release --test optimise -- --ignored`
#[test]
#[ignore = "takes minutes"]
fn every_part_gets_a_factory_that_works() {
    let data = GameData::from_json(GAME).unwrap();
    for part in catalogue(&data).products {
        for alternates in [json!([]), json!(null)] {
            let request = json!({"products": entries(&[(&part, "7")]), "alternates": alternates});
            match ask(request) {
                Outcome::Designs { designs } => designs.iter().for_each(check),
                Outcome::Impossible { needs, .. } => assert!(!needs.is_empty(), "{part}"),
                other => panic!("{part}: {other:?}"),
            }
        }
    }
}
