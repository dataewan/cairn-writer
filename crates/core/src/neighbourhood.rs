//! The notes around a note or a piece of writing: the ones it links with, and similar ones it
//! doesn't link to yet. This is what the app's Map draws.

use crate::embed::{Embedder, Embeddings};
use crate::links::LinkTarget;
use crate::note::{Note, NoteId};
use crate::{Result, Vault};

/// What the neighbourhood is around.
pub enum Centre<'c> {
    /// A note: its links and backlinks, and notes similar to it.
    Note(&'c NoteId),
    /// A piece of writing, such as a draft's section: the notes it links to, and notes
    /// similar to its text.
    Text { text: &'c str, links: &'c [NoteId] },
}

#[derive(Debug)]
pub struct Neighbourhood<'a> {
    /// Notes linked with the centre, most similar first.
    pub linked: Vec<Linked<'a>>,
    /// Linked notes left out because there were more than asked for.
    pub more_linked: usize,
    /// Similar notes not linked with the centre, most similar first.
    pub similar: Vec<Near<'a>>,
}

#[derive(Debug)]
pub struct Linked<'a> {
    pub note: &'a Note,
    /// The centre links to this note.
    pub out: bool,
    /// This note links to the centre.
    pub back: bool,
    /// Why they're linked: the link text, or the sentence around a link that says nothing.
    pub label: String,
    /// Similarity to the centre, 0 when there are no embeddings to go on.
    pub score: f32,
}

#[derive(Debug)]
pub struct Near<'a> {
    pub note: &'a Note,
    /// Similarity to the centre.
    pub score: f32,
    /// The linked note (of those returned) this one is most similar to, so it can be drawn
    /// near it.
    pub nearest: Option<NoteId>,
}

/// The neighbourhood of `centre`, keeping at most `max_linked` linked and `max_similar`
/// similar notes. `index` is `None` while embeddings aren't ready: then only links are
/// returned, unsorted.
pub fn neighbourhood<'a>(
    vault: &'a Vault,
    index: Option<(&Embeddings, &dyn Embedder)>,
    centre: Centre,
    max_linked: usize,
    max_similar: usize,
) -> Result<Neighbourhood<'a>> {
    let mut linked: Vec<Linked> = Vec::new();
    let mut add = |note: &'a Note, out: bool, label: &str| match linked.iter_mut().find(|l| l.note.id == note.id) {
        Some(l) => {
            l.out |= out;
            l.back |= !out;
            if l.label.is_empty() {
                l.label = label.to_string();
            }
        }
        None => linked.push(Linked { note, out, back: !out, label: label.to_string(), score: 0.0 }),
    };

    let centre_id = match centre {
        Centre::Note(id) => {
            let note = vault.note(id).ok_or_else(|| crate::Error::NotFound(id.to_string()))?;
            for link in &note.links {
                if let LinkTarget::Note(to) = &link.target
                    && to != &note.id
                    && let Some(target) = vault.note(to)
                {
                    add(target, true, link.label());
                }
            }
            for (from, link) in vault.backlinks(id) {
                add(from, false, link.label());
            }
            Some(id)
        }
        Centre::Text { links, .. } => {
            for id in links {
                if let Some(note) = vault.note(id) {
                    add(note, true, "");
                }
            }
            None
        }
    };

    let Some((embeddings, embedder)) = index else {
        let more_linked = linked.len().saturating_sub(max_linked);
        linked.truncate(max_linked);
        return Ok(Neighbourhood { linked, more_linked, similar: Vec::new() });
    };

    let query = match centre {
        Centre::Note(id) => embeddings.vector(id).map(<[f32]>::to_vec),
        Centre::Text { text, .. } => Some(embeddings.text_vector(embedder, text)?),
    };
    let Some(query) = query else {
        let more_linked = linked.len().saturating_sub(max_linked);
        linked.truncate(max_linked);
        return Ok(Neighbourhood { linked, more_linked, similar: Vec::new() });
    };

    for l in &mut linked {
        l.score = embeddings.score(&query, &l.note.id).unwrap_or(0.0);
    }
    linked.sort_by(|a, b| b.score.total_cmp(&a.score));
    let all_linked: Vec<NoteId> = linked.iter().map(|l| l.note.id.clone()).collect();
    let more_linked = linked.len().saturating_sub(max_linked);
    linked.truncate(max_linked);

    let similar = embeddings
        .similar_to_vector(vault, &query, max_similar, |n| Some(&n.id) == centre_id || all_linked.contains(&n.id))
        .into_iter()
        .map(|s| {
            let nearest = embeddings.vector(&s.note.id).and_then(|v| {
                linked
                    .iter()
                    .filter_map(|l| Some((l, embeddings.score(v, &l.note.id)?)))
                    .max_by(|a, b| a.1.total_cmp(&b.1))
                    .map(|(l, _)| l.note.id.clone())
            });
            Near { note: s.note, score: s.score, nearest }
        })
        .collect();

    Ok(Neighbourhood { linked, more_linked, similar })
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;

    /// Embeds text as counts of a few words.
    struct Fake;

    const WORDS: [&str; 6] = ["systems", "stocks", "learning", "mastery", "feedback", "idea"];

    impl Embedder for Fake {
        fn model(&self) -> &str {
            "fake"
        }
        fn embed(&self, texts: &[String]) -> Result<Vec<Vec<f32>>> {
            Ok(texts.iter().map(|t| vector(t)).collect())
        }
    }

    fn vector(text: &str) -> Vec<f32> {
        WORDS.iter().map(|w| text.to_lowercase().matches(w).count() as f32 + 0.01).collect()
    }

    fn fixture() -> (Vault, Embeddings) {
        let vault = Vault::load(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/vault")).unwrap();
        let vectors: Vec<_> = vault.notes().map(|n| (n.id.clone(), vector(&std::fs::read_to_string(&n.path).unwrap()))).collect();
        let e = Embeddings::from_vectors("fake", vectors);
        (vault, e)
    }

    fn id(vault: &Vault, q: &str) -> NoteId {
        vault.resolve(q).unwrap().id.clone()
    }

    fn ids(notes: impl IntoIterator<Item = NoteId>) -> Vec<String> {
        notes.into_iter().map(|id| id.slug().to_string()).collect()
    }

    #[test]
    fn links_both_ways_with_labels() {
        let (vault, e) = fixture();
        let centre = id(&vault, "stocks-and-flows");
        let n = neighbourhood(&vault, Some((&e, &Fake)), Centre::Note(&centre), 20, 5).unwrap();

        // stocks-and-flows links to systems-thinking, which links back.
        let systems = n.linked.iter().find(|l| l.note.id.slug() == "systems-thinking").unwrap();
        assert!(systems.out && systems.back);
        // Its own link text is "here", so the label is the sentence around it.
        assert_eq!(systems.label, "I think this connects to here.");

        // Only backlinks from these.
        let encoded = n.linked.iter().find(|l| l.note.id.slug() == "encoded").unwrap();
        assert!(!encoded.out && encoded.back);
        assert_eq!(encoded.label, "percent-encoded link");

        // Most similar first.
        assert!(n.linked.windows(2).all(|w| w[0].score >= w[1].score));
    }

    #[test]
    fn similar_notes_leave_out_the_centre_and_linked_notes() {
        let (vault, e) = fixture();
        let centre = id(&vault, "stocks-and-flows");
        let n = neighbourhood(&vault, Some((&e, &Fake)), Centre::Note(&centre), 20, 20).unwrap();
        let linked = ids(n.linked.iter().map(|l| l.note.id.clone()));
        for s in &n.similar {
            assert_ne!(s.note.id, centre);
            assert!(!linked.contains(&s.note.id.slug().to_string()), "{} is linked", s.note.id);
            let nearest = s.nearest.as_ref().unwrap();
            assert!(linked.contains(&nearest.slug().to_string()));
        }
        assert!(n.similar.windows(2).all(|w| w[0].score >= w[1].score));
    }

    #[test]
    fn limits_linked_notes_and_counts_the_rest() {
        let (vault, e) = fixture();
        let centre = id(&vault, "systems-thinking");
        let all = neighbourhood(&vault, Some((&e, &Fake)), Centre::Note(&centre), 20, 0).unwrap();
        assert!(all.linked.len() > 2);
        let two = neighbourhood(&vault, Some((&e, &Fake)), Centre::Note(&centre), 2, 20).unwrap();
        assert_eq!(two.linked.len(), 2);
        assert_eq!(two.more_linked, all.linked.len() - 2);
        // Linked notes that didn't fit still aren't offered as unlinked.
        for l in &all.linked {
            assert!(two.similar.iter().all(|s| s.note.id != l.note.id));
        }
    }

    #[test]
    fn around_text_with_its_links() {
        let (vault, e) = fixture();
        let links = [id(&vault, "feedback-loops")];
        let n = neighbourhood(&vault, Some((&e, &Fake)), Centre::Text { text: "learning and mastery", links: &links }, 10, 3).unwrap();
        assert_eq!(ids(n.linked.iter().map(|l| l.note.id.clone())), ["feedback-loops"]);
        assert!(n.linked[0].out && !n.linked[0].back);
        let top = n.similar[0].note.id.slug();
        assert!(top == "personal-mastery" || top == "learning-organisation", "{top}");
        assert!(n.similar.iter().all(|s| s.note.id != links[0]));
    }

    #[test]
    fn links_only_without_embeddings() {
        let (vault, _) = fixture();
        let centre = id(&vault, "stocks-and-flows");
        let n = neighbourhood(&vault, None, Centre::Note(&centre), 20, 5).unwrap();
        assert!(!n.linked.is_empty());
        assert!(n.similar.is_empty());
    }
}
