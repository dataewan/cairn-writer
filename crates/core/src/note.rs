use std::fmt;
use std::path::PathBuf;

use jiff::civil::DateTime;
use serde::Serialize;

use crate::links::Link;

/// A note's identity: its filename without `.md`, e.g. `202006100416-realtime-personalisation-bigtable`.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
#[serde(transparent)]
pub struct NoteId(String);

impl NoteId {
    pub fn as_str(&self) -> &str {
        &self.0
    }

    /// The part after the timestamp, e.g. `realtime-personalisation-bigtable`.
    pub fn slug(&self) -> &str {
        &self.0[13..]
    }

    pub fn filename(&self) -> String {
        format!("{}.md", self.0)
    }
}

impl std::borrow::Borrow<str> for NoteId {
    fn borrow(&self) -> &str {
        &self.0
    }
}

impl fmt::Display for NoteId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

#[derive(Debug, Clone)]
pub struct Note {
    pub id: NoteId,
    /// `None` when the timestamp in the filename isn't a real date.
    pub created: Option<DateTime>,
    pub title: String,
    /// The start of the note as plain text, for previews.
    pub excerpt: String,
    pub path: PathBuf,
    pub private: bool,
    pub links: Vec<Link>,
}

/// Parses `YYYYMMDDHHMM-slug.md`. Returns `None` for files outside the naming pattern.
pub fn parse_filename(name: &str) -> Option<(NoteId, Option<DateTime>)> {
    let stem = name.strip_suffix(".md")?;
    let (stamp, slug) = (stem.get(..12)?, stem.get(12..)?);
    if !stamp.bytes().all(|b| b.is_ascii_digit()) || !slug.starts_with('-') || slug.len() < 2 {
        return None;
    }
    let n = |r: std::ops::Range<usize>| stamp[r].parse::<i16>().unwrap();
    let created = DateTime::new(n(0..4), n(4..6) as i8, n(6..8) as i8, n(8..10) as i8, n(10..12) as i8, 0, 0).ok();
    Some((NoteId(stem.to_string()), created))
}

/// The first `# ` heading in the first five lines, otherwise the slug as words.
pub fn title(id: &NoteId, body: &str) -> String {
    body.lines()
        .take(5)
        .find_map(|l| l.trim_start().strip_prefix("# "))
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| id.slug().replace('-', " "))
}

const EXCERPT_CHARS: usize = 200;

/// The first `EXCERPT_CHARS` characters of the note as plain text, without a leading
/// `# ` title heading.
pub fn excerpt(body: &str) -> String {
    use pulldown_cmark::{Event, Parser, Tag, TagEnd};
    let mut text = String::new();
    let mut in_title = false;
    for event in Parser::new(body) {
        match event {
            Event::Start(Tag::Heading { level: pulldown_cmark::HeadingLevel::H1, .. }) if text.is_empty() => in_title = true,
            Event::End(TagEnd::Heading(_)) if in_title => in_title = false,
            Event::Text(t) | Event::Code(t) if !in_title => text.push_str(&t),
            Event::SoftBreak
            | Event::HardBreak
            | Event::End(TagEnd::Paragraph | TagEnd::Item | TagEnd::Heading(_) | TagEnd::CodeBlock | TagEnd::TableCell) => text.push(' '),
            _ => {}
        }
        if text.len() > EXCERPT_CHARS * 4 {
            break;
        }
    }
    let words: Vec<&str> = text.split_whitespace().collect();
    let joined = words.join(" ");
    if joined.chars().count() <= EXCERPT_CHARS {
        return joined;
    }
    let cut: String = joined.chars().take(EXCERPT_CHARS).collect();
    format!("{}…", cut.rsplit_once(' ').map_or(cut.as_str(), |(head, _)| head))
}

/// Lowercase ASCII words joined by `-`: `"Boehm's Curve!"` → `boehms-curve`.
pub fn slugify(title: &str) -> String {
    let mut slug = String::new();
    for c in title.chars().filter(|c| !matches!(c, '\'' | '’')) {
        if c.is_ascii_alphanumeric() {
            slug.push(c.to_ascii_lowercase());
        } else if !slug.is_empty() && !slug.ends_with('-') {
            slug.push('-');
        }
    }
    slug.trim_end_matches('-').to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_note_filenames() {
        let (id, created) = parse_filename("202006100416-realtime-personalisation-bigtable.md").unwrap();
        assert_eq!(id.as_str(), "202006100416-realtime-personalisation-bigtable");
        assert_eq!(id.slug(), "realtime-personalisation-bigtable");
        assert_eq!(created.unwrap().to_string(), "2020-06-10T04:16:00");
    }

    #[test]
    fn invalid_date_still_parses() {
        let (_, created) = parse_filename("202013451200-x.md").unwrap();
        assert!(created.is_none());
    }

    #[test]
    fn rejects_other_files() {
        for name in ["TODO.md", "202006100416.md", "202006100416-.md", "20200610041-x.md", "202006100416-x.txt", "202006100416_x.md"] {
            assert!(parse_filename(name).is_none(), "{name}");
        }
    }

    #[test]
    fn excerpts() {
        assert_eq!(excerpt("# Title\n\nSome *text* with a [link](x.md).\n\n- one\n- two"), "Some text with a link. one two");
        let long = excerpt(&"word ".repeat(100));
        assert!(long.ends_with("word…") && long.chars().count() <= EXCERPT_CHARS + 1);
    }

    #[test]
    fn slugs() {
        assert_eq!(slugify("Boehm's Curve!"), "boehms-curve");
        assert_eq!(slugify("  AI maturity — in the SDLC  "), "ai-maturity-in-the-sdlc");
        assert_eq!(slugify("brainstorming doesn’t work"), "brainstorming-doesnt-work");
        assert_eq!(slugify("1001 albums"), "1001-albums");
        assert_eq!(slugify("—"), "");
    }

    #[test]
    fn title_from_heading_or_slug() {
        let (id, _) = parse_filename("202006100416-movie-database.md").unwrap();
        assert_eq!(title(&id, "\n# Movie DB\nbody"), "Movie DB");
        assert_eq!(title(&id, "TODO\nbody"), "movie database");
        assert_eq!(title(&id, "a\nb\nc\nd\ne\n# Too late"), "movie database");
        assert_eq!(title(&id, "## Not h1"), "movie database");
    }
}
