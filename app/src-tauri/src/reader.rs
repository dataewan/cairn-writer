//! The Reader's commands: the feed tree, adding feeds, OPML, refreshing, and the article list.
//! Everything is kept in the app's data folder (reader.json), never in the vault.

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Mutex;

use cairn_core::feeds::{self, Article, Fetched, Node, Store};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

/// The Reader's state, loaded the first time it's asked for.
pub struct Reader {
    store: Mutex<Option<Store>>,
    dir: PathBuf,
    /// Feeds being fetched now, so a refresh doesn't fetch them twice.
    fetching: Mutex<HashSet<String>>,
}

impl Reader {
    pub fn new(dir: PathBuf) -> Self {
        Reader { store: Mutex::new(None), dir, fetching: Mutex::new(HashSet::new()) }
    }

    /// Runs `f` on the store, loading it first if need be.
    fn with<T>(&self, f: impl FnOnce(&mut Store) -> T) -> T {
        let mut guard = self.store.lock().unwrap();
        let store = guard.get_or_insert_with(|| Store::load(&self.dir));
        f(store)
    }

    fn save(&self) -> Result<(), String> {
        self.with(|s| s.save(&self.dir))
    }

    /// Where an article's text is kept once read.
    fn text_path(&self, feed: &str, id: &str) -> std::path::PathBuf {
        self.dir.join("reader-text").join(format!("{:016x}.md", hash(&feeds::key(feed, id))))
    }

    /// Deletes the kept text of articles no longer kept: pruned, or their feed removed.
    fn prune_texts(&self) {
        let kept: HashSet<String> = self.with(|s| s.articles.values().flatten().map(|a| format!("{:016x}.md", hash(&feeds::key(&a.feed, &a.id)))).collect());
        let Ok(entries) = std::fs::read_dir(self.dir.join("reader-text")) else { return };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.ends_with(".md") && !kept.contains(&name) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

/// The tree, with each feed's unread count and when it was last fetched.
#[derive(Serialize)]
pub struct Library {
    tree: Vec<Node>,
    counts: std::collections::HashMap<String, usize>,
    fetched: std::collections::HashMap<String, Fetched>,
    /// How many articles are marked interesting, or have parts marked.
    marked: usize,
}

#[tauri::command]
pub fn reader_library(reader: State<Reader>) -> Library {
    reader.with(|s| Library { tree: s.tree.clone(), counts: s.unread(), fetched: s.fetched.clone(), marked: s.marked().len() })
}

/// Saves the tree after a change (a folder added, a feed moved or removed); feeds no longer in it
/// lose their articles.
#[tauri::command]
pub fn reader_save_tree(reader: State<Reader>, tree: Vec<Node>) -> Result<(), String> {
    reader.with(|s| {
        s.tree = tree;
        s.forget_removed();
    });
    reader.save()?;
    reader.prune_texts();
    Ok(())
}

/// Fetches a feed (or finds a site's feed) and keeps its articles; the caller puts the returned
/// feed in the tree.
#[tauri::command]
pub async fn reader_add_feed(app: AppHandle, url: String) -> Result<Node, String> {
    let (url, info, articles) = tauri::async_runtime::spawn_blocking(move || feeds::fetch(url.trim())).await.map_err(|e| e.to_string())??;
    let reader = app.state::<Reader>();
    reader.with(|s| {
        s.merge(&url, articles);
        s.fetched.insert(url.clone(), Fetched { at: now(), error: None });
    });
    reader.save()?;
    Ok(Node::Feed { title: info.title, url, site: info.site })
}

/// Fetches every feed (or just `urls`) in the background, a few at a time; "reader-changed" says
/// when each has come in.
#[tauri::command]
pub fn reader_refresh(app: AppHandle, urls: Option<Vec<String>>) {
    let reader = app.state::<Reader>();
    let wanted = urls.unwrap_or_else(|| reader.with(|s| s.feed_urls()));
    let todo: Vec<String> = {
        let mut fetching = reader.fetching.lock().unwrap();
        wanted.into_iter().filter(|u| fetching.insert(u.clone())).collect()
    };
    let queue = std::sync::Arc::new(Mutex::new(todo));
    // The last worker to finish clears away the text of articles the refresh pruned.
    let working = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(6));
    for _ in 0..6 {
        let app = app.clone();
        let queue = queue.clone();
        let working = working.clone();
        std::thread::spawn(move || {
            loop {
                let Some(url) = queue.lock().unwrap().pop() else { break };
                let result = feeds::fetch(&url);
                let reader = app.state::<Reader>();
                reader.with(|s| {
                    let error = match result {
                        Ok((_, _, articles)) => {
                            s.merge(&url, articles);
                            None
                        }
                        Err(e) => Some(e),
                    };
                    s.fetched.insert(url.clone(), Fetched { at: now(), error });
                });
                let _ = reader.save();
                reader.fetching.lock().unwrap().remove(&url);
                let _ = app.emit("reader-changed", &url);
            }
            if working.fetch_sub(1, std::sync::atomic::Ordering::SeqCst) == 1 {
                app.state::<Reader>().prune_texts();
            }
        });
    }
}

/// An article in the list: enough to show it, without its text.
#[derive(Serialize)]
pub struct ArticleSummary {
    id: String,
    feed: String,
    title: String,
    link: Option<String>,
    published: Option<String>,
    read: bool,
    interesting: bool,
    /// How many of its parts are marked interesting.
    marked: usize,
}

fn summary(s: &Store, a: &Article) -> ArticleSummary {
    ArticleSummary {
        id: a.id.clone(),
        feed: a.feed.clone(),
        title: a.title.clone(),
        link: a.link.clone(),
        published: a.published.clone(),
        read: s.is_read(a),
        interesting: s.is_interesting(a),
        marked: s.highlights_of(a).len(),
    }
}

/// The articles of the feeds `urls`, newest first.
#[tauri::command]
pub fn reader_articles(reader: State<Reader>, urls: Vec<String>) -> Vec<ArticleSummary> {
    reader.with(|s| {
        let mut out: Vec<&Article> = urls.iter().filter_map(|u| s.articles.get(u)).flatten().collect();
        out.sort_by(|a, b| b.published.cmp(&a.published));
        out.into_iter().map(|a| summary(s, a)).collect()
    })
}

/// Every article marked interesting, or with parts marked, across all feeds, newest first.
#[tauri::command]
pub fn reader_marked(reader: State<Reader>) -> Vec<ArticleSummary> {
    reader.with(|s| s.marked().into_iter().map(|a| summary(s, a)).collect())
}

/// Marks an article interesting, or not.
#[tauri::command]
pub fn reader_set_interesting(reader: State<Reader>, feed: String, id: String, on: bool) -> Result<(), String> {
    reader.with(|s| s.set_interesting(&feed, &id, on));
    reader.save()
}

/// Sets the parts of an article marked interesting: each a paragraph or section's text.
#[tauri::command]
pub fn reader_set_highlights(reader: State<Reader>, feed: String, id: String, parts: Vec<String>) -> Result<(), String> {
    reader.with(|s| s.set_highlights(&feed, &id, parts));
    reader.save()
}

/// Marks articles read (they move to Older) or unread: each is its feed and id. One save for
/// them all, so marking a whole folder read is quick.
#[tauri::command]
pub fn reader_set_read(reader: State<Reader>, articles: Vec<(String, String)>, read: bool) -> Result<(), String> {
    reader.with(|s| {
        for (feed, id) in &articles {
            s.set_read(feed, id, read);
        }
    });
    reader.save()
}

/// An article to read, as Markdown: from the feed, or from its page when the feed has only a
/// summary. Kept once read, so it opens at once next time and stays the same.
#[tauri::command]
pub async fn reader_article(app: AppHandle, feed: String, id: String) -> Result<ArticleText, String> {
    let reader = app.state::<Reader>();
    let highlights = reader.with(|s| s.highlights.get(&feeds::key(&feed, &id)).cloned().unwrap_or_default());
    let cached = reader.text_path(&feed, &id);
    if let Ok(text) = std::fs::read_to_string(&cached) {
        return Ok(ArticleText { text, highlights });
    }
    let article = reader.with(|s| s.articles.get(&feed).and_then(|list| list.iter().find(|a| a.id == id)).cloned()).ok_or("That article has gone")?;
    let text = tauri::async_runtime::spawn_blocking(move || feeds::read_article(&article)).await.map_err(|e| e.to_string())?;
    let _ = std::fs::create_dir_all(cached.parent().unwrap());
    let _ = std::fs::write(&cached, &text);
    Ok(ArticleText { text, highlights })
}

/// An article's text, and the parts of it marked interesting.
#[derive(Serialize)]
pub struct ArticleText {
    text: String,
    highlights: Vec<String>,
}

/// FNV-1a: a stable name for an article's cached text.
fn hash(s: &str) -> u64 {
    s.bytes().fold(0xcbf29ce484222325, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3))
}

/// Reads an OPML file's feeds and folders, for the caller to add to the tree.
#[tauri::command]
pub fn reader_read_opml(path: String) -> Result<Vec<Node>, String> {
    feeds::from_opml(&std::fs::read_to_string(&path).map_err(|e| e.to_string())?)
}

/// Writes the tree as an OPML file.
#[tauri::command]
pub fn reader_write_opml(reader: State<Reader>, path: String) -> Result<(), String> {
    let opml = reader.with(|s| feeds::to_opml(&s.tree));
    std::fs::write(path, opml).map_err(|e| e.to_string())
}

fn now() -> String {
    jiff::Timestamp::now().to_string()
}
