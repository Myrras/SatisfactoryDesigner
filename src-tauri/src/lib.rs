//! The desktop shell: a thin Tauri 2 IPC adapter over `designer-core`, without
//! domain logic. Never log secrets or untrusted text above `DEBUG`: the log file
//! starts at `INFO`.

#![forbid(unsafe_code)]

mod commands;
mod error;
mod quit;

use tauri_plugin_log::{Target, TargetKind};

/// The crates under `designer-share`. They write down the IP address of the friend.
const NETWORK: [&str; 7] = [
    "iroh", "noq", "netwatch", "n0_", "hickory", "rustls", "tracing",
];

pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_window_state::Builder::new().build())
        // File dialogs, opened from Rust only: the webview has no permission.
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_log::Builder::new()
                .level(tauri_plugin_log::log::LevelFilter::Info)
                .filter(|record| !NETWORK.iter().any(|name| record.target().starts_with(name)))
                .targets([
                    Target::new(TargetKind::Stdout),
                    Target::new(TargetKind::LogDir { file_name: None }),
                    Target::new(TargetKind::Webview),
                ])
                .build(),
        )
        .manage(commands::plan::Draft::default())
        .manage(commands::calc::Running::default())
        .manage(commands::optimise::Designing::default())
        .manage(commands::share::Sharing::default())
        .manage(commands::Held::default())
        .manage(quit::Dutch::default())
        .on_window_event(quit::on_window_event)
        .invoke_handler(tauri::generate_handler![
            commands::recipes::recipe_list,
            commands::recipes::game_data_load,
            commands::recipes::game_data_reset,
            commands::release::release_open,
            commands::release::map_maker_open,
            commands::settings::language_use,
            commands::settings::settings_load,
            commands::settings::settings_save,
            commands::calc::plan_calculate,
            commands::calc::plan_calculate_stop,
            commands::calc::plan_summary,
            commands::optimise::optimise,
            commands::optimise::optimise_catalogue,
            commands::optimise::optimise_stop,
            commands::optimise::unlocked_import,
            commands::plan::plan_load,
            commands::plan::plan_sync,
            commands::plan::plan_save,
            commands::plan::plan_export,
            commands::plan::plan_import,
            commands::plan::picture_export,
            commands::plan::backup_list,
            commands::plan::backup_read,
            commands::share::share_start,
            commands::share::share_join,
            commands::share::share_send,
            commands::share::share_next,
            commands::share::share_stop,
        ]);
    #[cfg(target_os = "macos")]
    let builder = builder.menu(quit::menu).on_menu_event(quit::on_menu_event);
    builder
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                quit::on_exit(app);
            }
        });
}
