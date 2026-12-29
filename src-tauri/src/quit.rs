//! Nothing may close the app before the plan is written.

use std::sync::atomic::{AtomicBool, Ordering};

#[cfg(target_os = "macos")]
use tauri::{
    menu::{Menu, MenuItem, MenuItemKind, PredefinedMenuItem},
    Emitter, Wry,
};
use tauri::{AppHandle, Manager, Window, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

use crate::commands::{plan::write_draft, share::Sharing};

/// Whether the interface is in Dutch instead of English.
#[derive(Default)]
pub struct Dutch(pub AtomicBool);

/// A failed write keeps the window open, unless the user says otherwise.
pub fn on_window_event(window: &Window, event: &WindowEvent) {
    #[cfg(target_os = "macos")]
    if let WindowEvent::Focused(focused) = event {
        let app = window.app_handle();
        if let Some(Err(error)) = app.menu().map(|menu| edit_items(app, &menu, *focused)) {
            tauri_plugin_log::log::error!("edit menu: {error}");
        }
    }
    let WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    let Err(error) = write_draft(window.app_handle()) else {
        return;
    };
    api.prevent_close();
    tauri_plugin_log::log::error!("save on close: {}", error.message);
    let closing = window.clone();
    let [title, text, quit, stay] = if window.state::<Dutch>().0.load(Ordering::Relaxed) {
        [
            "Opslaan mislukt",
            "De fabriek kon niet worden opgeslagen.",
            "Stoppen zonder opslaan",
            "Open houden",
        ]
    } else {
        [
            "Save failed",
            "The factory could not be saved.",
            "Quit without saving",
            "Keep open",
        ]
    };
    window
        .dialog()
        .message(format!("{text}\n\n{}", error.message))
        .title(title)
        .parent(window)
        .buttons(MessageDialogButtons::OkCancelCustom(
            quit.into(),
            stay.into(),
        ))
        .show(move |quit| {
            if quit {
                let _ = closing.destroy();
            }
        });
}

/// The last chance, for quits that skip the window: the Dock and a logout.
pub fn on_exit(app: &AppHandle) {
    if let Err(error) = write_draft(app) {
        tauri_plugin_log::log::error!("save on exit: {}", error.message);
    }
    tauri::async_runtime::block_on(app.state::<Sharing>().stop());
}

/// The default menu, with two changes. Quit closes the window: the system's own
/// ends the process without telling it. And see `edit_items`.
#[cfg(target_os = "macos")]
pub fn menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let menu = Menu::default(app)?;
    edit_items(app, &menu, true)?;
    if let Some(MenuItemKind::Submenu(first)) = menu.items()?.first() {
        // Quit is its last item.
        first.remove_at(first.items()?.len() - 1)?;
        first.append(&MenuItem::with_id(
            app,
            QUIT,
            format!("Quit {}", app.package_info().name),
            true,
            Some("Cmd+Q"),
        )?)?;
    }
    Ok(menu)
}

#[cfg(target_os = "macos")]
const QUIT: &str = "quit";

#[cfg(target_os = "macos")]
type SystemItem = fn(&AppHandle, Option<&str>) -> tauri::Result<PredefinedMenuItem<Wry>>;

/// Place in the default Edit menu, id, text, keys and the system's own item.
/// The ids are what `onEditMenu` in the frontend gets.
#[cfg(target_os = "macos")]
const EDIT: [(usize, &str, &str, &str, SystemItem); 5] = [
    (0, "undo", "Undo", "Cmd+Z", PredefinedMenuItem::undo),
    (1, "redo", "Redo", "Cmd+Shift+Z", PredefinedMenuItem::redo),
    (3, "cut", "Cut", "Cmd+X", PredefinedMenuItem::cut),
    (4, "copy", "Copy", "Cmd+C", PredefinedMenuItem::copy),
    (
        6,
        "selectAll",
        "Select All",
        "Cmd+A",
        PredefinedMenuItem::select_all,
    ),
];

/// While the window has the focus, these items go to the page: the system's own
/// only know text, not the canvas. A file dialog needs the system's own.
#[cfg(target_os = "macos")]
fn edit_items(app: &AppHandle, menu: &Menu<Wry>, to_page: bool) -> tauri::Result<()> {
    for item in menu.items()? {
        let MenuItemKind::Submenu(edit) = item else {
            continue;
        };
        if edit.text()? != "Edit" {
            continue;
        }
        for (at, id, text, keys, system) in EDIT {
            edit.remove_at(at)?;
            if to_page {
                edit.insert(&MenuItem::with_id(app, id, text, true, Some(keys))?, at)?;
            } else {
                edit.insert(&system(app, None)?, at)?;
            }
        }
    }
    Ok(())
}

#[cfg(target_os = "macos")]
pub fn on_menu_event(app: &AppHandle, event: tauri::menu::MenuEvent) {
    if event.id() != QUIT {
        if EDIT.iter().any(|(_, id, ..)| event.id() == id) {
            if let Err(error) = app.emit("edit-menu", &event.id().0) {
                tauri_plugin_log::log::error!("edit menu: {error}");
            }
        }
        return;
    }
    match app.get_webview_window("main") {
        Some(window) => {
            let _ = window.close();
        }
        None => app.exit(0),
    }
}
