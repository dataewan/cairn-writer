// Prevents an extra console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use cairn_core::Vault;
use cairn_core::desk::Desk;
use cairn_core::embed::{Cache, DEFAULT_MODEL, DEFAULT_OLLAMA, Embeddings, Ollama};
use notify_debouncer_full::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_full::{DebounceEventResult, Debouncer, RecommendedCache, new_debouncer};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

/// Saved in `~/Library/Application Support/cairn/desk.json`.
#[derive(Default, Serialize, Deserialize)]
struct Config {
    vault: Option<PathBuf>,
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

/// The embeddings behind suggestions, built in the background.
enum Index {
    Building,
    Ready(Embeddings),
    Failed(String),
}

struct App {
    vault: Mutex<Option<Vault>>,
    index: Mutex<Index>,
    watcher: Mutex<Option<Debouncer<RecommendedWatcher, RecommendedCache>>>,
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
    *app.index.lock().unwrap() = Index::Building;
    reindex(&handle, path);
    Ok(info)
}

#[tauri::command]
fn list_notes(app: State<App>) -> Res<Vec<NoteSummary>> {
    with_vault(&app, |v| {
        Ok(v.notes().map(summary).collect())
    })
}

#[tauri::command]
fn list_desks(app: State<App>) -> Res<Vec<String>> {
    with_vault(&app, |v| Ok(Desk::list(v)))
}

#[tauri::command]
fn create_desk(app: State<App>, title: String) -> Res<String> {
    with_vault(&app, |v| Desk::create(v, &title).map_err(err))
}

/// Creates an empty note named with the current time, `YYYYMMDDHHMM-<slug>.md`, and returns
/// it. The vault is reloaded straight away so the note can be opened.
#[tauri::command]
fn create_note(app: State<App>, title: String) -> Res<NoteSummary> {
    let root = with_vault(&app, |v| Ok(v.root.clone()))?;
    let path = Vault::create_note(&root, &title, jiff::ZonedDateTime::now().datetime()).map_err(err)?;
    let vault = Vault::load(&root).map_err(err)?;
    let id = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default().to_string();
    let note = vault.note_by_name(&id).map(summary).ok_or("the new note didn't load")?;
    *app.vault.lock().unwrap() = Some(vault);
    Ok(note)
}

/// A Markdown file in the top level of the vault: the only files the editor may touch.
fn vault_file(app: &State<App>, path: &Path) -> Res<PathBuf> {
    let root = with_vault(app, |v| Ok(v.root.clone()))?;
    let root = root.canonicalize().map_err(err)?;
    let parent = path.parent().and_then(|p| p.canonicalize().ok());
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or_default();
    if parent.as_deref() != Some(root.as_path()) || !name.ends_with(".md") || name.starts_with('.') {
        return Err(format!("{} isn't a note or desk in the vault", path.display()));
    }
    Ok(root.join(name))
}

#[tauri::command]
fn read_file(app: State<App>, path: PathBuf) -> Res<String> {
    std::fs::read_to_string(vault_file(&app, &path)?).map_err(err)
}

/// Saves `text`, but only if the file still holds `base` (what the editor last read or saved).
/// Otherwise it changed on disk, e.g. in another editor, and the editor has to resolve the conflict.
#[tauri::command]
fn write_file(app: State<App>, path: PathBuf, text: String, base: String) -> Res<()> {
    let path = vault_file(&app, &path)?;
    let disk = std::fs::read_to_string(&path).map_err(err)?;
    if disk != base {
        return Err("conflict".into());
    }
    std::fs::write(&path, text).map_err(err)
}

fn embedder() -> Ollama {
    let host = std::env::var("OLLAMA_HOST").unwrap_or_else(|_| DEFAULT_OLLAMA.into());
    let model = std::env::var("CAIRN_EMBED_MODEL").unwrap_or_else(|_| DEFAULT_MODEL.into());
    Ollama::new(&host, &model)
}

/// (Re)builds the embeddings for the vault at `root` on a background thread. Only new or
/// changed notes are embedded, so after the first run this takes a moment.
fn reindex(handle: &AppHandle, root: PathBuf) {
    let handle = handle.clone();
    std::thread::spawn(move || {
        let result = (|| {
            let vault = Vault::load(&root).map_err(err)?;
            let embedder = embedder();
            let mut cache = Cache::open(None, cairn_core::embed::Embedder::model(&embedder)).map_err(err)?;
            Embeddings::build(&vault, &embedder, &mut cache, |_, _| {}).map_err(err)
        })();
        let ready = result.is_ok();
        *handle.state::<App>().index.lock().unwrap() = match result {
            Ok(e) => Index::Ready(e),
            Err(e) => Index::Failed(e),
        };
        let _ = handle.emit("index-changed", ready);
    });
}

#[derive(Serialize)]
struct Suggestion {
    #[serde(flatten)]
    note: NoteSummary,
    score: f32,
}

fn summary(n: &cairn_core::Note) -> NoteSummary {
    NoteSummary {
        id: n.id.to_string(),
        title: n.title.clone(),
        created: n.created.map(|d| d.strftime("%Y-%m-%d").to_string()),
        private: n.private,
        excerpt: n.excerpt.clone(),
        path: n.path.clone(),
    }
}

/// Notes related to `text`, leaving out the ids in `exclude`. Fails with "indexing" while the
/// embeddings are still being built.
#[tauri::command]
fn suggest(app: State<App>, text: String, exclude: Vec<String>, n: usize) -> Res<Vec<Suggestion>> {
    let index = app.index.lock().unwrap();
    let embeddings = match &*index {
        Index::Building => return Err("indexing".into()),
        Index::Failed(e) => return Err(e.clone()),
        Index::Ready(e) => e,
    };
    with_vault(&app, |v| {
        let results = embeddings
            .similar_to_text(v, &embedder(), &text, n, |note| exclude.iter().any(|x| x == note.id.as_str()))
            .map_err(err)?;
        Ok(results.into_iter().map(|s| Suggestion { note: summary(s.note), score: s.score }).collect())
    })
}

#[tauri::command]
fn note_body(app: State<App>, id: String) -> Res<String> {
    with_vault(&app, |v| {
        let note = v.note_by_name(&id).ok_or_else(|| format!("no note {id}"))?;
        std::fs::read_to_string(&note.path).map_err(err)
    })
}

/// Reloads the vault whenever a note or desk changes, then tells the UI.
fn watch(handle: &AppHandle, root: &Path) -> Res<Debouncer<RecommendedWatcher, RecommendedCache>> {
    let root = root.to_path_buf();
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
            p.extension().is_some_and(|x| x == "md") && p.parent() == Some(watched_root.as_path())
        });
        if !relevant {
            return;
        }
        if let Ok(vault) = Vault::load(&watched_root) {
            *handle.state::<App>().vault.lock().unwrap() = Some(vault);
            let _ = handle.emit("vault-changed", ());
            reindex(&handle, watched_root.clone());
        }
    })
    .map_err(err)?;
    debouncer.watch(&root, RecursiveMode::NonRecursive).map_err(err)?;
    Ok(debouncer)
}

fn main() {
    let config = Config::load();
    let root = std::env::var_os("ZETTELKASTENDIR").map(PathBuf::from).or(config.vault);
    let vault = root.as_deref().and_then(|r| Vault::load(r).ok());

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(App { vault: Mutex::new(vault), index: Mutex::new(Index::Building), watcher: Mutex::new(None) })
        .setup(|app| {
            let handle = app.handle().clone();
            let root = handle.state::<App>().vault.lock().unwrap().as_ref().map(|v| v.root.clone());
            if let Some(root) = root {
                reindex(&handle, root.clone());
                match watch(&handle, &root) {
                    Ok(w) => *handle.state::<App>().watcher.lock().unwrap() = Some(w),
                    Err(e) => eprintln!("can't watch {}: {e}", root.display()),
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![vault_info, set_vault, list_notes, list_desks, create_desk, create_note, suggest, note_body, read_file, write_file])
        .run(tauri::generate_context!())
        .expect("error while running Cairn Desk");
}
