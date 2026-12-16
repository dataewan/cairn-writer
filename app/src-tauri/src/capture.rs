//! Capture: turn a web page or a file (e.g. a PDF) into a note. Claude reads the source through
//! the `claude` CLI, with only the one tool it needs (fetching the URL, or reading a private copy
//! of the file), and drafts a note; nothing is written to the vault until the draft is saved.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use cairn_core::Vault;
use serde::{Deserialize, Serialize};

pub const DEFAULT_INSTRUCTIONS: &str = r#"You're turning a source (a web page or a document) into one note for my Zettelkasten, a collection of short Markdown notes.

Read the source, then write the note:

- Start with a one-line reference: author, title in italics, and date if known.
- Then the key ideas in plain words, as short paragraphs or bullet points. Explain any term the source coins or relies on.
- Name the thinkers, examples and evidence it leans on, briefly.
- End with a short paragraph starting "What I take from it:" with what seems most useful or questionable. Keep it tentative; I'll rewrite it.

Write plainly, in British English, and keep it to what a reader needs to remember the source: usually 150 to 400 words. No headings unless the note really needs them. Don't invent anything the source doesn't say. If you can't read the source, say so in `problem` and leave the note empty.

The title is a few words naming the idea, not the source's own title unless that's already short.
"#;

const SCHEMA: &str = r#"{
  "type": "object",
  "properties": {
    "title": { "type": "string", "description": "A short title for the note, 2 to 8 words" },
    "body": { "type": "string", "description": "The note in Markdown, without the source line or a title heading" },
    "problem": { "type": "string", "description": "Empty, or why the source couldn't be read" }
  },
  "required": ["title", "body"]
}"#;

#[derive(Debug, Clone, Serialize)]
pub struct Draft {
    pub title: String,
    pub body: String,
    /// A note that already mentions this URL (e.g. a placeholder), which could be filled in.
    pub existing: Option<String>,
}

pub fn is_url(source: &str) -> bool {
    let s = source.trim();
    s.starts_with("http://") || s.starts_with("https://")
}

pub fn instructions_path(data_dir: &Path) -> Result<PathBuf, String> {
    let path = data_dir.join("capture.md");
    if !path.exists() {
        std::fs::create_dir_all(data_dir).map_err(|e| e.to_string())?;
        std::fs::write(&path, DEFAULT_INSTRUCTIONS).map_err(|e| e.to_string())?;
    }
    Ok(path)
}

/// A note that already contains `url`, so a placeholder isn't duplicated.
pub fn existing_note(vault: &Vault, url: &str) -> Option<String> {
    let url = url.trim().trim_end_matches('/');
    vault
        .notes()
        .find(|n| std::fs::read_to_string(&n.path).is_ok_and(|body| body.contains(url)))
        .map(|n| n.id.to_string())
}

/// Asks Claude to draft a note from `source` (a URL or a file path).
pub fn draft(vault: &Vault, source: &str, data_dir: &Path, model: Option<&str>) -> Result<Draft, String> {
    let claude = crate::ask::find_claude().ok_or("Can't find the claude command. Install Claude Code, or check it's in /opt/homebrew/bin or ~/.local/bin.")?;
    let instructions = std::fs::read_to_string(instructions_path(data_dir)?).map_err(|e| e.to_string())?;
    let source = source.trim();

    // Claude runs in a scratch folder of its own. For a file, it gets a copy there and can read
    // nothing else; for a URL, it can only fetch.
    let work = data_dir.join("capture").join(format!("{}", std::process::id() as u64 * 1000 + rand_suffix()));
    std::fs::create_dir_all(&work).map_err(|e| e.to_string())?;
    let (tool, prompt) = if is_url(source) {
        ("WebFetch", format!("Make a note from this web page: {source}"))
    } else {
        let file = Path::new(source);
        let name = file.file_name().and_then(|n| n.to_str()).ok_or("That isn't a file")?;
        std::fs::copy(file, work.join(name)).map_err(|e| format!("Can't read {source}: {e}"))?;
        ("Read", format!("Make a note from the file {name} in the current folder."))
    };

    let mut command = Command::new(claude);
    command
        .args(["-p", "--output-format", "json", "--no-session-persistence", "--json-schema", SCHEMA])
        .args(["--tools", tool, "--allowedTools", tool])
        .arg("--system-prompt")
        .arg(&instructions)
        .current_dir(&work)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(model) = model {
        command.args(["--model", model]);
    }
    let result = (|| {
        let mut child = command.spawn().map_err(|e| format!("Can't start claude: {e}"))?;
        child.stdin.take().ok_or("no stdin")?.write_all(prompt.as_bytes()).map_err(|e| e.to_string())?;
        child.wait_with_output().map_err(|e| e.to_string())
    })();
    let _ = std::fs::remove_dir_all(&work);
    let out = result?;

    #[derive(Deserialize)]
    struct Reply {
        is_error: Option<bool>,
        result: Option<String>,
        structured_output: Option<Output>,
    }
    #[derive(Deserialize)]
    struct Output {
        title: String,
        body: String,
        #[serde(default)]
        problem: String,
    }
    let reply: Reply = serde_json::from_slice(&out.stdout).map_err(|_| {
        let stderr = String::from_utf8_lossy(&out.stderr);
        format!("claude didn't answer as expected. {}", stderr.lines().last().unwrap_or("Is Claude Code logged in?"))
    })?;
    if reply.is_error == Some(true) {
        return Err(reply.result.unwrap_or_else(|| "claude reported an error".into()));
    }
    let output = reply.structured_output.ok_or("claude didn't return a note")?;
    if !output.problem.trim().is_empty() && output.body.trim().is_empty() {
        return Err(output.problem);
    }
    let existing = if is_url(source) { existing_note(vault, source) } else { None };
    Ok(Draft { title: output.title.trim().to_string(), body: output.body.trim().to_string(), existing })
}

fn rand_suffix() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.subsec_nanos() as u64 % 1000)
}

/// The note's first line: the URL, or a link to the PDF copied into the vault, or the file's path.
pub fn source_line(source: &str, copied_pdf: Option<&str>) -> String {
    let source = source.trim();
    match copied_pdf {
        Some(name) => {
            let original = Path::new(source).file_name().and_then(|n| n.to_str()).unwrap_or(name);
            format!("[{original}](./{name})")
        }
        None => source.to_string(),
    }
}

/// The full text of a new note: source line, then the draft, then any links chosen.
pub fn note_text(source_line: &str, body: &str, links: &[(String, String)]) -> String {
    let mut text = format!("{source_line}\n\n{}\n", body.trim());
    if !links.is_empty() {
        text += "\n";
        for (id, title) in links {
            text += &format!("- [{title}](./{id}.md)\n");
        }
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognises_urls() {
        assert!(is_url(" https://example.com/a "));
        assert!(!is_url("/Users/me/paper.pdf"));
    }

    #[test]
    fn source_lines() {
        assert_eq!(source_line("https://example.com/a", None), "https://example.com/a");
        assert_eq!(source_line("/Users/me/Downloads/Paper Final.pdf", Some("202612151420-paper.pdf")), "[Paper Final.pdf](./202612151420-paper.pdf)");
    }

    #[test]
    fn note_text_has_source_body_and_links() {
        let text = note_text("https://x.com", "Key idea.\n", &[("202001010900-a".into(), "A note".into())]);
        assert_eq!(text, "https://x.com\n\nKey idea.\n\n- [A note](./202001010900-a.md)\n");
    }

    #[test]
    fn finds_a_note_holding_the_url() {
        let root = std::env::temp_dir().join(format!("cairn-capture-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        std::fs::write(root.join("202001010900-placeholder.md"), "https://example.com/post\n").unwrap();
        std::fs::write(root.join("202001010901-other.md"), "nothing here\n").unwrap();
        let vault = Vault::load(&root).unwrap();
        assert_eq!(existing_note(&vault, "https://example.com/post/").as_deref(), Some("202001010900-placeholder"));
        assert_eq!(existing_note(&vault, "https://example.com/other"), None);
        std::fs::remove_dir_all(&root).unwrap();
    }

    /// Calls the real `claude` CLI on a web page: `cargo test -p cairn-writer -- --ignored`.
    #[test]
    #[ignore]
    fn drafts_a_note_from_a_url_for_real() {
        let vault = Vault::load(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/vault")).unwrap();
        let dir = std::env::temp_dir().join(format!("cairn-capture-live-{}", std::process::id()));
        let draft = draft(&vault, "https://stunlaw.blogspot.com/2025/07/involution-and-artificial-intelligence.html", &dir, Some("haiku")).unwrap();
        println!("{}\n\n{}", draft.title, draft.body);
        assert!(!draft.title.is_empty() && draft.body.len() > 200);
        assert!(!dir.join("capture").read_dir().unwrap().any(|_| true), "scratch folder left behind");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Calls the real `claude` CLI on a PDF: `CAIRN_TEST_PDF=… cargo test -p cairn-writer -- --ignored`.
    #[test]
    #[ignore]
    fn drafts_a_note_from_a_pdf_for_real() {
        let Ok(pdf) = std::env::var("CAIRN_TEST_PDF") else { return };
        let vault = Vault::load(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/vault")).unwrap();
        let dir = std::env::temp_dir().join(format!("cairn-capture-pdf-{}", std::process::id()));
        let draft = draft(&vault, &pdf, &dir, Some("haiku")).unwrap();
        println!("{}\n\n{}", draft.title, draft.body);
        assert!(!draft.title.is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
