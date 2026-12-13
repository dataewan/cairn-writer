//! Desks: one Markdown file per piece of writing, in `desks/` inside the vault. Headings form
//! the outline, `<!-- note: ../id.md -->` lines place note cards in it, and everything else
//! is the draft's prose.

use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::links::LinkTarget;
use crate::note::NoteId;
use crate::{Error, Result, Vault};

pub const DESKS_DIR: &str = "desks";

#[derive(Debug, Clone, Serialize)]
pub struct Desk {
    pub name: String,
    pub path: PathBuf,
    /// The first `# ` heading.
    pub title: Option<String>,
    pub items: Vec<Item>,
    /// Links between cards on this desk.
    pub arcs: Vec<Arc>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Item {
    Heading { level: u8, text: String, line: usize },
    /// `note` is `None` when the file named in the comment isn't in the vault.
    Card { note: Option<NoteId>, target: String, line: usize },
    /// A paragraph, list or code block: everything up to the next blank line, heading or card.
    Prose { text: String, line: usize, end_line: usize },
}

impl Item {
    pub fn line(&self) -> usize {
        match self {
            Item::Heading { line, .. } | Item::Card { line, .. } | Item::Prose { line, .. } => *line,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Arc {
    /// Indexes into `items` of the linking card and the linked card.
    pub from: usize,
    pub to: usize,
    pub label: String,
}

impl Desk {
    /// Names of the desks in the vault, sorted.
    pub fn list(vault: &Vault) -> Vec<String> {
        let Ok(entries) = std::fs::read_dir(vault.root.join(DESKS_DIR)) else { return Vec::new() };
        let mut names: Vec<String> = entries
            .flatten()
            .filter_map(|e| e.file_name().to_str()?.strip_suffix(".md").map(String::from))
            .filter(|n| !n.starts_with('.'))
            .collect();
        names.sort();
        names
    }

    pub fn path(vault: &Vault, name: &str) -> PathBuf {
        vault.root.join(DESKS_DIR).join(format!("{name}.md"))
    }

    pub fn load(vault: &Vault, name: &str) -> Result<Desk> {
        let path = Desk::path(vault, name);
        let text = std::fs::read_to_string(&path).map_err(|source| match source.kind() {
            std::io::ErrorKind::NotFound => Error::NotFound(format!("desk {name} ({})", path.display())),
            _ => Error::Io { path: path.clone(), source },
        })?;
        Ok(Desk::parse(name, &path, &text, vault))
    }

    pub fn parse(name: &str, path: &Path, text: &str, vault: &Vault) -> Desk {
        let items = parse_items(text, vault);
        let title = items.iter().find_map(|i| match i {
            Item::Heading { level: 1, text, .. } => Some(text.clone()),
            _ => None,
        });
        let arcs = arcs(&items, vault);
        Desk { name: name.to_string(), path: path.to_path_buf(), title, items, arcs }
    }

    /// The notes on this desk, in order, without repeats.
    pub fn notes(&self) -> Vec<&NoteId> {
        let mut seen = Vec::new();
        for item in &self.items {
            if let Item::Card { note: Some(id), .. } = item
                && !seen.contains(&id) {
                    seen.push(id);
                }
        }
        seen
    }
}

fn heading(line: &str) -> Option<(u8, &str)> {
    let hashes = line.bytes().take_while(|&b| b == b'#').count();
    let rest = &line[hashes..];
    if (1..=6).contains(&hashes) && (rest.is_empty() || rest.starts_with([' ', '\t'])) {
        Some((hashes as u8, rest.trim().trim_end_matches('#').trim()))
    } else {
        None
    }
}

/// The path in a `<!-- note: path -->` line.
fn card_target(line: &str) -> Option<&str> {
    let inner = line.trim().strip_prefix("<!--")?.strip_suffix("-->")?;
    let target = inner.trim().strip_prefix("note:")?.trim();
    (!target.is_empty()).then_some(target)
}

fn is_comment(line: &str) -> bool {
    let t = line.trim();
    t.starts_with("<!--") && t.ends_with("-->")
}

fn is_fence(line: &str) -> bool {
    let t = line.trim_start();
    t.starts_with("```") || t.starts_with("~~~")
}

fn parse_items(text: &str, vault: &Vault) -> Vec<Item> {
    let mut items = Vec::new();
    let mut prose: Option<(Vec<&str>, usize)> = None;
    let mut in_fence = false;
    let flush = |prose: &mut Option<(Vec<&str>, usize)>, items: &mut Vec<Item>| {
        if let Some((lines, start)) = prose.take() {
            items.push(Item::Prose { text: lines.join("\n"), line: start, end_line: start + lines.len() - 1 });
        }
    };

    for (i, line) in text.lines().enumerate() {
        let n = i + 1;
        if in_fence || is_fence(line) {
            if is_fence(line) {
                in_fence = !in_fence;
            }
            prose.get_or_insert_with(|| (Vec::new(), n)).0.push(line);
            continue;
        }
        if line.trim().is_empty() {
            flush(&mut prose, &mut items);
        } else if let Some((level, text)) = heading(line) {
            flush(&mut prose, &mut items);
            items.push(Item::Heading { level, text: text.to_string(), line: n });
        } else if is_comment(line) && card_target(line).is_none() {
            // Other comments are notes to self, not part of the draft.
            flush(&mut prose, &mut items);
        } else if let Some(target) = card_target(line) {
            flush(&mut prose, &mut items);
            let file = target.rsplit('/').next().unwrap_or(target);
            let note = vault.note_by_name(file.strip_suffix(".md").unwrap_or(file)).map(|n| n.id.clone());
            items.push(Item::Card { note, target: target.to_string(), line: n });
        } else {
            prose.get_or_insert_with(|| (Vec::new(), n)).0.push(line);
        }
    }
    flush(&mut prose, &mut items);
    items
}

/// One arc per pair of cards whose notes link to each other, labelled by the first link found.
fn arcs(items: &[Item], vault: &Vault) -> Vec<Arc> {
    let cards: Vec<(usize, &NoteId)> = items
        .iter()
        .enumerate()
        .filter_map(|(i, item)| match item {
            Item::Card { note: Some(id), .. } => Some((i, id)),
            _ => None,
        })
        .collect();
    let link = |from: &NoteId, to: &NoteId| {
        vault.note(from)?.links.iter().find(|l| l.target == LinkTarget::Note(to.clone())).map(|l| l.label().to_string())
    };
    let mut arcs = Vec::new();
    for (a, (i, x)) in cards.iter().enumerate() {
        for (j, y) in &cards[a + 1..] {
            if x == y {
                continue;
            }
            if let Some(label) = link(x, y) {
                arcs.push(Arc { from: *i, to: *j, label });
            } else if let Some(label) = link(y, x) {
                arcs.push(Arc { from: *j, to: *i, label });
            }
        }
    }
    arcs
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault() -> Vault {
        Vault::load(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/vault")).unwrap()
    }

    fn parse(text: &str) -> Desk {
        Desk::parse("t", Path::new("t.md"), text, &vault())
    }

    #[test]
    fn headings_cards_and_prose() {
        let d = parse(
            "# Title\n\n## Section ##\n<!-- note: ../202001010900-systems-thinking.md -->\n<!--note: ./202001021000-stocks-and-flows.md-->\n\nSome prose\ncontinued.\n\n#hashtag isn't a heading\n<!-- TODO: a comment -->\n<!-- note: 202001019999-gone.md -->\n",
        );
        assert_eq!(d.title.as_deref(), Some("Title"));
        assert_eq!(
            d.items,
            vec![
                Item::Heading { level: 1, text: "Title".into(), line: 1 },
                Item::Heading { level: 2, text: "Section".into(), line: 3 },
                Item::Card { note: Some(vault().resolve("systems-thinking").unwrap().id.clone()), target: "../202001010900-systems-thinking.md".into(), line: 4 },
                Item::Card { note: Some(vault().resolve("stocks-and-flows").unwrap().id.clone()), target: "./202001021000-stocks-and-flows.md".into(), line: 5 },
                Item::Prose { text: "Some prose\ncontinued.".into(), line: 7, end_line: 8 },
                Item::Prose { text: "#hashtag isn't a heading".into(), line: 10, end_line: 10 },
                Item::Card { note: None, target: "202001019999-gone.md".into(), line: 12 },
            ]
        );
    }

    #[test]
    fn code_fences_are_prose() {
        let d = parse("```\n# not a heading\n<!-- note: ../202001010900-systems-thinking.md -->\n\n```\n## Real");
        assert_eq!(d.items.len(), 2);
        assert!(matches!(&d.items[0], Item::Prose { line: 1, end_line: 5, .. }));
        assert!(matches!(&d.items[1], Item::Heading { level: 2, line: 6, .. }));
    }

    #[test]
    fn arcs_in_both_directions() {
        // systems-thinking links to stocks-and-flows and learning-organisation;
        // learning-organisation links back to systems-thinking and on to personal-mastery.
        let d = parse(
            "<!-- note: 202001031100-learning-organisation.md -->\n<!-- note: 202001010900-systems-thinking.md -->\n<!-- note: 202001041200-personal-mastery.md -->\n<!-- note: 202001101800-lonely-idea.md -->",
        );
        let pairs: Vec<(usize, usize)> = d.arcs.iter().map(|a| (a.from, a.to)).collect();
        assert_eq!(pairs, vec![(0, 1), (0, 2)]);
        assert_eq!(d.arcs[1].label, "see Personal-Mastery");
    }

    #[test]
    fn lists_fixture_desks() {
        assert_eq!(Desk::list(&vault()), vec!["systems"]);
        assert_eq!(Desk::load(&vault(), "systems").unwrap().title.as_deref(), Some("Thinking in systems"));
        assert!(Desk::load(&vault(), "nope").is_err());
    }
}
