use std::sync::atomic::AtomicBool;

use designer_core::calc::{calculate, IssueKind};
use designer_core::optimise::{
    catalogue, optimise, Design, Fix, Need, OptimiseError, Outcome, Request,
};
use designer_core::plan::NodeKind;
use designer_core::settings::Solver;
use designer_core::{Amount, GameData};
use num_rational::BigRational;
use serde_json::{json, Value};

const GAME: &str = include_str!("../../../game/game_data.json");

fn request(change: Value) -> Request {
    let mut request = json!({
        "products": [], "available": null, "others": false, "elsewhere": [], "avoid": [], "alternates": [],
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

fn endless_of(change: Value) -> Vec<String> {
    match ask(change) {
        Outcome::Unlimited { parts } => parts,
        other => panic!("{other:?}"),
    }
}

/// What has to change, with the amounts per minute. Doing so works, with that result.
fn fixed(change: Value) -> Vec<(Need, Option<String>)> {
    let (Outcome::Impossible { fix, .. } | Outcome::Short { fix, .. }) = ask(change.clone()) else {
        panic!("this should not be possible")
    };
    let Fix { changes, makes } = fix.expect("something helps");
    let list = |value: &Value| value.as_array().cloned().unwrap_or_default();
    let mut next = change;
    for change in &changes {
        let entry = |part: &str| {
            let limit = change.per_minute.as_ref().unwrap().to_string();
            json!({"part": part, "perMinute": limit})
        };
        let (field, part) = match &change.need {
            Need::Supply(part) => ("elsewhere", part),
            Need::Resource(part) => ("available", part),
            Need::Avoided(part) => {
                let mut avoid = list(&next["avoid"]);
                avoid.retain(|p| p != part);
                next["avoid"] = json!(avoid);
                continue;
            }
            Need::Alternate(name) => {
                let mut all = list(&next["alternates"]);
                all.push(json!(name));
                next["alternates"] = json!(all);
                continue;
            }
            Need::Tier(tier) => {
                next["maxTier"] = json!(tier);
                continue;
            }
        };
        let mut all = list(&next[field]);
        all.retain(|e| e["part"] != json!(part));
        all.push(entry(part));
        next[field] = json!(all);
    }
    for design in designs(next) {
        check(&design);
        let made = |all: &[designer_core::PartRate]| -> Vec<String> {
            let rates = all.iter().map(|p| format!("{} {}", p.part, p.per_minute));
            rates.collect()
        };
        assert_eq!(made(&design.products), made(&makes));
    }
    let rate = |rate: Option<Amount>| rate.map(|r| r.to_string());
    let changes = changes.into_iter();
    changes.map(|c| (c.need, rate(c.per_minute))).collect()
}

fn resource(part: &str, rate: &str) -> (Need, Option<String>) {
    (Need::Resource(part.into()), Some(rate.into()))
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
    // Power goes over no belt.
    let sent = design
        .products
        .iter()
        .filter(|p| !p.part.starts_with("power"));
    for (i, product) in sent.clone().enumerate() {
        let port = &result.ports[&format!("outpost:out:{i}")];
        assert_eq!(port.as_ref(), Some(&product.per_minute), "{}", product.part);
    }
    for (i, left) in design.left.iter().enumerate() {
        let port = &result.ports[&format!("outpost:out:{}", sent.clone().count() + i)];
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
    assert_eq!(endless_of(endless), ["Iron Ore"]);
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
    let rubber = json!({"products": products, "avoid": ["Crude Oil"]});
    // 3 oil make 2 rubber.
    let oil = Need::Avoided("Crude Oil".to_owned());
    assert_eq!(fixed(rubber), [(oil, Some("30".to_owned()))]);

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
    // Of the milestone Advanced Steel Production.
    assert_eq!(fixed(motor(json!(2))), [(Need::Tier(4), None)]);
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
fn makes_rocket_fuel_of_all_the_oil() {
    let rocket = |alternates: Value| {
        json!({
            "products": entries(&[("Rocket Fuel", "100")]),
            "available": entries(&[("Crude Oil", "480")]),
            "others": true,
            "alternates": alternates,
        })
    };
    // 480 oil > 320 fuel > 800/3 turbofuel > 4000/9 rocket fuel. That gives back 400/9 of
    // the 640/3 compacted coal, so 1520/9 is made. The 400/9 nitric acid takes 4 nitrogen
    // and 1 water each, and 400/27 iron plates.
    for design in designs(rocket(json!(["Compacted Coal"]))) {
        check(&design);
        assert_eq!(made(&design), "4000/9");
        for (part, rate) in [
            ("Crude Oil", "480"),
            ("Coal", "1520/9"),
            ("Sulfur", "1520/9"),
            ("Nitrogen Gas", "1600/9"),
            ("Iron Ore", "200/9"),
            ("Water", "400/9"),
        ] {
            assert_eq!(used(&design, part), rate, "{part}");
        }
        assert_eq!(design.supplied.len(), 6);
    }
    // 480 oil > 640 heavy oil residue > 1280 diluted fuel > 1920 nitro rocket fuel, of
    // which 6 take 3 nitrogen, 4 sulfur and 2 coal.
    let all = designs(rocket(Value::Null));
    for design in &all {
        check(design);
        assert_eq!(made(design), "1920");
        assert_eq!(used(design, "Crude Oil"), "480");
    }
    for (part, rate) in [("Coal", "640"), ("Sulfur", "1280"), ("Nitrogen Gas", "960")] {
        assert_eq!(used(&all[0], part), rate, "{part}");
    }
}

/// Machine, count, clock speed and what they take, of each kind of generator.
fn generators(design: &Design) -> Vec<(&str, String, String, Vec<String>)> {
    let all = design.recipes.iter().filter(|r| !r.burns.is_empty());
    all.map(|r| {
        let burns = r.burns.iter();
        let burns = burns.map(|b| format!("{} {}", b.per_minute, b.part));
        let (count, clock) = (r.count.to_string(), r.clock.to_string());
        (r.machine.as_str(), count, clock, burns.collect())
    })
    .collect()
}

#[test]
fn makes_as_much_power_as_the_oil_gives() {
    // The 1920 rocket fuel of above. A generator burns one in 14.4 seconds, so 25/6 per
    // minute, for 250 MW: 460.8 of them, which is 461 that run a little slower.
    for design in designs(json!({
        "products": entries(&[("power:Rocket Fuel", "100")]),
        "available": entries(&[("Crude Oil", "480")]),
        "others": true,
        "alternates": null,
    })) {
        check(&design);
        assert_eq!(made(&design), "115200");
        assert_eq!(design.made, "115200");
        assert_eq!(used(&design, "Crude Oil"), "480");
        let net: f64 = design.net.parse().unwrap();
        assert!((net + watt(&design) - 115_200.0).abs() < 1e-6);
        let clock = "46080/461".to_owned();
        let burns = vec!["1920 Rocket Fuel".to_owned()];
        assert_eq!(
            generators(&design),
            [("Fuel-Powered Generator", "461".into(), clock, burns)]
        );
        // On the canvas too, with no port for the power.
        let nodes = design.plan.nodes.iter();
        let mut kinds = nodes.map(|node| &node.kind);
        assert!(kinds.any(
            |kind| matches!(kind, NodeKind::Recipe { recipe } if recipe == "Rocket Fuel Generator")
        ));
        let NodeKind::Outpost { title, outputs, .. } = &design.plan.nodes[0].kind else {
            panic!("the outpost goes first")
        };
        assert_eq!(title, "Power from Rocket Fuel");
        assert_eq!(*outputs as usize, design.left.len());
    }
}

#[test]
fn makes_the_power_that_is_asked() {
    // Of 75 MW each, with 15 coal and 45 water: 40/3 of them.
    for design in designs(json!({
        "products": entries(&[("power:Coal", "1000"), ("Iron Plate", "20")]),
    })) {
        check(&design);
        assert_eq!(design.made, "1000");
        assert_eq!(used(&design, "Coal"), "200");
        assert_eq!(used(&design, "Water"), "600");
        assert_eq!(used(&design, "Iron Ore"), "30");
        let burns = vec!["200 Coal".to_owned(), "600 Water".to_owned()];
        let clock = "2000/21".to_owned();
        assert_eq!(
            generators(&design),
            [("Coal-Powered Generator", "14".into(), clock, burns)]
        );
    }
    // One plant burns a rod in 5 minutes, with 240 water per minute. The 10 waste per
    // minute stay.
    for design in designs(json!({"products": entries(&[("power:Uranium Fuel Rod", "2500")])})) {
        check(&design);
        let burns = vec!["1/5 Uranium Fuel Rod".to_owned(), "240 Water".to_owned()];
        assert_eq!(
            generators(&design),
            [("Nuclear Power Plant", "1".into(), "100".into(), burns)]
        );
        let waste = design.left.iter().find(|l| l.part == "Uranium Waste");
        assert_eq!(waste.unwrap().per_minute, amount("10"));
    }
    // From any fuel, also more than one.
    for design in designs(json!({
        "products": entries(&[("power", "1")]),
        "available": entries(&[("Coal", "15"), ("Crude Oil", "60"), ("Water", "")]),
    })) {
        check(&design);
        // 75 MW of the coal, and 40 fuel that 2 generators burn at 20 per minute.
        assert_eq!(design.made, "575");
        assert_eq!(generators(&design).len(), 2);
    }
    // The resource without a limit is enough by itself.
    let coal = json!({
        "products": entries(&[("power:Coal", "1")]),
        "available": entries(&[("Crude Oil", "480")]),
        "others": true,
    });
    assert_eq!(endless_of(coal), ["Coal", "Water"]);
    let advice = fixed(json!({
        "products": entries(&[("power:Coal", "1")]),
        "available": entries(&[("Crude Oil", "480"), ("Water", "")]),
    }));
    assert_eq!(advice, [resource("Coal", "1/5")]);
}

#[test]
fn divides_what_there_is_over_the_shares() {
    let shares = |list: &[(&str, &str)], round: Value| {
        let request = json!({
            "products": entries(list),
            "available": entries(&[("Iron Ore", "100")]),
            "others": true,
            "round": round,
        });
        let design = designs(request).remove(0);
        check(&design);
        let rates = design.products.iter().map(|p| p.per_minute.to_string());
        rates.collect::<Vec<_>>()
    };
    let third = "33 1/3";
    let all = [("Iron Plate", third), ("Iron Rod", third), ("Screw", third)];
    // One of each takes 3/2 + 1 + 1/4 = 11/4 ore.
    assert_eq!(shares(&all, Value::Null), ["400/11"; 3]);
    let down = json!({"decimals": 0, "up": false});
    assert_eq!(shares(&all, down), ["36"; 3]);
    // Only the proportions count: 75 and 25 is the same as 30 and 10.
    for [a, b] in [["75", "25"], ["30", "10"]] {
        let list = [("Iron Plate", a), ("Iron Rod", b)];
        assert_eq!(shares(&list, Value::Null), ["600/11", "200/11"]);
    }
}

#[test]
fn what_is_entered_is_not_made_of_what_has_no_limit() {
    // A Converter makes ore out of SAM and other ores, so without end.
    let request = |ore: &str| {
        json!({
            "products": entries(&[("Iron Plate", "1")]),
            "available": entries(&[("Iron Ore", ore)]),
            "others": true,
        })
    };
    for design in designs(request("60")) {
        check(&design);
        assert_eq!(made(&design), "40");
        assert_eq!(design.supplied.len(), 1);
    }
    assert_eq!(endless_of(request("")), ["Iron Ore"]);

    let wire = |alternates: Value, avoid: Value| {
        json!({
            "products": entries(&[("Wire", "1")]),
            "available": entries(&[("Copper Ore", "60")]),
            "others": true,
            "alternates": alternates,
            "avoid": avoid,
        })
    };
    assert_eq!(made(&designs(wire(json!([]), json!([])))[0]), "120");
    // The copper is no limit if it can also be made of iron.
    let iron = json!(["Iron Wire"]);
    assert_eq!(endless_of(wire(iron.clone(), json!([]))), ["Iron Ore"]);
    let without = designs(wire(iron, json!(["Iron Ore"]))).remove(0);
    assert_eq!(made(&without), "120");
}

#[test]
fn says_what_is_missing_and_how_much() {
    let short = json!({
        "products": entries(&[("Iron Plate", "20")]),
        "elsewhere": entries(&[("Iron Ingot", "15")]),
        "avoid": ["Iron Ore"],
    });
    let Outcome::Short { percent, parts, .. } = ask(short.clone()) else {
        panic!("half of the ingots are there")
    };
    assert_eq!(
        (percent, &parts[..]),
        (amount("50"), &["Iron Ingot".to_owned()][..])
    );
    let supply = |part: &str, rate: &str| (Need::Supply(part.into()), Some(rate.to_owned()));
    assert_eq!(fixed(short), [supply("Iron Ingot", "30")]);

    // As much as goes with all of the 60 ore: 80 ingots of steel make 20 beams.
    let no_coal = json!({
        "products": entries(&[("Steel Beam", "1")]),
        "available": entries(&[("Iron Ore", "60")]),
    });
    assert_eq!(fixed(no_coal), [resource("Coal", "60")]);
    // None of it is the same as not on the list, also if there are others. The coal
    // limits nothing, so it is for what is asked.
    for others in [false, true] {
        let none = json!({
            "products": entries(&[("Iron Plate", "2")]),
            "available": entries(&[("Iron Ore", "0"), ("Coal", "5"), ("SAM", "0")]),
            "others": others,
        });
        assert_eq!(fixed(none), [resource("Iron Ore", "3")]);
    }
    // 480 oil > 320 fuel > 480 nitro rocket fuel, of which 6 take 3 nitrogen, 4 sulfur
    // and 2 coal.
    let rocket = json!({
        "products": entries(&[("Rocket Fuel", "1")]),
        "available": entries(&[("Crude Oil", "480"), ("Water", "")]),
    });
    let nitro = (Need::Alternate("Nitro Rocket Fuel".into()), None);
    let [coal, sulfur] = [resource("Coal", "160"), resource("Sulfur", "320")];
    let nitrogen = resource("Nitrogen Gas", "240");
    assert_eq!(fixed(rocket), [nitro, coal, nitrogen, sulfur]);

    // Not what the least round amount is, if there can be none at all.
    let round = json!({
        "products": entries(&[("Rubber", "1/2")]),
        "avoid": ["Crude Oil"],
        "round": {"decimals": 0, "up": false},
    });
    let Outcome::Impossible { part, fix } = ask(round) else {
        panic!("rubber is made of oil")
    };
    let fix = fix.unwrap();
    assert_eq!(part, "Rubber");
    assert_eq!(fix.changes[0].need, Need::Avoided("Crude Oil".into()));
    assert!(fix.makes.is_empty());
    // Nor is there an amount if nothing will limit it.
    let endless = json!({
        "products": entries(&[("Compacted Coal", "1")]),
        "available": entries(&[("Crude Oil", "480")]),
        "others": true,
    });
    let Outcome::Impossible { fix, .. } = ask(endless) else {
        panic!("its recipe is locked")
    };
    assert!(fix.unwrap().makes.is_empty());

    // 20 of it take 15 waste.
    let waste = json!({"products": entries(&[("Non-Fissile Uranium", "20")])});
    assert_eq!(fixed(waste), [supply("Uranium Waste", "15")]);
    let locked = json!({"products": entries(&[("Compacted Coal", "1")])});
    let coal = Need::Alternate("Compacted Coal".into());
    assert_eq!(fixed(locked), [(coal, None)]);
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
        json!({"products": entries(&[("power:Iron Ore", "1")])}),
        json!({"products": entries(&[("power:", "1")])}),
        json!({"products": plate, "elsewhere": entries(&[("power", "1")])}),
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
    let power = |fuel: &str| catalogue.power.get(&format!("power:{fuel}"));
    assert_eq!(power("Turbofuel").unwrap(), "Fuel-Powered Generator");
    assert_eq!(power("Coal").unwrap(), "Coal-Powered Generator");
    // Nothing makes it.
    assert!(power("Wood").is_none());
}

/// Every part with and without alternates. Takes minutes, so run it by hand:
/// `cargo test -p designer-core --release --test optimise -- --ignored`
#[test]
#[ignore = "takes minutes"]
fn every_part_gets_a_factory_that_works() {
    let data = GameData::from_json(GAME).unwrap();
    let all = catalogue(&data);
    for part in all.products.into_iter().chain(all.power.into_keys()) {
        for alternates in [json!([]), json!(null)] {
            let request = json!({"products": entries(&[(&part, "7")]), "alternates": alternates});
            match ask(request) {
                Outcome::Designs { designs } => designs.iter().for_each(check),
                Outcome::Impossible { fix, .. } => assert!(fix.is_some(), "{part}"),
                other => panic!("{part}: {other:?}"),
            }
        }
    }
}

#[test]
fn tells_apart_what_is_mined_and_what_is_made_elsewhere() {
    let coal = |elsewhere: &str| -> Vec<Vec<(String, bool)>> {
        let designs = designs(json!({
            "products": entries(&[("Steel Ingot", "450")]),
            "elsewhere": entries(&[("Coal", elsewhere)]),
        }));
        let coal = designs.iter().map(|design| {
            check(design);
            let coal = design.supplied.iter().filter(|s| s.part == "Coal");
            coal.map(|s| (s.per_minute.to_string(), s.raw)).collect()
        });
        coal.collect()
    };
    let (mined, made) = (("350".to_owned(), true), ("100".to_owned(), false));
    assert_eq!(coal("100"), vec![vec![mined, made]; 3]);
    // Also a resource needs no miners if all of it comes from elsewhere.
    assert_eq!(coal(""), vec![vec![("450".to_owned(), false)]; 3]);
}

#[test]
fn a_resource_that_is_not_there_is_not_converted_either() {
    let outcome = ask(json!({
        "products": entries(&[("Sulfuric Acid", "60")]),
        "available": entries(&[("Sulfur", "0"), ("Iron Ore", "100")]),
        "others": true,
    }));
    let Outcome::Impossible { fix, .. } = outcome else {
        panic!("{outcome:?}")
    };
    let changes = fix.expect("something helps").changes;
    assert_eq!(changes.len(), 1);
    assert_eq!(changes[0].need, Need::Resource("Sulfur".into()));
}
