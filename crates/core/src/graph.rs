use serde::Serialize;

use crate::Vault;
use crate::links::{Link, LinkTarget};
use crate::note::{Note, NoteId};

#[derive(Debug, Serialize)]
pub struct Graph {
    pub notes: Vec<GraphNote>,
    pub edges: Vec<Edge>,
    pub dangling: Vec<DanglingLink>,
}

#[derive(Debug, Serialize)]
pub struct GraphNote {
    pub id: NoteId,
    pub title: String,
    pub created: Option<String>,
    pub private: bool,
}

#[derive(Debug, Serialize)]
pub struct Edge {
    pub from: NoteId,
    pub to: NoteId,
    pub label: String,
    pub text: String,
    pub context: String,
}

#[derive(Debug, Serialize)]
pub struct DanglingLink {
    pub from: NoteId,
    pub target: String,
}

/// The note a link points at, ignoring links from a note to itself.
fn linked<'a>(from: &Note, link: &'a Link) -> Option<&'a NoteId> {
    match &link.target {
        LinkTarget::Note(id) if *id != from.id => Some(id),
        _ => None,
    }
}

impl Vault {
    /// Notes linking to `id`, with the link used.
    pub fn backlinks(&self, id: &NoteId) -> Vec<(&Note, &Link)> {
        self.notes()
            .flat_map(|n| n.links.iter().filter(|l| linked(n, l) == Some(id)).map(move |l| (n, l)))
            .collect()
    }

    /// Notes with no links to or from another note, oldest first.
    pub fn orphans(&self) -> Vec<&Note> {
        let mut connected = std::collections::HashSet::new();
        for n in self.notes() {
            for to in n.links.iter().filter_map(|l| linked(n, l)) {
                connected.insert(&n.id);
                connected.insert(to);
            }
        }
        self.notes().filter(|n| !connected.contains(&n.id)).collect()
    }

    /// The whole graph. Private notes, and every edge touching one, are left out
    /// unless `include_private` is set.
    pub fn graph(&self, include_private: bool) -> Graph {
        let visible = |id: &NoteId| include_private || self.note(id).is_some_and(|n| !n.private);
        let shown: Vec<&Note> = self.notes().filter(|n| visible(&n.id)).collect();
        Graph {
            notes: shown
                .iter()
                .map(|n| GraphNote {
                    id: n.id.clone(),
                    title: n.title.clone(),
                    created: n.created.map(|d| d.strftime("%Y-%m-%dT%H:%M").to_string()),
                    private: n.private,
                })
                .collect(),
            edges: shown
                .iter()
                .flat_map(|n| n.links.iter().filter_map(move |l| Some((n, l, linked(n, l)?))))
                .filter(|(_, _, to)| visible(to))
                .map(|(n, l, to)| Edge {
                    from: n.id.clone(),
                    to: to.clone(),
                    label: l.label().to_string(),
                    text: l.text.clone(),
                    context: l.context.clone(),
                })
                .collect(),
            dangling: shown
                .iter()
                .flat_map(|n| {
                    n.links.iter().filter_map(move |l| match &l.target {
                        LinkTarget::Dangling(t) => Some(DanglingLink { from: n.id.clone(), target: t.clone() }),
                        _ => None,
                    })
                })
                .collect(),
        }
    }
}
