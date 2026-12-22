// Prevents an extra console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ask;
mod capture;
mod reader;

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use cairn_core::Vault;
use cairn_core::draft::Draft;
use cairn_core::embed::{Cache, DEFAULT_MODEL, DEFAULT_OLLAMA, Embeddings, Ollama};
use notify_debouncer_full::notify::{RecommendedWatcher, RecursiveMode};
use notify_debouncer_full::{DebounceEventResult, Debouncer, RecommendedCache, new_debouncer};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

/// Saved in `~/Library/Application Support/cairn/writer.json`.
#[derive(Default, Serialize, Deserialize)]
struct Config {
    vault: Option<PathBuf>,
    /// Model for Ask Claude, e.g. "sonnet"; your Claude Code default when unset.
    ask_model: Option<String>,
}

fn data_dir() -> PathBuf {
    dirs::data_dir().unwrap_or_else(std::env::temp_dir).join("cairn")
}

impl Config {
    fn path() -> PathBuf {
        data_dir().join("writer.json")
    }

    /// Falls back to `desk.json`, the name before the app was called Cairn Writer.
    fn load() -> Config {
        [Config::path(), data_dir().join("desk.json")]
            .iter()
            .find_map(|p| std::fs::read_to_string(p).ok())
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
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
    /// Vectors made for grouping notes by topic, for the Landscape. Built after `index`.
    topics: Mutex<Index>,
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

/// Lets the window load files from the notes folder (and folders in it) through the asset
/// protocol, so images in notes show. Nothing outside the folder can be loaded this way.
fn allow_images(handle: &AppHandle, root: &Path) {
    if let Err(e) = handle.asset_protocol_scope().allow_directory(root, true) {
        eprintln!("can't show images from {}: {e}", root.display());
    }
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
    allow_images(&handle, &path);
    *app.watcher.lock().unwrap() = watch(&handle, &path).ok();
    *app.index.lock().unwrap() = Index::Building;
    *app.topics.lock().unwrap() = Index::Building;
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
fn list_drafts(app: State<App>) -> Res<Vec<String>> {
    with_vault(&app, |v| Ok(Draft::list(v)))
}

#[tauri::command]
fn create_draft(app: State<App>, title: String) -> Res<String> {
    with_vault(&app, |v| Draft::create(v, &title).map_err(err))
}

/// Creates an empty note named with the current time, `YYYYMMDDHHMM-<slug>.md`, and returns
/// it. The vault is reloaded straight away so the note can be opened.
#[tauri::command]
fn create_note(app: State<App>, title: String, body: Option<String>) -> Res<NoteSummary> {
    let root = with_vault(&app, |v| Ok(v.root.clone()))?;
    let path = Vault::create_note(&root, &title, jiff::ZonedDateTime::now().datetime()).map_err(err)?;
    if let Some(body) = body {
        std::fs::write(&path, body).map_err(err)?;
    }
    let vault = Vault::load(&root).map_err(err)?;
    let id = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default().to_string();
    let note = vault.note_by_name(&id).map(summary).ok_or("the new note didn't load")?;
    *app.vault.lock().unwrap() = Some(vault);
    Ok(note)
}

/// The note that already has `url` in it, if any: a link isn't made into a second note.
#[tauri::command]
fn note_with_url(app: State<App>, url: String) -> Res<Option<NoteSummary>> {
    with_vault(&app, |v| Ok(capture::existing_note(v, &url).and_then(|id| v.note_by_name(&id).map(summary))))
}

/// A Markdown file in the top level of the vault: the only files the editor may touch.
fn vault_file(app: &State<App>, path: &Path) -> Res<PathBuf> {
    let root = with_vault(app, |v| Ok(v.root.clone()))?;
    let root = root.canonicalize().map_err(err)?;
    let parent = path.parent().and_then(|p| p.canonicalize().ok());
    let name = path.file_name().and_then(|n| n.to_str()).unwrap_or_default();
    if parent.as_deref() != Some(root.as_path()) || !name.ends_with(".md") || name.starts_with('.') {
        return Err(format!("{} isn't a note or draft in the vault", path.display()));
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
/** How long the notes must be left alone, after a change on disk, before they're embedded again. */
const REINDEX_AFTER: Duration = Duration::from_secs(3);
/** Counts changes on disk, so a wait for quiet can tell whether another change came meanwhile. */
static CHANGES: AtomicU64 = AtomicU64::new(0);

/**
 * Embeds the notes again once there have been no changes for a few seconds. Autosave writes the
 * open note every pause in typing; embedding (through Ollama) each time competed with the typing.
 */
fn reindex_when_quiet(handle: &AppHandle, root: PathBuf) {
    let change = CHANGES.fetch_add(1, Ordering::SeqCst) + 1;
    let handle = handle.clone();
    std::thread::spawn(move || {
        std::thread::sleep(REINDEX_AFTER);
        if CHANGES.load(Ordering::SeqCst) == change {
            reindex(&handle, root);
        }
    });
}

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
        // Then the Landscape's vectors, which nothing else waits on.
        let topics = (|| {
            let vault = Vault::load(&root).map_err(err)?;
            let embedder = embedder();
            let mut cache = Cache::open_for(None, cairn_core::embed::Embedder::model(&embedder), cairn_core::embed::Task::Clustering).map_err(err)?;
            Embeddings::build(&vault, &embedder, &mut cache, |_, _| {}).map_err(err)
        })();
        *handle.state::<App>().topics.lock().unwrap() = match topics {
            Ok(e) => Index::Ready(e),
            Err(e) => Index::Failed(e),
        };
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

#[derive(Serialize)]
struct Neighbourhood {
    linked: Vec<LinkedNote>,
    more_linked: usize,
    similar: Vec<NearNote>,
    /// Embeddings aren't ready, so there are links but no similar notes yet.
    indexing: bool,
}

#[derive(Serialize)]
struct LinkedNote {
    #[serde(flatten)]
    note: NoteSummary,
    out: bool,
    back: bool,
    label: String,
    score: f32,
}

#[derive(Serialize)]
struct NearNote {
    #[serde(flatten)]
    note: NoteSummary,
    score: f32,
    nearest: Option<String>,
}

/// The notes around a note (`id`), or around a draft's `text` and the note ids it `links` to:
/// linked notes, and similar notes not linked yet.
#[tauri::command]
fn neighbourhood(app: State<App>, id: Option<String>, text: Option<String>, links: Vec<String>, max_linked: usize, max_similar: usize) -> Res<Neighbourhood> {
    use cairn_core::neighbourhood::{Centre, neighbourhood};
    let index = app.index.lock().unwrap();
    let (embeddings, indexing) = match &*index {
        Index::Ready(e) => (Some(e), false),
        Index::Building => (None, true),
        Index::Failed(e) => return Err(e.clone()),
    };
    let embedder = embedder();
    with_vault(&app, |v| {
        let id = id.map(|i| v.note_by_name(&i).map(|n| n.id.clone()).ok_or(format!("no note {i}"))).transpose()?;
        let links: Vec<_> = links.iter().filter_map(|l| v.note_by_name(l).map(|n| n.id.clone())).collect();
        let centre = match (&id, &text) {
            (Some(id), _) => Centre::Note(id),
            (None, Some(text)) => Centre::Text { text, links: &links },
            (None, None) => return Err("nothing to centre on".into()),
        };
        let n = neighbourhood(v, embeddings.map(|e| (e, &embedder as _)), centre, max_linked, max_similar).map_err(err)?;
        Ok(Neighbourhood {
            linked: n.linked.into_iter().map(|l| LinkedNote { note: summary(l.note), out: l.out, back: l.back, label: l.label, score: l.score }).collect(),
            more_linked: n.more_linked,
            similar: n.similar.into_iter().map(|s| NearNote { note: summary(s.note), score: s.score, nearest: s.nearest.map(|i| i.as_str().to_string()) }).collect(),
            indexing,
        })
    })
}

/// A note on the Landscape: its vector and what it links to.
#[derive(Serialize)]
struct LandscapeNote {
    #[serde(flatten)]
    note: NoteSummary,
    /// The ids of the notes it links to.
    links: Vec<String>,
    vector: Vec<f32>,
}

#[derive(Serialize)]
struct Landscape {
    notes: Vec<LandscapeNote>,
    /// The embeddings are still being built: try again shortly.
    indexing: bool,
}

/// Every note with its embedding, for the Landscape. Notes without one yet are left out.
#[tauri::command]
fn landscape(app: State<App>) -> Res<Landscape> {
    let index = app.topics.lock().unwrap();
    let embeddings = match &*index {
        Index::Ready(e) => e,
        Index::Building => return Ok(Landscape { notes: vec![], indexing: true }),
        Index::Failed(e) => return Err(e.clone()),
    };
    with_vault(&app, |v| {
        let mut notes: Vec<_> = v
            .notes()
            .filter_map(|n| {
                let vector = embeddings.vector(&n.id)?;
                let mut links: Vec<String> = n.links.iter().filter_map(|l| match &l.target {
                    cairn_core::LinkTarget::Note(id) if *id != n.id => Some(id.to_string()),
                    _ => None,
                }).collect();
                links.sort();
                links.dedup();
                // Four decimals is plenty for laying out, and halves what crosses to the UI.
                Some(LandscapeNote { note: summary(n), links, vector: vector.iter().map(|x| (x * 1e4).round() / 1e4).collect() })
            })
            .collect();
        // A fixed order, so the same vault always lays out the same way.
        notes.sort_by(|a, b| a.note.id.cmp(&b.note.id));
        Ok(Landscape { notes, indexing: false })
    })
}

/// Names for groups of notes (the Landscape's topics): the `n` words that set each group apart.
#[tauri::command]
fn topic_words(app: State<App>, groups: Vec<Vec<String>>, n: usize) -> Res<Vec<Vec<String>>> {
    with_vault(&app, |v| {
        let groups: Vec<Vec<cairn_core::NoteId>> = groups.iter().map(|g| g.iter().filter_map(|id| v.note_by_name(id).map(|n| n.id.clone())).collect()).collect();
        Ok(cairn_core::topics::topic_keywords(v, &groups, n))
    })
}

#[tauri::command]
fn ask_size(app: State<App>, request: ask::Request) -> Res<ask::Size> {
    with_vault(&app, |v| Ok(ask::size(v, &request)))
}

/// Asks Claude about a section. Runs off the main thread: it takes several seconds.
#[tauri::command]
async fn ask_claude(app: State<'_, App>, request: ask::Request) -> Res<Vec<ask::Point>> {
    let root = with_vault(&app, |v| Ok(v.root.clone()))?;
    tauri::async_runtime::spawn_blocking(move || {
        let vault = Vault::load(&root).map_err(err)?;
        ask::ask(&vault, &request, &data_dir(), Config::load().ask_model.as_deref())
    })
    .await
    .map_err(err)?
}

/// App state the UI keeps as JSON in the data folder: the Ask Claude history and the shelf.
const STORES: &[&str] = &["asks", "shelf", "captures"];

fn store_path(name: &str) -> Res<PathBuf> {
    if !STORES.contains(&name) {
        return Err(format!("unknown store {name}"));
    }
    Ok(data_dir().join(format!("{name}.json")))
}

/// A saved store's JSON, or `[]` if there's none yet.
#[tauri::command]
fn load_store(name: String) -> Res<String> {
    Ok(std::fs::read_to_string(store_path(&name)?).unwrap_or_else(|_| "[]".into()))
}

#[tauri::command]
fn save_store(name: String, json: String) -> Res<()> {
    let path = store_path(&name)?;
    std::fs::create_dir_all(data_dir()).map_err(err)?;
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, json).map_err(err)?;
    std::fs::rename(tmp, path).map_err(err)
}

/// Asks Claude to draft a note from a URL or a file. Takes a while, so runs off the main thread.
#[tauri::command]
async fn capture_draft(app: State<'_, App>, source: String) -> Res<capture::Draft> {
    let root = with_vault(&app, |v| Ok(v.root.clone()))?;
    tauri::async_runtime::spawn_blocking(move || {
        let vault = Vault::load(&root).map_err(err)?;
        capture::draft(&vault, &source, &data_dir(), Config::load().ask_model.as_deref())
    })
    .await
    .map_err(err)?
}

/// Saves a captured note: fills in `existing` if given, otherwise makes a new note. A PDF is
/// copied into the vault next to the note, and the note starts with a link to it.
#[tauri::command]
fn save_capture(app: State<App>, source: String, title: String, body: String, links: Vec<String>, existing: Option<String>) -> Res<NoteSummary> {
    let root = with_vault(&app, |v| Ok(v.root.clone()))?;
    let link_titles: Vec<(String, String)> = with_vault(&app, |v| {
        Ok(links.iter().filter_map(|id| v.note_by_name(id).map(|n| (id.clone(), n.title.clone()))).collect())
    })?;
    let id = match existing {
        Some(id) => {
            let path = with_vault(&app, |v| v.note_by_name(&id).map(|n| n.path.clone()).ok_or_else(|| format!("no note {id}")))?;
            let current = std::fs::read_to_string(&path).map_err(err)?;
            let added = capture::note_text("", &body, &link_titles);
            std::fs::write(&path, format!("{}\n\n{}", current.trim_end(), added.trim_start()))
                .map_err(err)?;
            id
        }
        None => {
            let path = Vault::create_note(&root, &title, jiff::ZonedDateTime::now().datetime()).map_err(err)?;
            let stem = path.file_stem().and_then(|s| s.to_str()).unwrap_or_default().to_string();
            let is_pdf = !capture::is_url(&source) && source.trim().to_lowercase().ends_with(".pdf");
            let copied = if is_pdf {
                let name = format!("{stem}.pdf");
                std::fs::copy(source.trim(), root.join(&name)).map_err(|e| format!("Can't copy the PDF into the vault: {e}"))?;
                Some(name)
            } else {
                None
            };
            let text = capture::note_text(&capture::source_line(&source, copied.as_deref()), &body, &link_titles);
            std::fs::write(&path, text).map_err(err)?;
            stem
        }
    };
    let vault = Vault::load(&root).map_err(err)?;
    let note = vault.note_by_name(&id).map(summary).ok_or("the note didn't load")?;
    *app.vault.lock().unwrap() = Some(vault);
    Ok(note)
}

/// Opens a file that sits in the vault folder (e.g. a captured PDF) in its usual app.
#[tauri::command]
fn open_vault_file(app: State<App>, name: String) -> Res<()> {
    let root = with_vault(&app, |v| Ok(v.root.clone()))?;
    let file = Path::new(&name).file_name().ok_or("not a file name")?;
    let path = root.join(file);
    if !path.is_file() {
        return Err(format!("{} isn't in the vault", name));
    }
    std::process::Command::new("open").arg(path).status().map_err(err)?;
    Ok(())
}

#[tauri::command]
fn edit_capture_instructions() -> Res<()> {
    let path = capture::instructions_path(&data_dir())?;
    std::process::Command::new("open").arg("-t").arg(path).status().map_err(err)?;
    Ok(())
}

/// Opens the Ask Claude instructions in a text editor.
#[tauri::command]
fn edit_ask_instructions(mode: Option<String>) -> Res<()> {
    let mode = if mode.as_deref() == Some("shelf") { ask::Mode::Shelf } else { ask::Mode::Section };
    let path = ask::instructions_path(&data_dir(), mode)?;
    std::process::Command::new("open").arg("-t").arg(path).status().map_err(err)?;
    Ok(())
}

#[derive(Serialize)]
struct SearchHit {
    #[serde(flatten)]
    note: NoteSummary,
    /// Text around the first match.
    snippet: String,
}

/// Notes containing every word of `query` (in the title or text, ignoring case), newest first.
#[tauri::command]
fn search(app: State<App>, query: String, n: usize) -> Res<Vec<SearchHit>> {
    let words: Vec<String> = query.split_whitespace().map(str::to_lowercase).collect();
    if words.is_empty() {
        return Ok(Vec::new());
    }
    with_vault(&app, |v| {
        let mut hits = Vec::new();
        for note in v.notes().collect::<Vec<_>>().into_iter().rev() {
            let Ok(body) = std::fs::read_to_string(&note.path) else { continue };
            let haystack = format!("{}\n{}", note.title, body).to_lowercase();
            if !words.iter().all(|w| haystack.contains(w.as_str())) {
                continue;
            }
            hits.push(SearchHit { note: summary(note), snippet: snippet(&body, &words[0]) });
            if hits.len() >= n {
                break;
            }
        }
        Ok(hits)
    })
}

/// About 160 characters of `body` around the first occurrence of `word`, on one line.
fn snippet(body: &str, word: &str) -> String {
    let flat: String = body.split_whitespace().collect::<Vec<_>>().join(" ");
    let lower = flat.to_lowercase();
    let Some(at) = lower.find(word) else { return flat.chars().take(160).collect() };
    let start = flat[..at].char_indices().rev().nth(60).map_or(0, |(i, _)| i);
    let text: String = flat[start..].chars().take(160).collect();
    format!("{}{}{}", if start > 0 { "…" } else { "" }, text, if flat.len() - start > text.len() { "…" } else { "" })
}

#[tauri::command]
fn note_body(app: State<App>, id: String) -> Res<String> {
    with_vault(&app, |v| {
        let note = v.note_by_name(&id).ok_or_else(|| format!("no note {id}"))?;
        std::fs::read_to_string(&note.path).map_err(err)
    })
}

/// Reloads the vault whenever a note or draft changes, then tells the UI.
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
            reindex_when_quiet(&handle, watched_root.clone());
        }
    })
    .map_err(err)?;
    debouncer.watch(&root, RecursiveMode::NonRecursive).map_err(err)?;
    Ok(debouncer)
}

/// Turns on macOS's "Check Spelling While Typing" for the app's web view. It's a per-app setting
/// that starts off unless the app sets it; registering it as a default means a choice made from
/// the right-click menu (Spelling and Grammar) still wins.
#[cfg(target_os = "macos")]
fn spell_check_while_typing() {
    use objc2::runtime::AnyObject;
    use objc2_foundation::{NSDictionary, NSNumber, NSString, NSUserDefaults};
    let key = NSString::from_str("WebContinuousSpellCheckingEnabled");
    let on = NSNumber::new_bool(true);
    let value: &AnyObject = on.as_ref();
    let defaults = NSDictionary::<NSString, AnyObject>::from_slices(&[&*key], &[value]);
    // SAFETY: registerDefaults needs property-list values; a string key and a boolean NSNumber are.
    unsafe { NSUserDefaults::standardUserDefaults().registerDefaults(&defaults) };
}

fn main() {
    #[cfg(target_os = "macos")]
    spell_check_while_typing();

    let config = Config::load();
    let root = std::env::var_os("ZETTELKASTENDIR").map(PathBuf::from).or(config.vault);
    let vault = root.as_deref().and_then(|r| Vault::load(r).ok());

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(reader::Reader::new(data_dir()))
        .manage(App { vault: Mutex::new(vault), index: Mutex::new(Index::Building), topics: Mutex::new(Index::Building), watcher: Mutex::new(None) })
        .setup(|app| {
            let handle = app.handle().clone();
            let root = handle.state::<App>().vault.lock().unwrap().as_ref().map(|v| v.root.clone());
            if let Some(root) = root {
                allow_images(&handle, &root);
                reindex(&handle, root.clone());
                match watch(&handle, &root) {
                    Ok(w) => *handle.state::<App>().watcher.lock().unwrap() = Some(w),
                    Err(e) => eprintln!("can't watch {}: {e}", root.display()),
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![vault_info, set_vault, list_notes, list_drafts, create_draft, create_note, suggest, neighbourhood, landscape, topic_words, search, ask_size, ask_claude, edit_ask_instructions, capture_draft, save_capture, edit_capture_instructions, open_vault_file, load_store, save_store, note_body, read_file, write_file, reader::reader_library, reader::reader_save_tree, reader::reader_add_feed, reader::reader_refresh, reader::reader_articles, reader::reader_read_opml, reader::reader_write_opml, reader::reader_set_read, reader::reader_article, reader::reader_marked, reader::reader_set_interesting, reader::reader_set_highlights, note_with_url])
        .run(tauri::generate_context!())
        .expect("error while running Cairn Writer");
}

#[cfg(test)]
mod tests {
    use super::snippet;

    #[test]
    fn snippets_centre_on_the_match() {
        assert_eq!(snippet("Short note about tea.", "tea"), "Short note about tea.");
        let long = format!("{} needle {}", "word ".repeat(40), "more ".repeat(40));
        let s = snippet(&long, "needle");
        assert!(s.starts_with('…') && s.ends_with('…') && s.contains("needle"));
        assert!(s.chars().count() <= 162);
    }
}
