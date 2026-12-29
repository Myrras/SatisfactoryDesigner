//! The settings. The interface size is applied here, so the webview needs no
//! permission to zoom itself.

use std::sync::atomic::Ordering;

use designer_core::settings::{self, Settings};
use tauri::{AppHandle, State, WebviewWindow};
use tauri_plugin_log::log;

use super::plan::data_dir;
use crate::{error::IpcError, quit::Dutch};

fn zoom(window: &WebviewWindow, settings: &Settings) {
    if let Err(e) = window.set_zoom(f64::from(settings.ui_size) / 100.0) {
        log::warn!("cannot set the interface size: {e}");
    }
}

#[tauri::command]
pub fn settings_load(app: AppHandle, window: WebviewWindow) -> Result<Settings, IpcError> {
    let settings = settings::load(&data_dir(&app)?);
    zoom(&window, &settings);
    Ok(settings)
}

/// The language of the interface, for the one message that is not in the page.
#[tauri::command]
pub fn language_use(dutch: State<Dutch>, code: &str) {
    dutch.0.store(code == "nl", Ordering::Relaxed);
}

#[tauri::command]
pub fn settings_save(
    app: AppHandle,
    window: WebviewWindow,
    settings: Settings,
) -> Result<(), IpcError> {
    zoom(&window, &settings);
    settings::save(&data_dir(&app)?, &settings).map_err(|e| IpcError::new("io", e.to_string()))
}
