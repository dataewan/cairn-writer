use std::path::PathBuf;

use serde::Serialize;

use crate::Vault;
use crate::links::{GenericText, LinkSyntax, LinkTarget};
use crate::note::NoteId;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Error,
    Warning,
    Info,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Rule {
    DanglingLink,
    InvalidDate,
    Wikilink,
    GenericLinkText,
    SelfLink,
    LooseFile,
}

impl Rule {
    pub fn severity(self) -> Severity {
        match self {
            Rule::DanglingLink | Rule::InvalidDate => Severity::Error,
            Rule::Wikilink => Severity::Warning,
            Rule::GenericLinkText | Rule::SelfLink | Rule::LooseFile => Severity::Info,
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Rule::DanglingLink => "dangling-link",
            Rule::InvalidDate => "invalid-date",
            Rule::Wikilink => "wikilink",
            Rule::GenericLinkText => "generic-link-text",
            Rule::SelfLink => "self-link",
            Rule::LooseFile => "loose-file",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Finding {
    pub rule: Rule,
    pub severity: Severity,
    /// The note the finding is in, or `None` for loose files.
    pub note: Option<NoteId>,
    pub path: PathBuf,
    pub line: Option<usize>,
    pub message: String,
}

impl Vault {
    /// All findings, grouped by rule and then in note order.
    pub fn lint(&self) -> Vec<Finding> {
        let mut findings = Vec::new();
        let mut add = |rule: Rule, note: Option<&NoteId>, path: &PathBuf, line, message: String| {
            findings.push(Finding { rule, severity: rule.severity(), note: note.cloned(), path: path.clone(), line, message });
        };
        for n in self.notes() {
            if n.created.is_none() {
                add(Rule::InvalidDate, Some(&n.id), &n.path, None, format!("filename timestamp {} is not a real date", &n.id.as_str()[..12]));
            }
            for l in &n.links {
                let line = Some(l.line);
                match &l.target {
                    LinkTarget::Dangling(t) => add(Rule::DanglingLink, Some(&n.id), &n.path, line, format!("links to {t}, which doesn't exist")),
                    LinkTarget::Note(to) if *to == n.id => add(Rule::SelfLink, Some(&n.id), &n.path, line, "links to itself".into()),
                    _ => {}
                }
                if l.syntax == LinkSyntax::Wiki {
                    let suggestion = match &l.target {
                        LinkTarget::Note(to) => {
                            let text = if l.generic_text.is_some() { self.note(to).map_or(to.as_str(), |t| &t.title) } else { &l.text };
                            format!("[{text}](./{})", to.filename())
                        }
                        LinkTarget::Dangling(t) | LinkTarget::File(t) => format!("[{}](./{t})", l.text),
                    };
                    add(Rule::Wikilink, Some(&n.id), &n.path, line, format!("wikilink; use {suggestion}"));
                }
                if matches!(l.generic_text, Some(GenericText::Filler | GenericText::Filename)) && l.syntax == LinkSyntax::Markdown && !matches!(l.target, LinkTarget::Dangling(_)) {
                    add(Rule::GenericLinkText, Some(&n.id), &n.path, line, format!("[{}] says nothing; context: \"{}\"", l.text, l.context));
                }
            }
        }
        for path in &self.loose {
            add(Rule::LooseFile, None, path, None, "doesn't match YYYYMMDDHHMM-slug.md, so it's not in the graph".into());
        }
        findings.sort_by(|a, b| (a.rule, &a.path, a.line).cmp(&(b.rule, &b.path, b.line)));
        findings
    }
}
