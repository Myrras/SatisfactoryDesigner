//! `game/game_data.json`, or what the user loaded from the game in its place, typed
//! and checked. `crates/game-data` makes both.

use std::collections::HashSet;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::Path;

use num_rational::BigRational;
use num_traits::Signed;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::Value;

use crate::Amount;

#[derive(Debug, thiserror::Error)]
pub enum DataError {
    #[error("cannot read game data: {0}")]
    Read(#[from] std::io::Error),
    #[error("invalid game data: {0}")]
    Json(#[from] serde_json::Error),
    #[error("{section} \"{name}\": {problem}")]
    Entry {
        section: &'static str,
        name: String,
        problem: String,
    },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GameData {
    pub machines: Vec<Machine>,
    pub multi_machines: Vec<MultiMachine>,
    pub parts: Vec<Part>,
    pub recipes: Vec<Recipe>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Machine {
    pub name: String,
    pub tier: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub average_power: Option<Amount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_power: Option<Amount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_power: Option<Amount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_power_boost: Option<Amount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fueled_base_power_boost: Option<Amount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub overclock_power_exponent: Option<Amount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_production_shards: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub production_shard_multiplier: Option<Amount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub production_shard_power_exponent: Option<Amount>,
    pub cost: Vec<Cost>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Cost {
    pub part: String,
    pub amount: Amount,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MultiMachine {
    pub name: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub show_ppm: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub auto_round: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub default_max: Option<Amount>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub machines: Vec<MachineRef>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub capacities: Vec<Capacity>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MachineRef {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parts_ratio: Option<Amount>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub default: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Capacity {
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parts_ratio: Option<Amount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub power_ratio: Option<Amount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<u32>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub default: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Part {
    pub name: String,
    pub tier: String,
    pub sink_points: i64,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub fluid: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Recipe {
    pub name: String,
    pub machine: String,
    pub batch_time: Amount,
    pub tier: String,
    pub parts: Vec<RecipePart>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub average_power: Option<Amount>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub min_power: Option<Amount>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub alternate: bool,
    /// Of an alternate its class in the game, which is what a save names it by.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub class: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub ficsmas: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub ignore_input_multiplier: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub space_elevator_multiplier: bool,
}

/// Negative amounts are inputs, positive amounts outputs.
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecipePart {
    pub part: String,
    pub amount: Amount,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Raw {
    machines: Vec<Value>,
    multi_machines: Vec<Value>,
    parts: Vec<Value>,
    recipes: Vec<Value>,
}

/// Folder of the icons, for the UI to put a file name behind. It ends in the
/// separator of the OS: Tauri's resource folder is `\\?\C:\…` on Windows, and in
/// such a path `/` is an ordinary character.
pub fn icon_dir(game_dir: &Path) -> String {
    let dir = game_dir.join("icons").join("");
    dir.to_string_lossy().into_owned()
}

/// Entry by entry, so an error can name the entry it came from.
fn entries<T: DeserializeOwned>(
    section: &'static str,
    values: Vec<Value>,
) -> Result<Vec<T>, DataError> {
    values
        .into_iter()
        .map(|value| {
            let name = value["name"].as_str().unwrap_or("?").to_owned();
            serde_json::from_value(value).map_err(|e| DataError::Entry {
                section,
                name,
                problem: e.to_string(),
            })
        })
        .collect()
}

impl GameData {
    pub fn load(path: &Path) -> Result<Self, DataError> {
        Self::from_json(&std::fs::read_to_string(path)?)
    }

    pub fn from_json(json: &str) -> Result<Self, DataError> {
        let raw: Raw = serde_json::from_str(json)?;
        let data = Self {
            machines: entries("machine", raw.machines)?,
            multi_machines: entries("multi-machine", raw.multi_machines)?,
            parts: entries("part", raw.parts)?,
            recipes: entries("recipe", raw.recipes)?,
        };
        data.check_references()?;
        Ok(data)
    }

    /// The same for two apps of one version if all their data are the same.
    pub fn fingerprint(&self) -> String {
        let mut hasher = DefaultHasher::new();
        let json = serde_json::to_string(self).expect("game data always serialises");
        json.hash(&mut hasher);
        format!("{:016x}", hasher.finish())
    }

    fn check_references(&self) -> Result<(), DataError> {
        let parts: HashSet<&str> = self.parts.iter().map(|p| p.name.as_str()).collect();
        let machines: HashSet<&str> = self.machines.iter().map(|m| m.name.as_str()).collect();
        let multi: HashSet<&str> = self
            .multi_machines
            .iter()
            .map(|m| m.name.as_str())
            .collect();
        let fail = |section, name: &str, problem: String| {
            Err(DataError::Entry {
                section,
                name: name.to_owned(),
                problem,
            })
        };

        for machine in &self.machines {
            // From 1 to 2 in the game. A whole number of thousands would make the
            // exact numbers of the summary too large for the memory.
            let exponents = [
                &machine.overclock_power_exponent,
                &machine.production_shard_power_exponent,
            ];
            for Amount(exponent) in exponents.into_iter().flatten() {
                if exponent.is_negative() || *exponent > BigRational::from_integer(10.into()) {
                    let problem = format!("exponent {exponent}");
                    return fail("machine", &machine.name, problem);
                }
            }
            // At most 4 in the game. The UI draws each of them.
            if let Some(shards @ 101..) = machine.max_production_shards {
                let problem = format!("{shards} Somersloops");
                return fail("machine", &machine.name, problem);
            }
            for cost in &machine.cost {
                if !parts.contains(cost.part.as_str()) {
                    return fail(
                        "machine",
                        &machine.name,
                        format!("unknown part \"{}\"", cost.part),
                    );
                }
            }
        }
        for group in &self.multi_machines {
            for member in &group.machines {
                if !machines.contains(member.name.as_str()) {
                    return fail(
                        "multi-machine",
                        &group.name,
                        format!("unknown machine \"{}\"", member.name),
                    );
                }
            }
        }
        for recipe in &self.recipes {
            let machine = recipe.machine.as_str();
            if !machines.contains(machine) && !multi.contains(machine) {
                return fail(
                    "recipe",
                    &recipe.name,
                    format!("unknown machine \"{machine}\""),
                );
            }
            // A recipe without parts (Geothermal Generator) has batch time 0.
            if !recipe.parts.is_empty() && !recipe.batch_time.0.is_positive() {
                return fail(
                    "recipe",
                    &recipe.name,
                    "batch time must be positive".to_owned(),
                );
            }
            for part in &recipe.parts {
                if !parts.contains(part.part.as_str()) {
                    return fail(
                        "recipe",
                        &recipe.name,
                        format!("unknown part \"{}\"", part.part),
                    );
                }
            }
        }
        Ok(())
    }
}
