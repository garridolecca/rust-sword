//! Rust-Sword app shell (desktop and Android).

use rsword_core::Library;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{Manager, State};

struct AppState {
    lib: Mutex<Library>,
    user_file: PathBuf,
    modules_dir: PathBuf,
}

fn safe(part: &str) -> Result<&str, String> {
    let ok = !part.is_empty() && part.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)) && !part.contains("..");
    if ok { Ok(part) } else { Err(format!("invalid name {part}")) }
}

/// Store one downloaded module file (`<modules>/<id>/<name>`); the web view
/// downloads and decompresses, Rust only writes to disk.
#[tauri::command]
fn module_save(state: State<AppState>, id: String, name: String, data: String) -> Result<(), String> {
    let dir = state.modules_dir.join(safe(&id)?);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    std::fs::write(dir.join(safe(&name)?), data).map_err(|e| e.to_string())
}

#[tauri::command]
fn module_remove(state: State<AppState>, id: String) -> Result<(), String> {
    let dir = state.modules_dir.join(safe(&id)?);
    if dir.exists() {
        std::fs::remove_dir_all(dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Which book files of a module are already on disk.
#[tauri::command]
fn module_files(state: State<AppState>, id: String) -> Result<Vec<String>, String> {
    let dir = state.modules_dir.join(safe(&id)?);
    let Ok(rd) = std::fs::read_dir(dir) else { return Ok(vec![]) };
    Ok(rd.filter_map(|e| e.ok().map(|e| e.file_name().to_string_lossy().into_owned())).collect())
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

/// Bundled data folder. On Android the data ships inside the web assets and
/// the WebAssembly engine reads it there, so none is needed here.
fn data_dir(app: &tauri::App) -> Option<PathBuf> {
    let candidates = [
        app.path().resource_dir().ok().map(|d| d.join("data")),
        Some(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../data")),
    ];
    candidates.into_iter().flatten().find(|d| d.join("manifest.json").exists())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data = data_dir(app);
            let app_dir = app.path().app_data_dir()?;
            let user_file = app_dir.join("userdata.json");
            let modules_dir = app_dir.join("modules");
            let mut lib = match data {
                Some(d) => Library::with_data_dir(d),
                None => Library::new(),
            };
            lib.set_modules_dir(&modules_dir);
            app.manage(AppState { lib: Mutex::new(lib), user_file, modules_dir });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![rpc, user_load, user_save, module_save, module_remove, module_files])
        .run(tauri::generate_context!())
        .expect("error while running Rust-Sword");
}
