// Hide the console window on Windows release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use rsword_core::Library;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{Manager, State};

struct AppState {
    lib: Mutex<Library>,
    user_file: PathBuf,
}

/// The one engine entry point, identical to the web build's `Engine.rpc`.
#[tauri::command]
fn rpc(state: State<AppState>, cmd: String, args: Value) -> Value {
    state.lib.lock().unwrap().rpc(&cmd, &args)
}

/// Notes, highlights, bookmarks and settings live in one JSON file.
#[tauri::command]
fn user_load(state: State<AppState>) -> String {
    std::fs::read_to_string(&state.user_file).unwrap_or_else(|_| "{}".into())
}

#[tauri::command]
fn user_save(state: State<AppState>, data: String) -> Result<(), String> {
    if let Some(dir) = state.user_file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let tmp = state.user_file.with_extension("tmp");
    std::fs::write(&tmp, data).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, &state.user_file).map_err(|e| e.to_string())
}

fn data_dir(app: &tauri::App) -> PathBuf {
    let candidates = [
        app.path().resource_dir().ok().map(|d| d.join("data")),
        Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../data")),
    ];
    candidates
        .into_iter()
        .flatten()
        .find(|d| d.join("manifest.json").exists())
        .expect("Rust-Sword data folder not found")
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let data = data_dir(app);
            let user_file = app.path().app_data_dir()?.join("userdata.json");
            app.manage(AppState { lib: Mutex::new(Library::with_data_dir(data)), user_file });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![rpc, user_load, user_save])
        .run(tauri::generate_context!())
        .expect("error while running Rust-Sword");
}
