//! The page of the newest version. Opened from Rust, so the webview needs no
//! permission to open links.

use crate::error::IpcError;

const LATEST: &str = "https://github.com/Myrras/SatisfactoryDesigner/releases/latest";

#[tauri::command]
pub fn release_open() -> Result<(), IpcError> {
    open::that_detached(LATEST).map_err(|e| IpcError::new("io", e.to_string()))
}
