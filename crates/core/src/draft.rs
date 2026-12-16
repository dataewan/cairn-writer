//! Drafts: one Markdown file per piece of writing, `cairn-<name>.md`, next to the notes so
//! links work the same way.

use std::path::PathBuf;

use crate::{Error, Result, Vault};

/// Draft files are `cairn-<name>.md` in the vault folder.
pub const PREFIX: &str = "cairn-";

/// Whether a filename in the vault is a draft.
pub fn is_draft_file(name: &str) -> bool {
    name.strip_prefix(PREFIX).and_then(|n| n.strip_suffix(".md")).is_some_and(|n| !n.is_empty())
}

/// A draft is just its file; these are the operations on draft files.
pub struct Draft;

impl Draft {
    /// Names of the drafts in the vault, sorted.
    pub fn list(vault: &Vault) -> Vec<String> {
        let Ok(entries) = std::fs::read_dir(&vault.root) else { return Vec::new() };
        let mut names: Vec<String> = entries
            .flatten()
            .filter_map(|e| {
                let file = e.file_name().into_string().ok()?;
                is_draft_file(&file).then(|| file[PREFIX.len()..file.len() - 3].to_string())
            })
            .collect();
        names.sort();
        names
    }

    /// Creates `cairn-<slug of title>.md` containing just the title, and returns the draft's
    /// name. Fails if a draft with that name already exists.
    pub fn create(vault: &Vault, title: &str) -> Result<String> {
        let title = title.trim();
        let name = crate::slugify(title);
        if name.is_empty() {
            return Err(Error::BadTitle(title.to_string()));
        }
        let path = Draft::path(vault, &name);
        let mut file = std::fs::OpenOptions::new().write(true).create_new(true).open(&path).map_err(|source| match source.kind() {
            std::io::ErrorKind::AlreadyExists => Error::Exists(path.clone()),
            _ => Error::Create { path: path.clone(), source },
        })?;
        std::io::Write::write_all(&mut file, format!("# {title}\n").as_bytes()).map_err(|source| Error::Create { path, source })?;
        Ok(name)
    }

    pub fn path(vault: &Vault, name: &str) -> PathBuf {
        vault.root.join(format!("{PREFIX}{name}.md"))
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::*;

    #[test]
    fn creates_drafts() {
        let root = std::env::temp_dir().join(format!("cairn-writer-create-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let vault = Vault::load(&root).unwrap();
        assert_eq!(Draft::create(&vault, " Boehm's Curve essay ").unwrap(), "boehms-curve-essay");
        assert_eq!(std::fs::read_to_string(root.join("cairn-boehms-curve-essay.md")).unwrap(), "# Boehm's Curve essay\n");
        assert_eq!(Draft::list(&vault), vec!["boehms-curve-essay"]);
        assert!(matches!(Draft::create(&vault, "boehms curve essay"), Err(Error::Exists(_))));
        assert!(matches!(Draft::create(&vault, "—"), Err(Error::BadTitle(_))));
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn lists_fixture_drafts() {
        let vault = Vault::load(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/vault")).unwrap();
        assert_eq!(Draft::list(&vault), vec!["systems"]);
        assert!(is_draft_file("cairn-x.md") && !is_draft_file("cairn-.md") && !is_draft_file("202001010900-cairn-x.md"));
    }
}
