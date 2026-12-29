use designer_core::{icon_dir, MachineView, RecipeView};
use serde::Serialize;
use tauri::AppHandle;

use super::{game_data, game_dir};
use crate::error::IpcError;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecipeList {
    /// Folder of the icons with a separator at the end, to be loaded through the asset protocol.
    icon_dir: String,
    recipes: Vec<RecipeView>,
    machines: Vec<MachineView>,
}

#[tauri::command]
pub fn recipe_list(app: AppHandle) -> Result<RecipeList, IpcError> {
    Ok(RecipeList {
        icon_dir: icon_dir(&game_dir(&app)?),
        recipes: game_data(&app)?.recipe_list(),
        machines: game_data(&app)?.machine_list(),
    })
}
