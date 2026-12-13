use std::path::Path;

use ignore::gitignore::{Gitignore, GitignoreBuilder};

/// Decides which notes are private: anything matched by the vault's `.gitignore`.
pub struct Privacy(Gitignore);

impl Privacy {
    pub fn load(root: &Path) -> Privacy {
        let mut builder = GitignoreBuilder::new(root);
        // A missing or unreadable .gitignore means nothing is private.
        let _ = builder.add(root.join(".gitignore"));
        Privacy(builder.build().unwrap_or_else(|_| Gitignore::empty()))
    }

    pub fn is_private(&self, path: &Path) -> bool {
        self.0.matched_path_or_any_parents(path, false).is_ignore()
    }
}
