use std::path::{Component, Path, PathBuf};

use ignore::gitignore::{Gitignore, GitignoreBuilder};

/// Decides which notes are private: anything matched by the vault's `.gitignore`.
pub struct Privacy {
    root: PathBuf,
    ignore: Gitignore,
}

impl Privacy {
    pub fn load(root: &Path) -> Privacy {
        let root = absolute(root);
        let mut builder = GitignoreBuilder::new(&root);
        // A missing or unreadable .gitignore means nothing is private.
        let _ = builder.add(root.join(".gitignore"));
        let ignore = builder.build().unwrap_or_else(|_| Gitignore::empty());
        Privacy { root, ignore }
    }

    /// Whether `path` is inside the vault and matched by `.gitignore`. Relative paths are
    /// taken relative to the vault. `.git` itself is never treated as private.
    pub fn is_private(&self, path: &Path) -> bool {
        let path = absolute(&self.root.join(path));
        match path.strip_prefix(&self.root) {
            Ok(rel) if !rel.as_os_str().is_empty() && !rel.starts_with(".git") => {
                self.ignore.matched_path_or_any_parents(&path, path.is_dir()).is_ignore()
            }
            _ => false,
        }
    }

    /// Every private file in the top level of the vault.
    pub fn private_files(&self) -> Vec<PathBuf> {
        let Ok(entries) = std::fs::read_dir(&self.root) else { return Vec::new() };
        let mut files: Vec<PathBuf> = entries.flatten().map(|e| e.path()).filter(|p| p.is_file() && self.is_private(p)).collect();
        files.sort();
        files
    }
}

/// Makes `path` absolute and resolves symlinks where it exists, without requiring it to exist.
fn absolute(path: &Path) -> PathBuf {
    if let Ok(p) = path.canonicalize() {
        return p;
    }
    let mut out = PathBuf::new();
    for c in std::path::absolute(path).unwrap_or_else(|_| path.to_path_buf()).components() {
        match c {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            c => out.push(c),
        }
    }
    // Resolve the deepest existing ancestor so /var vs /private/var style symlinks line up.
    let mut existing = out.clone();
    let mut rest = Vec::new();
    while !existing.exists() {
        match existing.file_name() {
            Some(name) => rest.push(name.to_owned()),
            None => return out,
        }
        existing.pop();
    }
    let mut resolved = existing.canonicalize().unwrap_or(existing);
    resolved.extend(rest.iter().rev());
    resolved
}
