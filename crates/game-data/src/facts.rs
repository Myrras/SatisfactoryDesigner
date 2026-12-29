//! What the docs file does not tell. Everything here was looked up in the game or
//! on the official wiki (<https://satisfactory.wiki.gg>), or is a choice of ours.

/// Names our plans keep for a class whose name in the game is another one.
/// Plans store names, so a name may never change once it has been released; the
/// name to show goes in `src/lib/i18n.ts`. Look here when an update of the game
/// renames something.
pub const NAMES: [(&str, &str); 6] = [
    ("Desc_IronScrew_C", "Screw"),
    ("Recipe_Screw_C", "Screw"),
    ("Recipe_Alternate_Screw_C", "Cast Screw"),
    ("Recipe_Alternate_Screw_2_C", "Steel Screw"),
    ("Recipe_Alternate_IronIngot_Leached_C", "Leached Iron ingot"),
    // The game has two recipes with the name "Turbo Rifle Ammo".
    (
        "Recipe_CartridgeChaos_Packaged_C",
        "Packaged Turbo Rifle Ammo",
    ),
];

/// The game shows no recipe for burning a fuel. One that is not here is called
/// after the fuel and the generator, and keeps that name: see `NAMES`.
pub const FUEL_RECIPES: [(&str, &str); 17] = [
    ("Desc_Leaves_C", "Leaves Biomass Burner"),
    ("Desc_Mycelia_C", "Mycelia Biomass Burner"),
    ("Desc_Wood_C", "Wood Biomass Burner"),
    ("Desc_GenericBiomass_C", "Biomass Burner"),
    ("Desc_Biofuel_C", "Solid Biofuel Biomass Burner"),
    (
        "Desc_PackagedBiofuel_C",
        "Packaged Liquid Biofuel Biomass Burner",
    ),
    ("Desc_Coal_C", "Coal Generator"),
    ("Desc_CompactedCoal_C", "Compacted Coal Generator"),
    ("Desc_PetroleumCoke_C", "Petroleum Coke Generator"),
    ("Desc_LiquidFuel_C", "Fuel Generator"),
    ("Desc_LiquidBiofuel_C", "Liquid Biofuel Generator"),
    ("Desc_LiquidTurboFuel_C", "Turbofuel Generator"),
    ("Desc_RocketFuel_C", "Rocket Fuel Generator"),
    ("Desc_IonizedFuel_C", "Ionized Fuel Generator"),
    ("Desc_NuclearFuelRod_C", "Uranium Nuclear Power Plant"),
    ("Desc_PlutoniumFuelRod_C", "Plutonium Nuclear Power Plant"),
    ("Desc_FicsoniumFuelRod_C", "Ficsonium Nuclear Power Plant"),
];

/// What a resource well gives, where the name of the resource alone is taken by
/// the other extractor.
pub const WELL_RECIPES: [(&str, &str); 2] = [
    ("Desc_Water_C", "Well Water"),
    ("Desc_LiquidOil_C", "Oil Well"),
];

/// Buildings that make nothing but can be placed.
pub const OTHER_BUILDINGS: [&str; 6] = [
    "Build_StorageContainerMk1_C",
    "Build_StorageContainerMk2_C",
    "Build_PipeStorageTank_C",
    "Build_IndustrialTank_C",
    "Build_ResourceSink_C",
    "Build_CentralStorage_C",
];

/// The Smelter takes one Somersloop. The docs say that it takes them, but 0 as the
/// number: it is the only machine that leaves the number at the engine's default.
pub const SMELTER_SOMERSLOOPS: u32 = 1;

/// MW on a normal geyser. The docs have the average only; it swings from 100 to 300.
pub const GEOTHERMAL_LOWEST: &str = "100";

/// The clock speed of a generator sets its fuel use and its power alike.
pub const GENERATOR_EXPONENT: &str = "1";

/// Handed out by the FICSMAS calendar, and only made once they were researched.
pub const CALENDAR: [&str; 4] = [
    "Desc_XmasDataCartridge1_C",
    "Desc_XmasDataCartridge2_C",
    "Desc_XmasDataCartridge3_C",
    "Desc_XmasDataCartridge4_C",
];

/// Resource nodes and geysers. The docs know no purities.
pub const PURITIES: [(&str, &str, Option<u32>); 3] = [
    ("Impure", "1/2", Some(RUST)),
    ("Normal", "1", None),
    ("Pure", "2", Some(GREEN)),
];

/// Dimensional Depot uploads per minute before any upgrade.
pub const DEPOT_UPLOADS: i64 = 15;

const RUST: u32 = 0xB5_52_3B;
const GREEN: u32 = 0x5E_9C_4A;

/// Marks for the 2nd, 3rd, ... of a row of belts or depot upgrades.
pub const STEPS: [u32; 5] = [RUST, 0xD9_A2_27, GREEN, 0x3A_7C_A5, 0x7E_57_A8];

/// The multi-machine the three miners are variants of.
pub const MINER: &str = "Miner";

/// How many new machines of these are limited to: what one makes per minute on a
/// normal node, or one where the machine does not make parts.
pub const FIRST_LIMIT: [(&str, &str); 5] = [
    (MINER, "60"),
    ("Oil Extractor", "120"),
    ("Resource Well Extractor", "60"),
    ("Geothermal Generator", "1"),
    ("Space Elevator", "1"),
];

/// Deliveries of Project Assembly, which the docs leave out. The order is that of
/// the ports, which saved plans refer to.
pub const SPACE_ELEVATOR: [&[(&str, i64)]; 5] = [
    &[("Smart Plating", 50)],
    &[
        ("Smart Plating", 1000),
        ("Versatile Framework", 1000),
        ("Automated Wiring", 100),
    ],
    &[
        ("Versatile Framework", 2500),
        ("Modular Engine", 500),
        ("Adaptive Control Unit", 100),
    ],
    &[
        ("Assembly Director System", 500),
        ("Magnetic Field Generator", 500),
        ("Nuclear Pasta", 100),
        ("Thermal Propulsion Rocket", 250),
    ],
    &[
        ("Nuclear Pasta", 1000),
        ("Biochemical Sculptor", 1000),
        ("AI Expansion Server", 256),
        ("Ballistic Warp Drive", 200),
    ],
];
