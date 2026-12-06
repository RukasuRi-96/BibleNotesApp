//! Desktop shell for Bible Notes. All real work happens in `biblenotes-core`;
//! this file only wires it to the WebView through a handful of commands.

use biblenotes_core::update::{self, UpdateInfo};
use biblenotes_core::{text::percent_decode, Core};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Emitter, Manager, State};

struct AppState(Core, Mutex<Option<RecommendedWatcher>>);

/// A downloaded and verified update, waiting to be installed.
struct PendingUpdate {
    path: PathBuf,
    sha256: String,
    install_on_exit: bool,
}

#[derive(Default)]
struct Updates(Mutex<Option<PendingUpdate>>);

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

// ------------------------------------------------------------------ updates (see biblenotes_core::update)

fn updates_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_cache_dir().map(|d| d.join("updates")).map_err(|e| e.to_string())
}

/// Is a newer version published? Returns `{ current, update }` (`update` is null when up to date).
#[tauri::command]
async fn update_check(app: AppHandle) -> Result<Value, String> {
    let current = app.package_info().version.to_string();
    let cur = current.clone();
    let found = tauri::async_runtime::spawn_blocking(move || update::check(&cur)).await.map_err(|e| e.to_string())??;
    Ok(serde_json::json!({ "current": current, "update": found }))
}

/// Download and verify an update; it is installed by `update_install_now`, or when the app
/// closes if `install_on_exit` is set.
#[tauri::command]
async fn update_download(app: AppHandle, info: UpdateInfo, install_on_exit: bool) -> Result<String, String> {
    let dir = updates_dir(&app)?;
    let i = info.clone();
    let path = tauri::async_runtime::spawn_blocking(move || {
        let p = update::download(&i, &dir)?;
        update::clean(&dir, Some(&p));
        Ok::<_, String>(p)
    })
    .await
    .map_err(|e| e.to_string())??;
    *app.state::<Updates>().0.lock().unwrap() = Some(PendingUpdate { path, sha256: info.sha256, install_on_exit });
    Ok(info.version)
}

#[tauri::command]
fn update_set_auto(state: State<'_, Updates>, install_on_exit: bool) {
    if let Some(p) = state.0.lock().unwrap().as_mut() {
        p.install_on_exit = install_on_exit;
    }
}

/// Install the downloaded update now; the app closes and starts again when it is done.
/// (The notes are saved by the page before it calls this.)
#[tauri::command]
fn update_install_now(app: AppHandle, state: State<'_, Updates>) -> Result<(), String> {
    let pending = state.0.lock().unwrap().take().ok_or("No update has been downloaded yet.")?;
    run_installer(&pending, true)?;
    app.exit(0);
    Ok(())
}

/// Start the installer: with a small progress window and a restart afterwards, or silently
/// (when the app is being closed anyway). The installer itself waits for the app to close.
fn run_installer(p: &PendingUpdate, restart: bool) -> Result<(), String> {
    update::verify_file(&p.path, &p.sha256)?;
    #[cfg(windows)]
    {
        let args: &[&str] = if restart { &["/P", "/R", "/UPDATE"] } else { &["/S", "/UPDATE"] };
        std::process::Command::new(&p.path).args(args).spawn().map(|_| ()).map_err(|e| format!("The update could not be started: {e}"))
    }
    #[cfg(not(windows))]
    {
        let _ = restart;
        Err("Updates can only be installed on Windows.".into())
    }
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
            app.manage(Updates::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            api,
            note_read,
            note_write,
            module_import,
            open_folder,
            export_save,
            watch_notes,
            update_check,
            update_download,
            update_set_auto,
            update_install_now
        ])
        .build(tauri::generate_context!())
        .expect("error while starting Bible Notes")
        .run(|app, event| {
            // a downloaded update is installed quietly once the app has closed
            if let tauri::RunEvent::Exit = event {
                let pending = app.state::<Updates>().0.lock().unwrap().take();
                if let Some(p) = pending.filter(|p| p.install_on_exit) {
                    if let Err(e) = run_installer(&p, false) {
                        eprintln!("update not installed: {e}");
                    }
                }
            }
        });
}
