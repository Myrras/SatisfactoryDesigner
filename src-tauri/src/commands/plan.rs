//! Saving, loading, import and export. The webview never names a path: files
//! live in the app data dir or where a dialog opened here says.

use std::{
    path::PathBuf,
    sync::{Mutex, PoisonError},
};

use designer_core::{
    import::{self, Imported},
    plan::Plan,
    storage::{self, Backup, Loaded, StorageError},
};
use serde::Deserialize;
use tauri::{
    ipc::{InvokeBody, Request},
    AppHandle, Manager, State, WebviewWindow,
};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder};

use super::game_data;
use crate::error::IpcError;

/// The plan as the webview last had it, written when the app closes.
#[derive(Default)]
pub struct Draft(Mutex<Option<Plan>>);

impl Draft {
    fn set(&self, plan: Plan) {
        *self.0.lock().unwrap_or_else(PoisonError::into_inner) = Some(plan);
    }

    fn get(&self) -> Option<Plan> {
        self.0
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
}

pub(crate) fn data_dir(app: &AppHandle) -> Result<PathBuf, IpcError> {
    app.path()
        .app_data_dir()
        .map_err(|e| IpcError::new("internal", e.to_string()))
}

/// Write the draft, if there is one, to the current file.
pub fn write_draft(app: &AppHandle) -> Result<(), IpcError> {
    if let Some(plan) = app.state::<Draft>().get() {
        storage::save(&data_dir(app)?, &plan)?;
    }
    Ok(())
}

#[tauri::command]
pub fn plan_load(app: AppHandle) -> Result<Loaded, IpcError> {
    // A reloaded webview must not get an older plan than it had.
    write_draft(&app)?;
    Ok(storage::load(&data_dir(&app)?)?)
}

#[tauri::command]
pub fn plan_sync(draft: State<Draft>, plan: Plan) {
    draft.set(plan);
}

#[tauri::command]
pub fn plan_save(app: AppHandle, plan: Plan) -> Result<(), IpcError> {
    app.state::<Draft>().set(plan);
    write_draft(&app)
}

pub(super) fn dialog(
    app: &AppHandle,
    window: &WebviewWindow,
    extensions: &[&str],
) -> FileDialogBuilder<tauri::Wry> {
    app.dialog()
        .file()
        .set_parent(window)
        .add_filter("Satisfactory Designer", extensions)
}

// The dialog commands are async: a blocking dialog may not run on the main thread.

#[tauri::command]
pub async fn plan_export(
    app: AppHandle,
    window: WebviewWindow,
    plan: Plan,
) -> Result<(), IpcError> {
    let chosen = dialog(&app, &window, &["json"])
        .set_file_name("factory.json")
        .blocking_save_file();
    if let Some(path) = chosen {
        let path = path
            .into_path()
            .map_err(|e| IpcError::new("io", e.to_string()))?;
        storage::write_plan(&path, &plan)?;
    }
    Ok(())
}

/// Raw, or as a JSON array where Tauri falls back to `postMessage`.
fn picture_bytes(body: &InvokeBody) -> Result<Vec<u8>, IpcError> {
    match body {
        InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        InvokeBody::Json(array) => {
            Vec::deserialize(array).map_err(|_| IpcError::new("internal", "a picture is bytes"))
        }
    }
}

/// A picture of the factory, made by the webview: the bytes of a PNG.
#[tauri::command]
pub async fn picture_export(
    app: AppHandle,
    window: WebviewWindow,
    request: Request<'_>,
) -> Result<(), IpcError> {
    let png = picture_bytes(request.body())?;
    let chosen = dialog(&app, &window, &["png"])
        .set_file_name("factory.png")
        .blocking_save_file();
    if let Some(path) = chosen {
        let path = path
            .into_path()
            .map_err(|e| IpcError::new("io", e.to_string()))?;
        storage::write_atomic(&path, &png).map_err(StorageError::from)?;
    }
    Ok(())
}

/// Our own file or a `.sfmd`; `None` when the dialog was cancelled.
#[tauri::command]
pub async fn plan_import(
    app: AppHandle,
    window: WebviewWindow,
) -> Result<Option<Imported>, IpcError> {
    let kinds = ["json", storage::EXTENSION, "sfmd"];
    let Some(path) = dialog(&app, &window, &kinds).blocking_pick_file() else {
        return Ok(None);
    };
    let path = path
        .into_path()
        .map_err(|e| IpcError::new("io", e.to_string()))?;
    let bytes = std::fs::read(&path).map_err(StorageError::from)?;
    let data = game_data(&app);
    let data = || data.as_ref().map(|d| &d.data).map_err(Clone::clone);
    import::import(&bytes, data).map(Some)
}

#[tauri::command]
pub fn backup_list(app: AppHandle) -> Result<Vec<Backup>, IpcError> {
    Ok(storage::backups(&data_dir(&app)?).map_err(storage::StorageError::from)?)
}

#[tauri::command]
pub fn backup_read(app: AppHandle, name: String) -> Result<Plan, IpcError> {
    Ok(storage::read_backup(&data_dir(&app)?, &name)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_picture_comes_raw_or_as_a_json_array() {
        let raw = InvokeBody::Raw(vec![137, 80]);
        let json = InvokeBody::Json(vec![137u8, 80].into());
        assert_eq!(picture_bytes(&raw).unwrap(), [137, 80]);
        assert_eq!(picture_bytes(&json).unwrap(), [137, 80]);
        assert!(picture_bytes(&InvokeBody::Json("PNG".into())).is_err());
    }
}
