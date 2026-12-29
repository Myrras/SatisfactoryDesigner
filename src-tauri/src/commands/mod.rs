//! IPC command modules. Each command is a thin (de)serialization shim over
//! `designer_core`; no domain logic lives here.

use std::{path::PathBuf, sync::OnceLock};

use designer_core::GameData;
use tauri::{path::BaseDirectory, AppHandle, Manager};

use crate::error::IpcError;

pub mod calc;
pub mod optimise;
pub mod plan;
pub mod recipes;
pub mod release;
pub mod settings;
pub mod share;

/// The game data and icons, shipped as resources.
fn game_dir(app: &AppHandle) -> Result<PathBuf, IpcError> {
    app.path()
        .resolve("game", BaseDirectory::Resource)
        .map_err(|e| IpcError::new("internal", e.to_string()))
}

/// Read once; an error is not kept.
fn game_data(app: &AppHandle) -> Result<&GameData, IpcError> {
    let cell = app.state::<OnceLock<GameData>>().inner();
    if let Some(data) = cell.get() {
        return Ok(data);
    }
    let data = GameData::load(&game_dir(app)?.join("game_data.json"))?;
    Ok(cell.get_or_init(|| data))
}
