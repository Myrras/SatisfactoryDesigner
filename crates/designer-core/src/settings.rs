//! The user's choices, in `settings.json`. Reading never fails: whatever is
//! missing or wrong falls back to its own default.

use std::{collections::BTreeMap, fs, io, path::Path};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::plan::StorageMode;
use crate::storage::write_atomic;

const FILE: &str = "settings.json";

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    System,
    Light,
    Dark,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Solver {
    Full,
    Basic,
    Manual,
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Style {
    Fraction,
    Decimal,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Rounding {
    Nearest,
    Up,
    Down,
}

/// How connections are drawn.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ConnectionStyle {
    Curves,
    Direct,
    #[serde(rename = "2d")]
    TwoD,
}

/// Which part of the factory the summary adds up.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SummaryScope {
    #[default]
    Everything,
    Outpost,
    OutpostBelow,
    Selected,
    SelectedBelow,
}

/// The summary panel as it was left.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize)]
pub struct SummaryPanel {
    pub open: bool,
    pub scope: SummaryScope,
}

/// What new machines of one kind start with, `None` for what the game data says.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MachineDefaults {
    pub ppm: Option<bool>,
    /// As typed, empty for none.
    pub limit: Option<String>,
    pub auto_round: Option<bool>,
    pub machine: Option<String>,
    pub capacity: Option<String>,
    /// Of a storage container.
    pub mode: Option<StorageMode>,
}

/// What new and moved things snap to while it is `on`.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Grid {
    pub on: bool,
    pub x: u16,
    pub y: u16,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct NumberFormat {
    pub style: Style,
    pub decimals: u8,
    pub rounding: Rounding,
}

/// One format for each place where calculated numbers appear.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Numbers {
    pub machine: NumberFormat,
    pub connection: NumberFormat,
    pub port: NumberFormat,
    pub machine_hover: NumberFormat,
    pub connection_hover: NumberFormat,
    pub port_hover: NumberFormat,
    pub power: NumberFormat,
    pub power_hover: NumberFormat,
    pub sink_points: NumberFormat,
    pub sink_points_hover: NumberFormat,
    pub summary: NumberFormat,
    pub summary_hover: NumberFormat,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    /// `None` until one is chosen: the system's language.
    pub language: Option<String>,
    pub theme: Theme,
    /// Ask GitHub for a newer version when the app starts.
    pub check_updates: bool,
    /// Percent.
    pub ui_size: u16,
    /// Percent, of the icons of parts and machines.
    pub icon_size: u16,
    /// Percent, of the machines on the canvas.
    pub factory_size: u16,
    /// Percent, of the labels and points on the connections.
    pub waypoint_size: u16,
    /// Pixels the mouse moves before a click becomes a drag.
    pub drag_sensitivity: u16,
    pub solver: Solver,
    pub autosave: bool,
    pub autosave_minutes: u32,
    pub backups: u32,
    pub connection_style: ConnectionStyle,
    pub machine_grid: Grid,
    pub waypoint_grid: Grid,
    /// Show the map of the game behind the top level.
    pub world_map: bool,
    /// The realistic one instead of the plain one.
    pub realistic_map: bool,
    pub numbers: Numbers,
    /// Mark negative calculated values.
    pub highlight_invalid: bool,
    /// Mark values that differ from the entered ones.
    pub highlight_non_matching: bool,
    pub summary: SummaryPanel,
    /// By multi-machine name, `"Storage Container"`, or `""` for all other
    /// machines.
    pub machines: BTreeMap<String, MachineDefaults>,
    /// The alternate recipes that are unlocked in the user's game.
    pub alternates: Vec<String>,
    /// The optimiser starts by itself after a change.
    pub auto_design: bool,
}

impl Default for Settings {
    fn default() -> Self {
        let shown = NumberFormat {
            style: Style::Decimal,
            decimals: 2,
            rounding: Rounding::Nearest,
        };
        let hover = NumberFormat {
            style: Style::Fraction,
            ..shown
        };
        let grid = Grid {
            on: false,
            x: 10,
            y: 10,
        };
        Self {
            language: None,
            theme: Theme::System,
            check_updates: true,
            ui_size: 100,
            icon_size: 100,
            factory_size: 100,
            waypoint_size: 100,
            drag_sensitivity: 4,
            solver: Solver::Full,
            autosave: true,
            autosave_minutes: 5,
            backups: 10,
            connection_style: ConnectionStyle::Curves,
            machine_grid: grid,
            waypoint_grid: grid,
            world_map: false,
            realistic_map: false,
            machines: BTreeMap::new(),
            alternates: Vec::new(),
            auto_design: true,
            numbers: Numbers {
                machine: shown,
                connection: shown,
                port: shown,
                machine_hover: hover,
                connection_hover: hover,
                port_hover: hover,
                power: shown,
                power_hover: hover,
                sink_points: shown,
                sink_points_hover: hover,
                summary: shown,
                summary_hover: hover,
            },
            highlight_invalid: true,
            highlight_non_matching: true,
            summary: SummaryPanel::default(),
        }
    }
}

impl Settings {
    fn is_valid(&self) -> bool {
        let n = &self.numbers;
        (50..=200).contains(&self.ui_size)
            && [self.icon_size, self.factory_size, self.waypoint_size]
                .iter()
                .all(|size| (75..=175).contains(size))
            && self.drag_sensitivity <= 50
            && (1..=1440).contains(&self.autosave_minutes)
            && (1..=1000).contains(&self.backups)
            && [self.machine_grid, self.waypoint_grid]
                .iter()
                .all(|grid| [grid.x, grid.y].iter().all(|n| (1..=1000).contains(n)))
            && [
                n.machine,
                n.connection,
                n.port,
                n.machine_hover,
                n.connection_hover,
                n.port_hover,
                n.power,
                n.power_hover,
                n.sink_points,
                n.sink_points_hover,
                n.summary,
                n.summary_hover,
            ]
            .iter()
            .all(|format| format.decimals <= 10)
    }

    fn from_value(value: &Value) -> Option<Self> {
        Self::deserialize(value).ok().filter(Self::is_valid)
    }

    /// Take over the stored fields one by one, so a bad one costs only itself.
    pub fn parse(bytes: &[u8]) -> Self {
        let mut settings = Self::default();
        let Ok(stored) = serde_json::from_slice::<Value>(bytes) else {
            return settings;
        };
        let mut value = serde_json::json!(settings);
        let mut fields = Vec::new();
        leaves(&value, String::new(), &mut fields);
        for field in fields {
            let Some(new) = stored.pointer(&field) else {
                continue;
            };
            let mut next = value.clone();
            if let Some(slot) = next.pointer_mut(&field) {
                *slot = new.clone();
            }
            if let Some(valid) = Self::from_value(&next) {
                (settings, value) = (valid, next);
            }
        }
        // Which entries there are is up to the game data: each on its own.
        if let Some(Value::Object(machines)) = stored.get("machines") {
            for (name, entry) in machines {
                if let Ok(entry) = MachineDefaults::deserialize(entry) {
                    settings.machines.insert(name.clone(), entry);
                }
            }
        }
        settings
    }
}

fn leaves(value: &Value, at: String, found: &mut Vec<String>) {
    match value {
        Value::Object(map) => {
            for (key, value) in map {
                leaves(value, format!("{at}/{key}"), found);
            }
        }
        _ => found.push(at),
    }
}

pub fn load(dir: &Path) -> Settings {
    fs::read(dir.join(FILE)).map_or_else(|_| Settings::default(), |bytes| Settings::parse(&bytes))
}

/// How many backups to keep. `None` when the file is there but cannot be read:
/// then nothing may be thrown away on a guess.
pub fn backup_limit(dir: &Path) -> Option<u32> {
    match fs::read(dir.join(FILE)) {
        Ok(bytes) => serde_json::from_slice::<Value>(&bytes)
            .ok()
            .filter(Value::is_object)
            .map(|_| Settings::parse(&bytes).backups),
        Err(e) if e.kind() == io::ErrorKind::NotFound => Some(Settings::default().backups),
        Err(_) => None,
    }
}

pub fn save(dir: &Path, settings: &Settings) -> io::Result<()> {
    if !settings.is_valid() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "a setting is out of range",
        ));
    }
    fs::create_dir_all(dir)?;
    write_atomic(
        &dir.join(FILE),
        serde_json::json!(settings).to_string().as_bytes(),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_bad_or_missing_field_costs_only_itself() {
        let settings = Settings::parse(
            br#"{"theme":"dark","uiSize":"big","iconSize":176,"factorySize":140,
                 "waypointSize":74,"backups":0,"autosaveMinutes":12,
                 "extra":1,"numbers":{"port":{"decimals":11,"rounding":"up"},
                 "machineHover":7}}"#,
        );
        let mut expected = Settings {
            theme: Theme::Dark,
            factory_size: 140,
            autosave_minutes: 12,
            ..Settings::default()
        };
        expected.numbers.port.rounding = Rounding::Up;
        assert_eq!(settings, expected);
    }

    #[test]
    fn keeps_each_machine_default_that_it_can_read() {
        let settings = Settings::parse(
            br#"{"machines":{"Miner":{"ppm":false,"limit":"","mode":null},
                 "":{"autoRound":true},"Storage Container":{"mode":"full"},
                 "AWESOME Sink":{"ppm":"yes"}}}"#,
        );
        assert_eq!(settings.machines.len(), 3);
        assert_eq!(settings.machines["Miner"].ppm, Some(false));
        assert_eq!(settings.machines["Miner"].limit.as_deref(), Some(""));
        assert_eq!(settings.machines[""].auto_round, Some(true));
        assert_eq!(
            settings.machines["Storage Container"].mode,
            Some(StorageMode::Full)
        );
        let written = serde_json::to_vec(&settings).unwrap();
        assert_eq!(Settings::parse(&written), settings);
    }

    #[test]
    fn reads_the_layout_field_by_field() {
        let settings = Settings::parse(
            br#"{"connectionStyle":"2d","machineGrid":{"on":true,"x":0,"y":25},
                 "waypointGrid":{"on":"yes","x":1000,"y":1001}}"#,
        );
        let mut expected = Settings {
            connection_style: ConnectionStyle::TwoD,
            ..Settings::default()
        };
        expected.machine_grid = Grid {
            on: true,
            x: 10,
            y: 25,
        };
        expected.waypoint_grid.x = 1000;
        assert_eq!(settings, expected);
        assert_eq!(serde_json::json!(settings)["connectionStyle"], "2d");
        let odd = Settings::parse(br#"{"connectionStyle":"zigzag","machineGrid":{"x":1.5}}"#);
        assert_eq!(odd, Settings::default());
    }

    #[test]
    fn survives_a_damaged_or_absent_file_and_round_trips() {
        for damaged in ["", "{\"theme\":", "[1]", "null"] {
            assert_eq!(Settings::parse(damaged.as_bytes()), Settings::default());
        }
        let dir = std::env::temp_dir().join(format!("sfd-{}-settings", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        assert_eq!(load(&dir), Settings::default());
        let mut settings = Settings {
            language: Some("nl".into()),
            solver: Solver::None,
            world_map: true,
            realistic_map: true,
            alternates: vec!["Cast Screw".into()],
            auto_design: false,
            ..Settings::default()
        };
        save(&dir, &settings).unwrap();
        assert_eq!(load(&dir), settings);
        settings.backups = 0;
        assert!(save(&dir, &settings).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }
}
