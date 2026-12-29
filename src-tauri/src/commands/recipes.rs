use std::sync::{Arc, PoisonError};

use designer_core::{icon_dir, MachineView, RecipeView};
use game_data::{InUse, Source};
use serde::Serialize;
use tauri::{async_runtime::spawn_blocking, AppHandle, Manager, WebviewWindow};

use super::{
    built_in, game_data, game_dir,
    plan::{data_dir, dialog},
    Held,
};
use crate::error::IpcError;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecipeList {
    /// Folder of the icons with a separator at the end, to be loaded through the asset protocol.
    icon_dir: String,
    recipes: Vec<RecipeView>,
    machines: Vec<MachineView>,
    /// The parts that go through pipes, and are counted in m³.
    fluids: Vec<String>,
    game_data: Source,
    /// See `GameData::fingerprint`.
    fingerprint: String,
}

fn list(app: &AppHandle, in_use: &InUse) -> Result<RecipeList, IpcError> {
    let fluids = in_use.data.parts.iter().filter(|p| p.fluid);
    Ok(RecipeList {
        icon_dir: icon_dir(&game_dir(app)?),
        recipes: in_use.data.recipe_list(),
        machines: in_use.data.machine_list(),
        fluids: fluids.map(|p| p.name.clone()).collect(),
        game_data: in_use.source.clone(),
        fingerprint: in_use.data.fingerprint(),
    })
}

#[tauri::command]
pub fn recipe_list(app: AppHandle) -> Result<RecipeList, IpcError> {
    list(&app, &*game_data(&app)?)
}

/// Puts what `change` gives in use, unless it fails. Not on the main thread, and a
/// panic over a strange file is an error like any other.
async fn change<E: Into<IpcError>>(
    app: AppHandle,
    change: impl FnOnce() -> Result<InUse, E> + Send + 'static,
) -> Result<RecipeList, IpcError> {
    spawn_blocking(move || {
        let next = change().map_err(Into::into)?;
        let list = list(&app, &next)?;
        let held = app.state::<Held>();
        *held.0.lock().unwrap_or_else(PoisonError::into_inner) = Some(Arc::new(next));
        Ok(list)
    })
    .await
    .map_err(|e| IpcError::new("internal", e.to_string()))?
}

/// Takes the game data from the docs file of the game; `None` when the dialog was
/// cancelled.
#[tauri::command]
pub async fn game_data_load(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<Option<RecipeList>, IpcError> {
    let Some(path) = dialog(&app, &window, &["json"]).blocking_pick_file() else {
        return Ok(None);
    };
    let path = path
        .into_path()
        .map_err(|e| IpcError::new("io", e.to_string()))?;
    let dir = data_dir(&app)?;
    change(app, move || game_data::replace(&path, &dir))
        .await
        .map(Some)
}

#[tauri::command]
pub async fn game_data_reset(app: AppHandle) -> Result<RecipeList, IpcError> {
    let (built_in, dir) = (built_in(&app)?, data_dir(&app)?);
    change(app, move || game_data::reset(&built_in, &dir)).await
}
