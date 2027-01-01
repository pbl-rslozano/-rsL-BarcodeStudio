// No console window beside the app on Windows.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;

use tauri::Manager;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_sql::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            files::fs_probe,
            files::fs_list,
            files::fs_mkdir,
            files::fs_read,
            files::fs_create,
            files::fs_replace,
            files::fs_link,
            files::fs_copy_new,
            files::fs_rename,
            files::fs_remove,
            files::fs_size,
            files::fs_sweep,
            files::save_report,
        ])
        .run(tauri::generate_context!())
        .expect("the app could not start");
}
