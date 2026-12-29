use std::path::Path;

use designer_core::{icon_dir, Amount, GameData, PartRate};

const FIXTURE: &str = include_str!("fixtures/game_data.json");
const GAME: &str = include_str!("../../../game/game_data.json");

fn error_with(from: &str, to: &str) -> String {
    let json = FIXTURE.replacen(from, to, 1);
    assert_ne!(json, FIXTURE, "fixture has no {from}");
    GameData::from_json(&json).unwrap_err().to_string()
}

#[test]
fn parses_fractions_and_optional_keys() {
    let data = GameData::from_json(FIXTURE).unwrap();
    let exponent = data.machines[1].overclock_power_exponent.as_ref().unwrap();
    assert_eq!(exponent.to_string(), "1321929/1000000");
    assert!(data.multi_machines[0].default_max.is_none());
    assert!(!data.recipes[0].alternate);
}

#[test]
fn lists_exact_rates_per_minute() {
    let list = GameData::from_json(FIXTURE).unwrap().recipe_list();
    assert_eq!(list[0].machine_icon, "Drill Mk.1");
    let plate = &list[1];
    assert!(plate.alternate);
    assert_eq!(plate.inputs[0].per_minute.to_string(), "50/3");
    assert_eq!(plate.outputs[0].per_minute.to_string(), "25/12");
    let json = serde_json::to_value(plate).unwrap();
    assert_eq!(json["inputs"][0]["perMinute"], "50/3");
}

/// Two apps that share a factory compare it: power counts too, not only recipes.
#[test]
fn the_fingerprint_is_of_all_data() {
    let of = |json: &str| GameData::from_json(json).unwrap().fingerprint();
    assert_eq!(of(FIXTURE), of(&FIXTURE.replace("  ", " ")));
    for (from, to) in [
        ("\"averagePower\": \"-4\"", "\"averagePower\": \"-5\""),
        ("\"sinkPoints\": 2", "\"sinkPoints\": 3"),
    ] {
        assert_ne!(of(FIXTURE), of(&FIXTURE.replace(from, to)), "{to}");
    }
}

#[test]
fn errors_name_the_entry() {
    let cases = [
        ("\"1/2\" }\n", "\"1/0\" }\n", "recipe \"Thin Plate\""),
        (
            "\"amount\": \"-4\"",
            "\"amount\": \"four\"",
            "invalid amount \"four\"",
        ),
        (
            "\"machine\": \"Press\"",
            "\"machine\": \"Oven\"",
            "unknown machine \"Oven\"",
        ),
        (
            "\"part\": \"Plate\"",
            "\"part\": \"Gear\"",
            "unknown part \"Gear\"",
        ),
        (
            "\"part\": \"Ore\", \"amount\": \"5\"",
            "\"part\": \"Coal\", \"amount\": \"5\"",
            "machine \"Drill Mk.1\"",
        ),
        (
            "\"name\": \"Drill Mk.1\", \"partsRatio\"",
            "\"name\": \"Drill Mk.9\", \"partsRatio\"",
            "multi-machine \"Drill\"",
        ),
        ("\"72/5\"", "\"0\"", "batch time"),
        ("\"1321929/1000000\"", "\"1000000\"", "exponent 1000000"),
        (
            "\"tier\": \"0-1\", \"overclock",
            "\"tier\": \"0-1\", \"maxProductionShards\": 4000000000, \"overclock",
            "4000000000 Somersloops",
        ),
    ];
    for (from, to, expected) in cases {
        let message = error_with(from, to);
        assert!(message.contains(expected), "{to}: {message}");
    }
}

/// Read from the game and its wiki, one of each kind: a mistake in the converter
/// would make every factory wrong without anyone noticing.
#[test]
fn has_the_numbers_of_the_game() {
    let data = GameData::from_json(GAME).unwrap();
    let list = data.recipe_list();
    let sizes = [data.machines.len(), data.parts.len(), list.len()];
    assert_eq!(sizes, [32, 170, 332]);
    for (recipe, rates) in [
        ("Iron Ore", " > 1 Iron Ore"),
        ("Well Water", " > 60 Water"),
        ("Crude Oil", " > 120 Crude Oil"),
        ("Cast Screw", "25/2 Iron Ingot > 50 Screw"),
        (
            "Alumina Solution",
            "120 Bauxite, 180 Water > 120 Alumina Solution, 50 Silica",
        ),
        (
            "Battery",
            "50 Sulfuric Acid, 40 Alumina Solution, 20 Aluminum Casing > 20 Battery, 30 Water",
        ),
        ("Coal Generator", "15 Coal, 45 Water > "),
        ("Fuel Generator", "20 Fuel > "),
        (
            "Uranium Nuclear Power Plant",
            "1/5 Uranium Fuel Rod, 240 Water > 10 Uranium Waste",
        ),
        ("Alien Power Augmenter", "5 Alien Power Matrix > "),
        ("FICSMAS Gift", " > 15 FICSMAS Gift"),
        ("Space Elevator Phase 1", "50 Smart Plating > "),
    ] {
        let found = list.iter().find(|r| r.name == recipe).unwrap();
        let side = |parts: &[PartRate]| {
            let parts = parts.iter().map(|p| format!("{} {}", p.per_minute, p.part));
            parts.collect::<Vec<_>>().join(", ")
        };
        let shown = format!("{} > {}", side(&found.inputs), side(&found.outputs));
        assert_eq!(shown, rates, "{recipe}");
    }

    let show = |a: &Option<Amount>| a.as_ref().map_or("-".to_owned(), Amount::to_string);
    for (name, power, shards, boost) in [
        ("Smelter", "-4", Some(1), "1"),
        ("Constructor", "-4", Some(1), "1"),
        ("Refinery", "-30", Some(2), "1/2"),
        ("Manufacturer", "-55", Some(4), "1/4"),
        ("Packager", "-10", None, "-"),
        ("Miner Mk.3", "-45", None, "-"),
        ("Nuclear Power Plant", "2500", None, "-"),
        ("Geothermal Generator", "200", None, "-"),
        ("AWESOME Sink", "-30", None, "-"),
    ] {
        let machine = data.machines.iter().find(|m| m.name == name).unwrap();
        assert_eq!(show(&machine.average_power), power, "{name}");
        assert_eq!(machine.max_production_shards, shards, "{name}");
        assert_eq!(show(&machine.production_shard_multiplier), boost, "{name}");
    }
    let recipe = |name| data.recipes.iter().find(|r| r.name == name).unwrap();
    let pasta = recipe("Nuclear Pasta");
    assert_eq!(show(&pasta.average_power), "-1000");
    assert_eq!(show(&pasta.min_power), "-1500");
    assert!(recipe("Packaged Water").ignore_input_multiplier);
    assert!(!pasta.ignore_input_multiplier);

    for (name, points, tier) in [
        ("Iron Plate", 6, "0-0"),
        ("Turbo Motor", 240_496, "8-4"),
        ("Water", 0, "3-1"),
        ("Caterium Ore", 7, "1-3"),
    ] {
        let part = data.parts.iter().find(|p| p.name == name).unwrap();
        assert_eq!((part.sink_points, part.tier.as_str()), (points, tier));
    }
}

/// The picture of everything the app can show, at the path the UI makes: text, from
/// a canonical folder as Tauri's resource folder is, which is `\\?\C:\…` on Windows.
#[test]
fn has_an_icon_for_every_name() {
    let data = GameData::from_json(GAME).unwrap();
    let game = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../game");
    let icons = icon_dir(&game.canonicalize().unwrap());
    // Why the UI cannot put a `/` between the two itself.
    #[cfg(windows)]
    assert!(!Path::new(&format!("{}/Iron_Ore.png", icons.trim_end_matches('\\'))).exists());
    let machines = data.machines.iter().map(|m| m.name.as_str());
    let parts = data.parts.iter().map(|p| p.name.as_str());
    let mut names: Vec<_> = machines.chain(parts).collect();
    names.extend(["Somersloop", "Conveyor Merger", "Smart Splitter"]);
    names.sort_unstable();
    names.dedup();
    for name in &names {
        let file = format!("{icons}{}.png", name.replace(' ', "_"));
        assert!(Path::new(&file).is_file(), "no {file}");
    }
    let files = Path::new(&icons)
        .read_dir()
        .unwrap()
        .map(|file| file.unwrap().path());
    let files = files.filter(|file| file.extension().is_some_and(|e| e == "png"));
    assert_eq!(files.count(), names.len());
}
