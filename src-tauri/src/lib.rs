//! Desktop shell for Bible Notes. All real work happens in `biblenotes-core`;
//! this file only wires it to the WebView through a handful of commands.

use biblenotes_core::{text::percent_decode, Core};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde_json::Value;
use std::sync::Mutex;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{Emitter, Manager, State};

struct AppState(Core, Mutex<Option<RecommendedWatcher>>);

/// Generic JSON command – see `biblenotes_core::api::Core::call` for the list.
#[tauri::command(async)]
fn api(state: State<'_, AppState>, cmd: String, args: Value) -> Result<Value, String> {
    state.0.call(&cmd, args)
}

#[tauri::command(async)]
fn note_read(state: State<'_, AppState>, path: String) -> Result<Response, String> {
    Ok(Response::new(state.0.read_note(&path)?))
}

fn header(req: &Request<'_>, name: &str) -> Result<String, String> {
    let v = req.headers().get(name).ok_or_else(|| format!("missing header {name}"))?;
    Ok(percent_decode(v.to_str().map_err(|e| e.to_string())?))
}

fn raw_body<'a>(req: &'a Request<'_>) -> Result<&'a [u8], String> {
    match req.body() {
        InvokeBody::Raw(b) => Ok(b),
        InvokeBody::Json(_) => Err("expected binary body".into()),
    }
}

#[tauri::command(async)]
fn note_write(state: State<'_, AppState>, request: Request<'_>) -> Result<Value, String> {
    state.0.write_note(&header(&request, "x-path")?, raw_body(&request)?)
}

#[tauri::command(async)]
fn module_import(state: State<'_, AppState>, request: Request<'_>) -> Result<Value, String> {
    state.0.import_module(&header(&request, "x-name")?, raw_body(&request)?)
}

/// Watch the notes folder, so notes that a sync service (Nextcloud, OneDrive, …) brings in
/// from another device show up – and an open note is refreshed. Event-driven (no polling).
#[tauri::command(async)]
fn watch_notes(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let root = state.0.notes_root();
    let handle = app.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(ev) = res else { return };
        if matches!(ev.kind, EventKind::Access(_)) {
            return;
        }
        // ignore temporary files (".name.part", sync clients' own files) – only notes and folders matter
        let relevant = ev.paths.iter().any(|p| {
            let name = p.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
            !name.starts_with('.') && !name.starts_with('~') && (name.to_ascii_lowercase().ends_with(".bnote") || p.extension().is_none())
        });
        if relevant {
            let _ = handle.emit("notes-changed", ());
        }
    })
    .map_err(|e| e.to_string())?;
    watcher.watch(&root, RecursiveMode::Recursive).map_err(|e| e.to_string())?;
    *state.1.lock().unwrap() = Some(watcher);
    Ok(())
}

/// Save an exported note (PDF / PNG) to the path the user picked in the Save dialog.
#[tauri::command(async)]
fn export_save(request: Request<'_>) -> Result<(), String> {
    let path = std::path::PathBuf::from(header(&request, "x-path")?);
    let ext = path.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase());
    if !path.is_absolute() || !matches!(ext.as_deref(), Some("pdf") | Some("png")) {
        return Err("Only PDF or PNG files can be exported.".into());
    }
    std::fs::write(&path, raw_body(&request)?).map_err(|e| e.to_string())
}

/// Open the notes or modules folder in Explorer.
#[tauri::command(async)]
fn open_folder(state: State<'_, AppState>, which: String) -> Result<(), String> {
    let path = match which.as_str() {
        "modules" => state.0.modules.dir().to_path_buf(),
        "notes" => {
            let v = state.0.call("notes_list", Value::Null)?;
            std::path::PathBuf::from(v["root"].as_str().unwrap_or_default())
        }
        _ => return Err("unknown folder".into()),
    };
    #[cfg(windows)]
    let program = "explorer";
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(all(unix, not(target_os = "macos")))]
    let program = "xdg-open";
    std::process::Command::new(program).arg(path).spawn().map(|_| ()).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            let docs = app.path().document_dir().or_else(|_| app.path().home_dir())?;
            let base = docs.join("Bible Notes");
            let config = app.path().app_config_dir()?;
            let core = Core::new(&config, base.join("Notes"), base.join("Modules"))?;
            if let Ok(res) = app.path().resource_dir() {
                if let Err(e) = core.modules.install_bundled(&res.join("modules")) {
                    eprintln!("could not install bundled modules: {e}");
                }
            }
            app.manage(AppState(core, Mutex::new(None)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![api, note_read, note_write, module_import, open_folder, export_save, watch_notes])
        .run(tauri::generate_context!())
        .expect("error while running Bible Notes");
}
