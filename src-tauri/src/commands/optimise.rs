//! Designing a factory, and reading from a save what may be used for it.

use std::{fs::File, io::BufReader};

use designer_core::{
    optimise::{self, Catalogue, Outcome, Request},
    save::{self, SaveError},
};
use tauri::{async_runtime::spawn_blocking, AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

use super::{calc::Running, game_data};
use crate::error::IpcError;

/// Cancels the design that was asked for last.
#[derive(Default)]
pub struct Designing(Running);

/// What a request can name.
#[tauri::command]
pub fn optimise_catalogue(app: AppHandle) -> Result<Catalogue, IpcError> {
    Ok(optimise::catalogue(&game_data(&app)?.data))
}

/// A call that is overtaken by another one fails with kind `cancelled`.
#[tauri::command]
pub async fn optimise(app: AppHandle, request: Request) -> Result<Outcome, IpcError> {
    let cancel = app.state::<Designing>().0.replace();
    spawn_blocking(move || {
        Ok(optimise::optimise(
            &request,
            &game_data(&app)?.data,
            &cancel,
        )?)
    })
    .await
    .map_err(|e| IpcError::new("internal", e.to_string()))?
}

#[tauri::command]
pub fn optimise_stop(designing: State<Designing>) {
    designing.0.replace();
}

/// The unlocked alternates in a save of the game, which is only read; `None` when the
/// dialog was cancelled. Async, as every command with a dialog.
#[tauri::command]
pub async fn unlocked_import(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<Option<Vec<String>>, IpcError> {
    let chosen = app
        .dialog()
        .file()
        .set_parent(&window)
        .add_filter("Satisfactory", &["sav"])
        .blocking_pick_file();
    let Some(path) = chosen else {
        return Ok(None);
    };
    let path = path
        .into_path()
        .map_err(|e| IpcError::new("io", e.to_string()))?;
    spawn_blocking(move || {
        let save = BufReader::new(File::open(path).map_err(SaveError::Io)?);
        Ok(Some(save::unlocked(save, &game_data(&app)?.data)?))
    })
    .await
    .map_err(|e| IpcError::new("internal", e.to_string()))?
}
