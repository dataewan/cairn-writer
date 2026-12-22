//! Reads a flat folder of `YYYYMMDDHHMM-slug.md` notes into a link graph.

pub mod draft;
pub mod embed;
mod graph;
mod links;
mod lint;
pub mod neighbourhood;
pub mod feeds;
pub mod topics;
mod note;
mod privacy;

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};

pub use graph::{DanglingLink, Edge, Graph, GraphNote};
pub use links::{Link, LinkSyntax, LinkTarget};
pub use lint::{Finding, Rule, Severity};
pub use note::{Note, NoteId, slugify};
pub use privacy::Privacy;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("can't read {path}")]
    Io { path: PathBuf, source: std::io::Error },
    #[error("can't create {path}")]
    Create { path: PathBuf, source: std::io::Error },
    #[error("{0} already exists")]
    Exists(PathBuf),
    #[error("'{0}' has no letters or digits to make a filename from")]
    BadTitle(String),
    #[error("{0}")]
    Embed(String),
    #[error("no note matches '{0}'")]
    NotFound(String),
    #[error("'{query}' matches {} notes:\n  {}", matches.len(), matches.join("\n  "))]
    Ambiguous { query: String, matches: Vec<String> },
}

/// Instructions for coding agents, which live in the vault but aren't notes.
const AGENT_FILES: &[&str] = &["AGENTS.md", "CLAUDE.md"];

pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug)]
pub struct Vault {
    pub root: PathBuf,
    notes: BTreeMap<NoteId, Note>,
    /// Markdown files outside the naming pattern, e.g. `TODO.md`.
    pub loose: Vec<PathBuf>,
}

impl Vault {
    /// Reads every file in the top level of `root`. Subfolders are not scanned.
    pub fn load(root: &Path) -> Result<Vault> {
        fn io(path: &Path) -> impl FnOnce(std::io::Error) -> Error + '_ {
            move |source| Error::Io { path: path.to_path_buf(), source }
        }
        let mut files = HashSet::new();
        for entry in std::fs::read_dir(root).map_err(io(root))? {
            let entry = entry.map_err(io(root))?;
            if entry.file_type().map_err(io(&entry.path()))?.is_file()
                && let Some(name) = entry.file_name().to_str().filter(|n| !n.starts_with('.')) {
                    files.insert(name.to_string());
                }
        }

        let mut names: Vec<&String> = files.iter().collect();
        names.sort();
        let mut parsed = Vec::new();
        let mut loose = Vec::new();
        for name in names.into_iter().filter(|n| n.ends_with(".md")) {
            match note::parse_filename(name) {
                Some((id, created)) => parsed.push((id, created, root.join(name))),
                None if !AGENT_FILES.contains(&name.as_str()) && !draft::is_draft_file(name) => loose.push(root.join(name)),
                None => {}
            }
        }

        let ids: HashSet<NoteId> = parsed.iter().map(|(id, ..)| id.clone()).collect();
        let resolver = links::Resolver { notes: &ids, files: &files };
        let privacy = privacy::Privacy::load(root);
        let mut notes = BTreeMap::new();
        for (id, created, path) in parsed {
            let body = std::fs::read_to_string(&path).map_err(io(&path))?;
            let note = Note {
                title: note::title(&id, &body),
                excerpt: note::excerpt(&body),
                links: links::extract(&body, &resolver),
                private: privacy.is_private(path.file_name().map_or(path.as_ref(), Path::new)),
                id: id.clone(),
                created,
                path,
            };
            notes.insert(id, note);
        }
        Ok(Vault { root: root.to_path_buf(), notes, loose })
    }

    /// Creates an empty note named `<at>-<slug of title>.md` and returns its path.
    /// Fails if the title has no usable characters or the file already exists.
    pub fn create_note(root: &Path, title: &str, at: jiff::civil::DateTime) -> Result<PathBuf> {
        let slug = slugify(title);
        if slug.is_empty() {
            return Err(Error::BadTitle(title.to_string()));
        }
        let path = root.join(format!("{}-{slug}.md", at.strftime("%Y%m%d%H%M")));
        std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|source| match source.kind() {
                std::io::ErrorKind::AlreadyExists => Error::Exists(path.clone()),
                _ => Error::Create { path: path.clone(), source },
            })?;
        Ok(path)
    }

    /// All notes, oldest first.
    pub fn notes(&self) -> impl Iterator<Item = &Note> {
        self.notes.values()
    }

    pub fn note(&self, id: &NoteId) -> Option<&Note> {
        self.notes.get(id)
    }

    /// The note whose id (filename without `.md`) is exactly `name`.
    pub fn note_by_name(&self, name: &str) -> Option<&Note> {
        self.notes.get(name)
    }

    /// Finds a note by id, filename, path, or a fragment matching exactly one id.
    pub fn resolve(&self, query: &str) -> Result<&Note> {
        let name = query.rsplit('/').next().unwrap_or(query);
        let stem = name.strip_suffix(".md").unwrap_or(name);
        if let Some(n) = self.notes.get(stem) {
            return Ok(n);
        }
        let needle = stem.to_lowercase();
        let matches: Vec<&Note> = self.notes().filter(|n| n.id.as_str().to_lowercase().contains(&needle)).collect();
        match matches.as_slice() {
            [] => Err(Error::NotFound(query.to_string())),
            [n] => Ok(n),
            many => Err(Error::Ambiguous { query: query.to_string(), matches: many.iter().map(|n| n.id.to_string()).collect() }),
        }
    }
}
