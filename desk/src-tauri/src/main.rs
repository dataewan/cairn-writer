// Prevents an extra console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod nvim;

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use cairn_core::Vault;
use cairn_core::desk::{DESKS_DIR, Desk};
use notify_debouncer_full::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_full::{DebounceEventResult, Debouncer, RecommendedCache, new_debouncer};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

/// Saved in `~/Library/Application Support/cairn/desk.json`.
#[derive(Default, Serialize, Deserialize)]
struct Config {
    vault: Option<PathBuf>,
    nvim: Option<PathBuf>,
}

fn data_dir() -> PathBuf {
    dirs::data_dir().unwrap_or_else(std::env::temp_dir).join("cairn")
}

impl Config {
    fn path() -> PathBuf {
        data_dir().join("desk.json")
    }

    fn load() -> Config {
        std::fs::read_to_string(Config::path()).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
    }

    fn save(&self) -> Result<(), String> {
        std::fs::create_dir_all(data_dir()).map_err(|e| e.to_string())?;
        std::fs::write(Config::path(), serde_json::to_string_pretty(self).unwrap()).map_err(|e| e.to_string())
    }
}

struct App {
    vault: Mutex<Option<Vault>>,
    watcher: Mutex<Option<Debouncer<RecommendedWatcher, RecommendedCache>>>,
    nvim: Mutex<nvim::Nvim>,
}

type Res<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

#[derive(Serialize)]
struct VaultInfo {
    root: PathBuf,
    notes: usize,
}

#[derive(Serialize)]
struct NoteSummary {
    id: String,
    title: String,
    created: Option<String>,
    private: bool,
    excerpt: String,
    path: PathBuf,
}

fn with_vault<T>(app: &State<App>, f: impl FnOnce(&Vault) -> Res<T>) -> Res<T> {
    let guard = app.vault.lock().unwrap();
    f(guard.as_ref().ok_or("no vault open")?)
}

#[tauri::command]
fn vault_info(app: State<App>) -> Option<VaultInfo> {
    let guard = app.vault.lock().unwrap();
    guard.as_ref().map(|v| VaultInfo { root: v.root.clone(), notes: v.notes().count() })
}

#[tauri::command]
fn set_vault(handle: AppHandle, app: State<App>, path: PathBuf) -> Res<VaultInfo> {
    let vault = Vault::load(&path).map_err(err)?;
    if vault.notes().count() == 0 {
        return Err(format!("{} has no YYYYMMDDHHMM-slug.md notes", path.display()));
    }
    let mut config = Config::load();
    config.vault = Some(path.clone());
    config.save()?;
    let info = VaultInfo { root: vault.root.clone(), notes: vault.notes().count() };
    *app.vault.lock().unwrap() = Some(vault);
    *app.watcher.lock().unwrap() = watch(&handle, &path).ok();
    Ok(info)
}

#[tauri::command]
fn list_notes(app: State<App>) -> Res<Vec<NoteSummary>> {
    with_vault(&app, |v| {
        Ok(v.notes()
            .map(|n| NoteSummary {
                id: n.id.to_string(),
                title: n.title.clone(),
                created: n.created.map(|d| d.strftime("%Y-%m-%d").to_string()),
                private: n.private,
                excerpt: n.excerpt.clone(),
                path: n.path.clone(),
            })
            .collect())
    })
}

#[tauri::command]
fn list_desks(app: State<App>) -> Res<Vec<String>> {
    with_vault(&app, |v| Ok(Desk::list(v)))
}

#[tauri::command]
fn open_desk(app: State<App>, name: String) -> Res<Desk> {
    with_vault(&app, |v| Desk::load(v, &name).map_err(err))
}

#[tauri::command]
fn note_body(app: State<App>, id: String) -> Res<String> {
    with_vault(&app, |v| {
        let note = v.note_by_name(&id).ok_or_else(|| format!("no note {id}"))?;
        std::fs::read_to_string(&note.path).map_err(err)
    })
}

#[tauri::command]
fn open_in_nvim(app: State<App>, path: PathBuf, line: Option<usize>) -> Res<()> {
    app.nvim.lock().unwrap().open(&path, line.unwrap_or(1))
}

/// Reloads the vault whenever a note or desk changes, then tells the UI.
fn watch(handle: &AppHandle, root: &Path) -> Res<Debouncer<RecommendedWatcher, RecommendedCache>> {
    let root = root.to_path_buf();
    let desks = root.join(DESKS_DIR);
    let handle = handle.clone();
    let watched_root = root.clone();
    let mut debouncer = new_debouncer(Duration::from_millis(200), None, move |result: DebounceEventResult| {
        let events = match result {
            Ok(events) => events,
            Err(errors) => {
                eprintln!("watch errors: {errors:?}");
                return;
            }
        };

        let relevant = events.iter().flat_map(|e| e.paths.iter()).any(|p| {
            p.extension().is_some_and(|x| x == "md") && (p.parent() == Some(watched_root.as_path()) || p.parent() == Some(desks.as_path()))
        });
        if !relevant {
            return;
        }
        if let Ok(vault) = Vault::load(&watched_root) {
            *handle.state::<App>().vault.lock().unwrap() = Some(vault);
            let _ = handle.emit("vault-changed", ());
        }
    })
    .map_err(err)?;
    // Recursive so a desks/ folder created later is noticed; .git churn is filtered out above.
    debouncer.watch(&root, RecursiveMode::Recursive).map_err(err)?;
    Ok(debouncer)
}

fn main() {
    let config = Config::load();
    let root = std::env::var_os("ZETTELKASTENDIR").map(PathBuf::from).or(config.vault);
    let vault = root.as_deref().and_then(|r| Vault::load(r).ok());

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(App { vault: Mutex::new(vault), watcher: Mutex::new(None), nvim: Mutex::new(nvim::Nvim::new(&data_dir(), config.nvim)) })
        .setup(|app| {
            let handle = app.handle().clone();
            let root = handle.state::<App>().vault.lock().unwrap().as_ref().map(|v| v.root.clone());
            if let Some(root) = root {
                match watch(&handle, &root) {
                    Ok(w) => *handle.state::<App>().watcher.lock().unwrap() = Some(w),
                    Err(e) => eprintln!("can't watch {}: {e}", root.display()),
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![vault_info, set_vault, list_notes, list_desks, open_desk, note_body, open_in_nvim])
        .run(tauri::generate_context!())
        .expect("error while running Cairn Desk");
}
