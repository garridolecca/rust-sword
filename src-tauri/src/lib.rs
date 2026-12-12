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
    /// Google sign-in token (refresh token), kept apart from user data
    auth_file: PathBuf,
    /// one-shot loopback listener for the Google sign-in redirect
    oauth: Mutex<Option<std::net::TcpListener>>,
}

// ------------------------------------------------------------ Google sign-in
// Installed-app OAuth (RFC 8252): the app listens once on 127.0.0.1:<random
// port>, the system browser signs in and redirects there with ?code=…, the
// web view exchanges the code (PKCE) for tokens. Same code on desktop and Android.

#[tauri::command]
fn oauth_listen(state: State<AppState>) -> Result<u16, String> {
    let l = std::net::TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = l.local_addr().map_err(|e| e.to_string())?.port();
    *state.oauth.lock().unwrap() = Some(l);
    Ok(port)
}

/// Wait (max 5 min) for the browser to come back; returns the query string.
#[tauri::command]
async fn oauth_wait(state: State<'_, AppState>) -> Result<String, String> {
    let l = state.oauth.lock().unwrap().take().ok_or("sign-in was not started")?;
    tauri::async_runtime::spawn_blocking(move || wait_for_redirect(l))
        .await
        .map_err(|e| e.to_string())?
}

fn wait_for_redirect(l: std::net::TcpListener) -> Result<String, String> {
    use std::io::{Read, Write};
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(300);
    l.set_nonblocking(true).map_err(|e| e.to_string())?;
    while std::time::Instant::now() < deadline {
        match l.accept() {
            Ok((mut sock, _)) => {
                let _ = sock.set_nonblocking(false);
                let _ = sock.set_read_timeout(Some(std::time::Duration::from_secs(5)));
                let mut buf = [0u8; 8192];
                let n = sock.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let path = req.split_whitespace().nth(1).unwrap_or("/");
                let Some(query) = path.split_once('?').map(|(_, q)| q.to_string()) else {
                    let _ = sock.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
                    continue; // favicon and friends
                };
                let ok = query.contains("code=");
                let body = format!(
                    "<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width'>                     <title>Rust-Sword</title><body style='font:18px system-ui;text-align:center;padding:60px 20px'>                     <h2>{}</h2><p>{}</p></body>",
                    if ok { "Signed in to Google Drive" } else { "Sign-in cancelled" },
                    if ok { "You can close this tab and return to Rust-Sword." } else { "Return to Rust-Sword and try again." }
                );
                let _ = sock.write_all(
                    format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body)
                        .as_bytes(),
                );
                return Ok(query);
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => std::thread::sleep(std::time::Duration::from_millis(150)),
            Err(e) => return Err(e.to_string()),
        }
    }
    Err("sign-in timed out".into())
}

#[tauri::command]
fn auth_load(state: State<AppState>) -> String {
    std::fs::read_to_string(&state.auth_file).unwrap_or_default()
}

#[tauri::command]
fn auth_save(state: State<AppState>, data: String) -> Result<(), String> {
    if data.is_empty() {
        let _ = std::fs::remove_file(&state.auth_file);
        return Ok(());
    }
    if let Some(dir) = state.auth_file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    std::fs::write(&state.auth_file, data).map_err(|e| e.to_string())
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
        .plugin(tauri_plugin_http::init())
        .setup(|app| {
            #[cfg(desktop)]
            {
                // self-update (signed releases from GitHub)
                app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
                app.handle().plugin(tauri_plugin_process::init())?;
            }
            let data = data_dir(app);
            let app_dir = app.path().app_data_dir()?;
            let user_file = app_dir.join("userdata.json");
            let modules_dir = app_dir.join("modules");
            let mut lib = match data {
                Some(d) => Library::with_data_dir(d),
                None => Library::new(),
            };
            lib.set_modules_dir(&modules_dir);
            let auth_file = app_dir.join("sync-auth.json");
            app.manage(AppState { lib: Mutex::new(lib), user_file, modules_dir, auth_file, oauth: Mutex::new(None) });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![rpc, user_load, user_save, module_save, module_remove, module_files, oauth_listen, oauth_wait, auth_load, auth_save])
        .run(tauri::generate_context!())
        .expect("error while running Rust-Sword");
}
