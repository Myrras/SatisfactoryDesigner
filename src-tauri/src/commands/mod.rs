//! IPC command modules. Each command is a thin (de)serialization shim over
//! `designer_core`; no domain logic lives here.

use std::{
    path::PathBuf,
    sync::{Arc, Mutex, PoisonError},
};

use game_data::InUse;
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

/// The game data that come with the app.
fn built_in(app: &AppHandle) -> Result<PathBuf, IpcError> {
    Ok(game_dir(app)?.join("game_data.json"))
}

/// The game data in use, once they were asked for.
#[derive(Default)]
pub struct Held(Mutex<Option<Arc<InUse>>>);

/// Read once; an error is not kept.
fn game_data(app: &AppHandle) -> Result<Arc<InUse>, IpcError> {
    let held = app.state::<Held>();
    let mut held = held.0.lock().unwrap_or_else(PoisonError::into_inner);
    if let Some(data) = &*held {
        return Ok(Arc::clone(data));
    }
    let data = Arc::new(game_data::load(&built_in(app)?, &plan::data_dir(app)?)?);
    *held = Some(Arc::clone(&data));
    Ok(data)
}
