//! `cairn guard`: a Claude Code `PreToolUse` hook that keeps private notes away from Claude.
//!
//! Blocks file tools whose path is a gitignored file in the vault, and shell commands that
//! name one. It can't see into commands like `grep -r` that read files they don't name; the
//! vault's AGENTS.md asks agents to search with `rg` or the Grep tool, which skip gitignored
//! files.
//!
//! Exit codes follow the hook protocol: 0 allows the call, 2 blocks it with stderr as the
//! reason. Unreadable input also blocks, so a broken hook fails closed.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

use cairn_core::Privacy;
use serde_json::Value;

const PATH_FIELDS: &[&str] = &["file_path", "notebook_path", "path", "paths"];

pub fn run(vault: &Path) -> ExitCode {
    let mut input = String::new();
    let parsed = std::io::stdin().read_to_string(&mut input).ok().and_then(|_| serde_json::from_str::<Value>(&input).ok());
    let Some(hook) = parsed else {
        return block("cairn guard couldn't read the hook input, so the call was blocked to be safe");
    };
    match check(vault, &hook) {
        Some(reason) => block(&reason),
        None => ExitCode::SUCCESS,
    }
}

fn block(reason: &str) -> ExitCode {
    eprintln!("{reason}");
    ExitCode::from(2)
}

/// Returns why the call must be blocked, or `None` to allow it.
pub fn check(vault: &Path, hook: &Value) -> Option<String> {
    let privacy = Privacy::load(vault);
    let tool_input = &hook["tool_input"];
    let cwd = hook["cwd"].as_str().map(PathBuf::from).unwrap_or_else(|| vault.to_path_buf());

    for path in paths(tool_input) {
        let path = cwd.join(path);
        if privacy.is_private(&path) {
            return Some(format!("{} is private (gitignored in the vault), so Claude may not access it.", path.display()));
        }
    }

    let command = tool_input["command"].as_str().unwrap_or_default();
    if !command.is_empty() {
        for file in privacy.private_files() {
            let name = file.file_name()?.to_str()?;
            let stem = name.strip_suffix(".md").unwrap_or(name);
            if command.contains(stem) {
                return Some(format!("This command names {name}, which is private (gitignored in the vault), so it was blocked."));
            }
        }
    }
    None
}

fn paths(tool_input: &Value) -> Vec<&str> {
    PATH_FIELDS
        .iter()
        .flat_map(|field| match &tool_input[field] {
            Value::String(s) => vec![s.as_str()],
            Value::Array(items) => items.iter().filter_map(Value::as_str).collect(),
            _ => vec![],
        })
        .collect()
}
