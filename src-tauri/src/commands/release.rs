//! The page of the newest version, and that of who made the realistic map. Opened
//! from Rust, so the webview needs no permission to open links.

use crate::error::IpcError;

const LATEST: &str = "https://github.com/Myrras/SatisfactoryDesigner/releases/latest";
const MAP_MAKER: &str = "https://ficsit-atlas.com";

#[tauri::command]
pub fn release_open() -> Result<(), IpcError> {
    browse(LATEST)
}

#[tauri::command]
pub fn map_maker_open() -> Result<(), IpcError> {
    browse(MAP_MAKER)
}

fn browse(page: &str) -> Result<(), IpcError> {
    open::that_detached(page).map_err(|e| IpcError::new("io", e.to_string()))
}
