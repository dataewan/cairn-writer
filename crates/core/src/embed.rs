//! Note embeddings for finding similar notes, computed by a local Ollama model and cached
//! on disk by content hash so only new or changed notes are re-embedded.

use std::collections::HashMap;
use std::io::{BufReader, BufWriter, Read, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::Deserialize;

use crate::note::{Note, NoteId};
use crate::{Error, Result, Vault};

pub const DEFAULT_MODEL: &str = "nomic-embed-text";
pub const DEFAULT_OLLAMA: &str = "http://localhost:11434";
const BATCH: usize = 32;

/// Turns texts into vectors. Implemented by Ollama, and by a fake in tests.
pub trait Embedder {
    /// Identifies the model, so cached vectors from another model are never mixed in.
    fn model(&self) -> &str;
    fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>>;
}

pub struct Ollama {
    url: String,
    model: String,
    agent: ureq::Agent,
}

impl Ollama {
    /// `host` accepts Ollama's own `OLLAMA_HOST` forms, e.g. `127.0.0.1:11434`.
    pub fn new(host: &str, model: &str) -> Ollama {
        let host = host.trim_end_matches('/');
        let url = if host.contains("://") { host.to_string() } else { format!("http://{host}") };
        let agent = ureq::Agent::config_builder()
            .http_status_as_error(false)
            .timeout_global(Some(Duration::from_secs(300)))
            .build()
            .new_agent();
        Ollama { url, model: model.to_string(), agent }
    }
}

impl Embedder for Ollama {
    fn model(&self) -> &str {
        &self.model
    }

    fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>> {
        #[derive(Deserialize)]
        struct Reply {
            embeddings: Option<Vec<Vec<f32>>>,
            error: Option<String>,
        }
        let endpoint = format!("{}/api/embed", self.url);
        let mut response = self
            .agent
            .post(&endpoint)
            .send_json(serde_json::json!({ "model": self.model, "input": texts, "truncate": true }))
            .map_err(|e| Error::Embed(format!("can't reach Ollama at {} ({e}). Is it running? Start it with `ollama serve`.", self.url)))?;
        let status = response.status();
        let reply: Reply = response
            .body_mut()
            .with_config()
            .limit(256 * 1024 * 1024)
            .read_json()
            .map_err(|e| Error::Embed(format!("unexpected reply from Ollama ({status}): {e}")))?;
        match (reply.embeddings, reply.error) {
            (Some(v), _) if v.len() == texts.len() => Ok(v),
            (_, Some(e)) if e.contains("not found") => {
                Err(Error::Embed(format!("Ollama doesn't have the model '{}'. Install it with `ollama pull {}`.", self.model, self.model)))
            }
            (_, Some(e)) => Err(Error::Embed(format!("Ollama: {e}"))),
            _ => Err(Error::Embed(format!("Ollama returned the wrong number of embeddings ({status})"))),
        }
    }
}

/// Vectors keyed by a hash of the text that was embedded, for one model.
/// What a note's vector is for. nomic-embed-text makes different vectors for each, from a prefix.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Task {
    /// Finding notes like a piece of text: suggestions and the Map.
    Search,
    /// Grouping notes by topic: the Landscape. Notes about the same thing cluster more tightly.
    Clustering,
}

pub struct Cache {
    path: PathBuf,
    model: String,
    task: Task,
    vectors: HashMap<u64, Vec<f32>>,
}

const MAGIC: &[u8; 8] = b"cairnem1";

impl Cache {
    /// The cache file for `model` in `dir`, or the platform data folder
    /// (`~/Library/Application Support/cairn` on macOS) when `dir` is `None`.
    pub fn open(dir: Option<&Path>, model: &str) -> Result<Cache> {
        Cache::open_for(dir, model, Task::Search)
    }

    /// The cache for one task's vectors. Each task has its own file, so neither evicts the other.
    pub fn open_for(dir: Option<&Path>, model: &str, task: Task) -> Result<Cache> {
        let dir = match dir {
            Some(d) => d.to_path_buf(),
            None => dirs::data_dir().ok_or_else(|| Error::Embed("can't find a data folder for the cache".into()))?.join("cairn"),
        };
        let safe: String = model.chars().map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '.' { c } else { '_' }).collect();
        let suffix = match task {
            Task::Search => "",
            Task::Clustering => "-clustering",
        };
        let path = dir.join(format!("embeddings-{safe}{suffix}.bin"));
        let vectors = match std::fs::File::open(&path) {
            // A cache that can't be read is rebuilt rather than treated as an error.
            Ok(f) => read_cache(&mut BufReader::new(f), model).unwrap_or_default(),
            Err(_) => HashMap::new(),
        };
        Ok(Cache { path, model: model.to_string(), task, vectors })
    }

    /// Writes only the vectors for `keep`, so vectors for deleted or edited notes are dropped.
    fn save(&self, keep: &[u64]) -> Result<()> {
        let io = |source| Error::Io { path: self.path.clone(), source };
        if let Some(dir) = self.path.parent() {
            std::fs::create_dir_all(dir).map_err(io)?;
        }
        let tmp = self.path.with_extension("tmp");
        let mut w = BufWriter::new(std::fs::File::create(&tmp).map_err(io)?);
        let entries: Vec<(&u64, &Vec<f32>)> = keep.iter().filter_map(|h| self.vectors.get_key_value(h)).collect();
        let dim = entries.first().map_or(0, |(_, v)| v.len());
        let mut write = || -> std::io::Result<()> {
            w.write_all(MAGIC)?;
            w.write_all(&(self.model.len() as u32).to_le_bytes())?;
            w.write_all(self.model.as_bytes())?;
            w.write_all(&(dim as u32).to_le_bytes())?;
            w.write_all(&(entries.len() as u32).to_le_bytes())?;
            for (hash, v) in &entries {
                w.write_all(&hash.to_le_bytes())?;
                for x in *v {
                    w.write_all(&x.to_le_bytes())?;
                }
            }
            w.flush()
        };
        write().map_err(io)?;
        std::fs::rename(&tmp, &self.path).map_err(io)
    }
}

fn read_cache(r: &mut impl Read, model: &str) -> std::io::Result<HashMap<u64, Vec<f32>>> {
    fn u32(r: &mut impl Read) -> std::io::Result<usize> {
        let mut b = [0; 4];
        r.read_exact(&mut b)?;
        Ok(u32::from_le_bytes(b) as usize)
    }
    let bad = || std::io::Error::new(std::io::ErrorKind::InvalidData, "not a cairn cache for this model");
    let mut magic = [0; 8];
    r.read_exact(&mut magic)?;
    let mut name = vec![0; u32(r)?];
    r.read_exact(&mut name)?;
    if &magic != MAGIC || name != model.as_bytes() {
        return Err(bad());
    }
    let (dim, count) = (u32(r)?, u32(r)?);
    let mut vectors = HashMap::with_capacity(count);
    let mut buf = vec![0; 8 + dim * 4];
    for _ in 0..count {
        r.read_exact(&mut buf)?;
        let hash = u64::from_le_bytes(buf[..8].try_into().unwrap());
        let v = buf[8..].chunks_exact(4).map(|c| f32::from_le_bytes(c.try_into().unwrap())).collect();
        vectors.insert(hash, v);
    }
    Ok(vectors)
}

/// FNV-1a: stable across Rust versions, unlike `DefaultHasher`.
fn hash(text: &str) -> u64 {
    text.bytes().fold(0xcbf29ce484222325, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3))
}

/// What gets embedded for a note. nomic-embed-text expects a task prefix.
fn document_text(model: &str, note: &Note, body: &str, task: Task) -> String {
    let prefix = match (model.starts_with("nomic-embed"), task) {
        (false, _) => "",
        (true, Task::Search) => "search_document: ",
        (true, Task::Clustering) => "clustering: ",
    };
    format!("{prefix}{}\n\n{body}", note.title)
}

fn query_text(model: &str, text: &str) -> String {
    let prefix = if model.starts_with("nomic-embed") { "search_query: " } else { "" };
    format!("{prefix}{text}")
}

/// Every note's embedding, for one model.
pub struct Embeddings {
    model: String,
    vectors: HashMap<NoteId, Vec<f32>>,
}

#[derive(Debug, Clone)]
pub struct Similar<'a> {
    pub note: &'a Note,
    pub score: f32,
}

impl Embeddings {
    /// Embeds every note, reusing cached vectors for unchanged notes. `progress` is called
    /// with (done, total) while new notes are embedded.
    pub fn build(vault: &Vault, embedder: &dyn Embedder, cache: &mut Cache, mut progress: impl FnMut(usize, usize)) -> Result<Embeddings> {
        let model = embedder.model().to_string();
        let mut keys = Vec::new();
        let mut missing: Vec<(u64, String)> = Vec::new();
        for note in vault.notes() {
            let body = std::fs::read_to_string(&note.path).map_err(|source| Error::Io { path: note.path.clone(), source })?;
            let text = document_text(&model, note, &body, cache.task);
            let h = hash(&text);
            keys.push((note.id.clone(), h));
            if !cache.vectors.contains_key(&h) && !missing.iter().any(|(m, _)| *m == h) {
                missing.push((h, text));
            }
        }
        for (i, batch) in missing.chunks(BATCH).enumerate() {
            progress(i * BATCH, missing.len());
            let texts: Vec<String> = batch.iter().map(|(_, t)| t.clone()).collect();
            for ((h, _), v) in batch.iter().zip(embedder.embed(&texts)?) {
                cache.vectors.insert(*h, normalise(v));
            }
            // Save as we go, so an interrupted first run doesn't start from scratch.
            cache.save(&cache.vectors.keys().copied().collect::<Vec<_>>())?;
        }
        if !missing.is_empty() {
            progress(missing.len(), missing.len());
        }
        let hashes: Vec<u64> = keys.iter().map(|(_, h)| *h).collect();
        cache.save(&hashes)?;
        let vectors = keys.into_iter().filter_map(|(id, h)| Some((id, cache.vectors.get(&h)?.clone()))).collect();
        Ok(Embeddings { model, vectors })
    }

    /// Notes most similar to `id`, best first, leaving out `id` itself and anything
    /// `exclude` rejects.
    pub fn similar_to<'a>(&self, vault: &'a Vault, id: &NoteId, n: usize, exclude: impl Fn(&Note) -> bool) -> Vec<Similar<'a>> {
        match self.vectors.get(id) {
            Some(v) => self.rank(vault, v, n, |note| note.id == *id || exclude(note)),
            None => Vec::new(),
        }
    }

    /// Notes most similar to free text, e.g. a topic or a new idea.
    pub fn similar_to_text<'a>(&self, vault: &'a Vault, embedder: &dyn Embedder, text: &str, n: usize, exclude: impl Fn(&Note) -> bool) -> Result<Vec<Similar<'a>>> {
        let v = self.text_vector(embedder, text)?;
        Ok(self.rank(vault, &v, n, exclude))
    }

    /// The embedding of free text, to compare against notes with `similar_to_vector` or `score`.
    pub fn text_vector(&self, embedder: &dyn Embedder, text: &str) -> Result<Vec<f32>> {
        Ok(embedder.embed(&[query_text(&self.model, text)])?.pop().map(normalise).unwrap_or_default())
    }

    /// Embeddings made directly from vectors, for tests elsewhere in the crate.
    #[cfg(test)]
    pub(crate) fn from_vectors(model: &str, vectors: impl IntoIterator<Item = (NoteId, Vec<f32>)>) -> Embeddings {
        Embeddings { model: model.into(), vectors: vectors.into_iter().map(|(id, v)| (id, normalise(v))).collect() }
    }

    /// A note's embedding, if it has been indexed.
    /// Every note's vector, for laying the whole vault out (the Landscape).
    pub fn all(&self) -> impl Iterator<Item = (&NoteId, &[f32])> {
        self.vectors.iter().map(|(id, v)| (id, v.as_slice()))
    }

    pub fn vector(&self, id: &NoteId) -> Option<&[f32]> {
        self.vectors.get(id).map(Vec::as_slice)
    }

    /// How similar a note is to `query` (cosine similarity), if the note has been indexed.
    pub fn score(&self, query: &[f32], id: &NoteId) -> Option<f32> {
        Some(dot(self.vectors.get(id)?, query))
    }

    /// Notes most similar to an embedding, best first, leaving out anything `exclude` rejects.
    pub fn similar_to_vector<'a>(&self, vault: &'a Vault, query: &[f32], n: usize, exclude: impl Fn(&Note) -> bool) -> Vec<Similar<'a>> {
        self.rank(vault, query, n, exclude)
    }

    fn rank<'a>(&self, vault: &'a Vault, query: &[f32], n: usize, exclude: impl Fn(&Note) -> bool) -> Vec<Similar<'a>> {
        let mut scored: Vec<Similar> = vault
            .notes()
            .filter(|note| !exclude(note))
            .filter_map(|note| {
                let v = self.vectors.get(&note.id)?;
                Some(Similar { note, score: dot(v, query) })
            })
            .collect();
        scored.sort_by(|a, b| b.score.total_cmp(&a.score));
        scored.truncate(n);
        scored
    }
}

fn dot(a: &[f32], b: &[f32]) -> f32 {
    a.iter().zip(b).map(|(x, y)| x * y).sum()
}

fn normalise(mut v: Vec<f32>) -> Vec<f32> {
    let len = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if len > 0.0 {
        v.iter_mut().for_each(|x| *x /= len);
    }
    v
}

#[cfg(test)]
mod tests {
    use std::cell::Cell;

    use super::*;

    /// Embeds text as counts of a few words, and counts how many texts it was asked for.
    struct Fake {
        calls: Cell<usize>,
    }

    impl Embedder for Fake {
        fn model(&self) -> &str {
            "fake"
        }
        fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>> {
            self.calls.set(self.calls.get() + texts.len());
            let words = ["systems", "stocks", "flows", "feedback", "learning", "mastery", "client", "idea"];
            Ok(texts.iter().map(|t| words.iter().map(|w| t.to_lowercase().matches(w).count() as f32 + 0.01).collect()).collect())
        }
    }

    fn fixture() -> Vault {
        Vault::load(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/vault")).unwrap()
    }

    fn id(vault: &Vault, q: &str) -> NoteId {
        vault.resolve(q).unwrap().id.clone()
    }

    #[test]
    fn clustering_vectors_are_kept_apart_from_search_ones() {
        let vault = fixture();
        let dir = std::env::temp_dir().join(format!("cairn-embed-task-{}", std::process::id()));
        let fake = Fake { calls: Cell::new(0) };
        let n = vault.notes().count();
        Embeddings::build(&vault, &fake, &mut Cache::open(Some(&dir), "nomic-embed-text").unwrap(), |_, _| {}).unwrap();
        Embeddings::build(&vault, &fake, &mut Cache::open_for(Some(&dir), "nomic-embed-text", Task::Clustering).unwrap(), |_, _| {}).unwrap();
        // Each task embeds every note once (different prefixes), into its own file...
        assert_eq!(fake.calls.get(), 2 * n);
        assert!(dir.join("embeddings-nomic-embed-text.bin").exists() && dir.join("embeddings-nomic-embed-text-clustering.bin").exists());
        // ...and building either again reads its own cache, without evicting the other's.
        Embeddings::build(&vault, &fake, &mut Cache::open(Some(&dir), "nomic-embed-text").unwrap(), |_, _| {}).unwrap();
        Embeddings::build(&vault, &fake, &mut Cache::open_for(Some(&dir), "nomic-embed-text", Task::Clustering).unwrap(), |_, _| {}).unwrap();
        assert_eq!(fake.calls.get(), 2 * n);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn ranks_similar_notes_and_caches() {
        let vault = fixture();
        let dir = std::env::temp_dir().join(format!("cairn-embed-{}", std::process::id()));
        let fake = Fake { calls: Cell::new(0) };

        let mut cache = Cache::open(Some(&dir), "fake").unwrap();
        let e = Embeddings::build(&vault, &fake, &mut cache, |_, _| {}).unwrap();
        let first = fake.calls.get();
        assert_eq!(first, vault.notes().count());

        let similar = e.similar_to(&vault, &id(&vault, "stocks-and-flows"), 3, |_| false);
        assert!(similar.iter().all(|s| !s.note.id.as_str().contains("stocks-and-flows")));
        assert!(similar[0].score >= similar[1].score);

        // A second build reads everything from the cache on disk.
        let mut cache = Cache::open(Some(&dir), "fake").unwrap();
        Embeddings::build(&vault, &fake, &mut cache, |_, _| {}).unwrap();
        assert_eq!(fake.calls.get(), first);

        // A different model never reuses those vectors.
        let other = Cache::open(Some(&dir), "other").unwrap();
        assert!(other.vectors.is_empty());

        let by_text = e.similar_to_text(&vault, &fake, "learning and mastery", 2, |_| false).unwrap();
        assert!(by_text[0].note.id.as_str().contains("mastery") || by_text[0].note.id.as_str().contains("learning"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn hash_is_stable() {
        // Published FNV-1a 64 test vector.
        assert_eq!(hash("a"), 0xaf63dc4c8601ec8c);
    }

    #[test]
    fn ollama_host_forms() {
        assert_eq!(Ollama::new("127.0.0.1:11434", "m").url, "http://127.0.0.1:11434");
        assert_eq!(Ollama::new("http://localhost:11434/", "m").url, "http://localhost:11434");
    }
}
