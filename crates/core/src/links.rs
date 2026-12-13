use std::collections::HashSet;

use pulldown_cmark::{Event, LinkType, Options, Parser, Tag, TagEnd};
use serde::Serialize;

use crate::note::NoteId;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum LinkTarget {
    Note(NoteId),
    /// A `.md` link to a file that doesn't exist. Holds the filename.
    Dangling(String),
    /// A link to another file in the vault, e.g. an image or `TODO.md`.
    File(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LinkSyntax {
    Markdown,
    Wiki,
}

/// Why a link's text doesn't describe the connection.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum GenericText {
    /// Empty, or a filler word like `here`.
    Filler,
    /// The target's filename or id, e.g. `[202006270656-thinking-in-systems.md](…)`.
    Filename,
    /// The target's slug as words, e.g. `[thinking in systems](…)`. Readable, so not linted.
    Title,
}

#[derive(Debug, Clone)]
pub struct Link {
    pub target: LinkTarget,
    pub text: String,
    /// The sentence containing the link.
    pub context: String,
    /// `Some` when the text names the target rather than saying why it's linked.
    pub generic_text: Option<GenericText>,
    pub syntax: LinkSyntax,
    pub line: usize,
}

impl Link {
    /// The link text, or the context sentence when the text says nothing.
    pub fn label(&self) -> &str {
        if self.generic_text.is_some() { &self.context } else { &self.text }
    }
}

/// What exists in the vault, used to resolve link destinations.
pub struct Resolver<'a> {
    pub notes: &'a HashSet<NoteId>,
    pub files: &'a HashSet<String>,
}

const GENERIC: &[&str] = &["here", "this", "that", "link", "see", "this note", "more"];
const MAX_CONTEXT: usize = 200;

/// A block of text (paragraph, list item, heading, …) and the links found in it.
struct Block {
    text: String,
    /// (index into `links`, start, end) as byte offsets into `text`.
    spans: Vec<(usize, usize, usize)>,
}

struct Open {
    target: LinkTarget,
    syntax: LinkSyntax,
    line: usize,
    start: usize,
}

pub fn extract(body: &str, resolver: &Resolver) -> Vec<Link> {
    let line_starts: Vec<usize> = std::iter::once(0).chain(body.match_indices('\n').map(|(i, _)| i + 1)).collect();
    let line_of = |offset: usize| line_starts.partition_point(|&s| s <= offset);

    let mut links: Vec<Link> = Vec::new();
    let mut blocks: Vec<Block> = Vec::new();
    let mut open: Option<Open> = None;
    let mut in_image = 0;

    for (event, range) in Parser::new_ext(body, Options::ENABLE_WIKILINKS | Options::ENABLE_TABLES).into_offset_iter() {
        match event {
            Event::Start(Tag::Paragraph | Tag::Heading { .. } | Tag::Item | Tag::TableCell) => {
                blocks.push(Block { text: String::new(), spans: Vec::new() });
            }
            Event::End(TagEnd::Paragraph | TagEnd::Heading(_) | TagEnd::Item | TagEnd::TableCell) => {
                if let Some(block) = blocks.pop() {
                    for (i, start, end) in block.spans {
                        links[i].context = sentence_around(&block.text, start, end);
                    }
                }
            }
            Event::Start(Tag::Image { .. }) => in_image += 1,
            Event::End(TagEnd::Image) => in_image -= 1,
            Event::Start(Tag::Link { link_type, dest_url, .. }) if in_image == 0 => {
                let syntax = match link_type {
                    LinkType::WikiLink { .. } => LinkSyntax::Wiki,
                    _ => LinkSyntax::Markdown,
                };
                if let Some(target) = resolve(&dest_url, syntax, resolver) {
                    let start = blocks.last().map_or(0, |b| b.text.len());
                    open = Some(Open { target, syntax, line: line_of(range.start), start });
                }
            }
            Event::End(TagEnd::Link) => {
                if let Some(o) = open.take() {
                    let block = blocks.last_mut();
                    let text = block.as_ref().map_or(String::new(), |b| b.text[o.start..].trim().to_string());
                    let generic_text = is_generic(&text, &o.target);
                    if let Some(b) = block {
                        b.spans.push((links.len(), o.start, b.text.len()));
                    }
                    links.push(Link {
                        target: o.target,
                        text,
                        context: String::new(),
                        generic_text,
                        syntax: o.syntax,
                        line: o.line,
                    });
                }
            }
            Event::Text(t) | Event::Code(t) if in_image == 0 => {
                if let Some(b) = blocks.last_mut() {
                    b.text.push_str(&t);
                }
            }
            Event::SoftBreak | Event::HardBreak => {
                if let Some(b) = blocks.last_mut() {
                    b.text.push(' ');
                }
            }
            _ => {}
        }
    }
    links
}

/// Turns a link destination into a target, or `None` for links that aren't about the vault
/// (URLs, in-page anchors, missing non-Markdown files).
fn resolve(dest: &str, syntax: LinkSyntax, resolver: &Resolver) -> Option<LinkTarget> {
    let dest = dest.trim();
    if dest.is_empty() || dest.starts_with('#') || has_scheme(dest) {
        return None;
    }
    let decoded = percent_decode(dest);
    let path = decoded.split(['#', '?']).next().unwrap_or_default();
    let mut name = path.rsplit('/').next().unwrap_or_default().to_string();
    if syntax == LinkSyntax::Wiki && !name.ends_with(".md") {
        name.push_str(".md");
    }
    if let Some(stem) = name.strip_suffix(".md")
        && let Some(id) = resolver.notes.get(stem) {
            return Some(LinkTarget::Note(id.clone()));
        }
    if resolver.files.contains(&name) {
        Some(LinkTarget::File(name))
    } else if name.ends_with(".md") {
        Some(LinkTarget::Dangling(name))
    } else {
        None
    }
}

fn has_scheme(dest: &str) -> bool {
    match dest.split_once(':') {
        Some((scheme, _)) => {
            scheme.len() > 1
                && scheme.starts_with(|c: char| c.is_ascii_alphabetic())
                && scheme.chars().all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c))
        }
        None => false,
    }
}

fn percent_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && let Some(b) = s.get(i + 1..i + 3).and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(b);
                i += 3;
                continue;
            }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn normalise(s: &str) -> String {
    let s = s.trim().to_lowercase();
    let s = s.strip_prefix("./").unwrap_or(&s);
    let s = s.strip_suffix(".md").unwrap_or(s);
    s.replace(['-', '_'], " ").split_whitespace().collect::<Vec<_>>().join(" ")
}

fn is_generic(text: &str, target: &LinkTarget) -> Option<GenericText> {
    let text = normalise(text);
    if text.is_empty() || GENERIC.contains(&text.as_str()) {
        return Some(GenericText::Filler);
    }
    match target {
        LinkTarget::Note(id) if text == normalise(id.as_str()) => Some(GenericText::Filename),
        LinkTarget::Note(id) if text == normalise(id.slug()) => Some(GenericText::Title),
        LinkTarget::Dangling(name) | LinkTarget::File(name) if text == normalise(name) => Some(GenericText::Filename),
        _ => None,
    }
}

/// The sentence in `text` containing the byte range `start..end`, capped at `MAX_CONTEXT` chars.
fn sentence_around(text: &str, start: usize, end: usize) -> String {
    let is_boundary = |i: usize| {
        text[..i].ends_with(['.', '!', '?']) && text[i..].starts_with(char::is_whitespace)
    };
    let from = (1..=start).rev().find(|&i| text.is_char_boundary(i) && is_boundary(i)).unwrap_or(0);
    let to = (end..text.len()).find(|&i| text.is_char_boundary(i) && is_boundary(i)).unwrap_or(text.len());
    let sentence = text[from..to].trim();
    if sentence.chars().count() <= MAX_CONTEXT {
        return sentence.to_string();
    }
    // Too long: keep a window centred on the link.
    let offset = text[from..start].trim_start().chars().count();
    let skip = offset.saturating_sub(MAX_CONTEXT / 2);
    let window: String = sentence.chars().skip(skip).take(MAX_CONTEXT).collect();
    format!("{}{}…", if skip > 0 { "…" } else { "" }, window.trim())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::note::parse_filename;

    fn links(body: &str) -> Vec<Link> {
        let notes: HashSet<NoteId> = ["202006270656-thinking-in-systems.md", "202101140712-product-discovery.md"]
            .iter()
            .map(|n| parse_filename(n).unwrap().0)
            .collect();
        let files: HashSet<String> = ["TODO.md".into(), "diagram.png".into()].into();
        extract(body, &Resolver { notes: &notes, files: &files })
    }

    fn note(id: &str) -> LinkTarget {
        LinkTarget::Note(parse_filename(&format!("{id}.md")).unwrap().0)
    }

    #[test]
    fn resolves_relative_links() {
        let l = links("See [systems](./202006270656-thinking-in-systems.md) and [disc](202101140712-product-discovery.md#top).");
        assert_eq!(l[0].target, note("202006270656-thinking-in-systems"));
        assert_eq!(l[1].target, note("202101140712-product-discovery"));
    }

    #[test]
    fn tolerates_spaces_and_encoding() {
        let l = links("[ 202006270656-thinking-in-systems.md ]( 202006270656-thinking-in-systems.md )\n\n[x](./202101140712%2Dproduct-discovery.md)");
        assert_eq!(l.len(), 2);
        assert_eq!(l[0].target, note("202006270656-thinking-in-systems"));
        assert_eq!(l[0].text, "202006270656-thinking-in-systems.md");
        assert_eq!(l[1].target, note("202101140712-product-discovery"));
    }

    #[test]
    fn dangling_files_and_ignored() {
        let l = links("[a](./202001010000-gone.md) [b](TODO.md) [c](https://x.com/a.md) [d](#anchor) [e](missing.png) ![img](diagram.png) [f](diagram.png)");
        let targets: Vec<_> = l.iter().map(|l| l.target.clone()).collect();
        assert_eq!(
            targets,
            vec![
                LinkTarget::Dangling("202001010000-gone.md".into()),
                LinkTarget::File("TODO.md".into()),
                LinkTarget::File("diagram.png".into()),
            ]
        );
    }

    #[test]
    fn skips_code() {
        assert!(links("`[a](202006270656-thinking-in-systems.md)`\n\n```\n[b](202006270656-thinking-in-systems.md)\n```").is_empty());
    }

    #[test]
    fn wikilinks() {
        let l = links("Also [[202006270656-thinking-in-systems]] and [[202101140712-product-discovery|discovery]].");
        assert_eq!(l[0].syntax, LinkSyntax::Wiki);
        assert_eq!(l[0].target, note("202006270656-thinking-in-systems"));
        assert_eq!(l[0].generic_text, Some(GenericText::Filename));
        assert_eq!(l[1].text, "discovery");
    }

    #[test]
    fn generic_text() {
        let l = links(
            "[here](./202006270656-thinking-in-systems.md) [thinking in systems](202006270656-thinking-in-systems.md) \
             [202006270656-thinking-in-systems.md](202006270656-thinking-in-systems.md) \
             [Thinking-In-Systems](202006270656-thinking-in-systems.md) [flow](202006270656-thinking-in-systems.md) \
             [](202006270656-thinking-in-systems.md)",
        );
        let generic: Vec<_> = l.iter().map(|l| l.generic_text).collect();
        use GenericText::*;
        assert_eq!(generic, vec![Some(Filler), Some(Title), Some(Filename), Some(Title), None, Some(Filler)]);
    }

    #[test]
    fn context_is_the_sentence() {
        let l = links("First idea. I think this connects to attention [here](./202006270656-thinking-in-systems.md). Last bit.");
        assert_eq!(l[0].context, "I think this connects to attention here.");
        assert_eq!(l[0].label(), "I think this connects to attention here.");
    }

    #[test]
    fn context_in_list_items_and_line_numbers() {
        let l = links("# T\n\n- one\n- two [x](202006270656-thinking-in-systems.md)\n  - nested [y](202101140712-product-discovery.md)\n");
        assert_eq!((l[0].context.as_str(), l[0].line), ("two x", 4));
        assert_eq!((l[1].context.as_str(), l[1].line), ("nested y", 5));
    }

    #[test]
    fn long_context_is_windowed() {
        let body = format!("{} [x](202006270656-thinking-in-systems.md) {}", "word ".repeat(100), "more ".repeat(100));
        let ctx = &links(&body)[0].context;
        assert!(ctx.chars().count() <= MAX_CONTEXT + 2);
        assert!(ctx.contains(" x "));
    }
}
