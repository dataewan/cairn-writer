//! "Ask Claude": sends the section being written, the document's outline and related notes to
//! Claude (through the `claude` CLI, using the person's own login) and returns points to consider.
//! What Claude is asked for lives in an editable file, `ask.md` in the app's data folder.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use cairn_core::Vault;
use serde::{Deserialize, Serialize};

/// The instructions used until the person edits `ask.md`. The output format is fixed by the
/// app (see `SCHEMA`), so the file only needs to say what to look for.
pub const DEFAULT_INSTRUCTIONS: &str = r#"You're helping me write a piece built from my Zettelkasten (a collection of short notes).

You'll get the outline of the whole piece, the section I'm working on, and notes from my
Zettelkasten that seem related to it.

Give me 4 to 6 points about this section. Each point has a kind:

- idea: an angle or connection I haven't made yet
- gap: something the section assumes or skips that a reader would want supported
- counter-argument: where a thoughtful reader would push back
- to research: a question my notes don't answer, with what I could read to answer it

Ground the points in my notes where you can, and list the ids of the notes each point draws on.
Be specific to what I've written. One or two sentences per point. British English.
Don't rewrite my prose, and don't summarise the section back to me.
"#;

/// The instructions for asking about the shelf: what joins the notes, rather than one section.
pub const DEFAULT_SHELF_INSTRUCTIONS: &str = r#"You're helping me think across notes I've gathered from my Zettelkasten (a collection of short notes).

You'll get the notes I've put on my shelf, and the title of the piece I'm working on if there is one.

Give me 4 to 6 points about these notes taken together. Each point has a kind:

- connection: an idea that joins two or more of the notes, which none of them says on its own
- similarity: notes that make the same point in different words or contexts
- tension: notes that pull in different directions or disagree
- to research: a gap between the notes, with what I could read to fill it

List the ids of the notes each point draws on; most points should draw on two or more.
Be specific to what the notes say. One or two sentences per point. British English.
Don't summarise the notes back to me one by one.
"#;

/// The shape Claude must answer in, enforced by `claude --json-schema`.
const SCHEMA: &str = r#"{
  "type": "object",
  "properties": {
    "points": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "kind": { "type": "string", "description": "The kind of point, as named in the instructions" },
          "title": { "type": "string", "description": "A short title for the point, 3 to 8 words" },
          "text": { "type": "string" },
          "research": { "type": "string", "description": "For research points: what to read or look up. Empty otherwise." },
          "notes": { "type": "array", "items": { "type": "string" }, "description": "Ids of the notes this point draws on" }
        },
        "required": ["kind", "title", "text", "notes"]
      }
    }
  },
  "required": ["points"]
}"#;

/// Each note's text is cut to this many characters, and all notes together to `TOTAL_CHARS`.
const NOTE_CHARS: usize = 6_000;
const TOTAL_CHARS: usize = 40_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Point {
    pub kind: String,
    pub title: String,
    pub text: String,
    #[serde(default)]
    pub research: String,
    #[serde(default)]
    pub notes: Vec<String>,
}

/// What's being asked about: a section of the draft, or the notes on the shelf.
#[derive(Debug, Clone, Copy, Default, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    #[default]
    Section,
    Shelf,
}

#[derive(Debug, Clone, Deserialize)]
pub struct Request {
    #[serde(default)]
    pub mode: Mode,
    pub title: Option<String>,
    #[serde(default)]
    pub outline: Vec<String>,
    #[serde(default)]
    pub section: String,
    pub notes: Vec<String>,
}

/// What would be sent, so the button can say so before anything goes.
#[derive(Debug, Serialize)]
pub struct Size {
    pub notes: usize,
    pub words: usize,
}

/// The editable instructions for a mode (`ask.md` or `ask-shelf.md`), written out with the
/// defaults the first time they're needed.
pub fn instructions_path(data_dir: &Path, mode: Mode) -> Result<PathBuf, String> {
    let (file, default) = match mode {
        Mode::Section => ("ask.md", DEFAULT_INSTRUCTIONS),
        Mode::Shelf => ("ask-shelf.md", DEFAULT_SHELF_INSTRUCTIONS),
    };
    let path = data_dir.join(file);
    if !path.exists() {
        std::fs::create_dir_all(data_dir).map_err(|e| e.to_string())?;
        std::fs::write(&path, default).map_err(|e| e.to_string())?;
    }
    Ok(path)
}

/// The notes that may be sent, in order, as (id, title, text). Private notes never are.
fn shareable_notes(vault: &Vault, ids: &[String]) -> Vec<(String, String, String)> {
    let mut total = 0;
    ids.iter()
        .filter_map(|id| vault.note_by_name(id))
        .filter(|n| !n.private)
        .filter_map(|n| {
            let body = std::fs::read_to_string(&n.path).ok()?;
            let body: String = body.chars().take(NOTE_CHARS).collect();
            if total + body.len() > TOTAL_CHARS {
                return None;
            }
            total += body.len();
            Some((n.id.to_string(), n.title.clone(), body))
        })
        .collect()
}

pub fn size(vault: &Vault, request: &Request) -> Size {
    let notes = shareable_notes(vault, &request.notes);
    let words = request.section.split_whitespace().count() + notes.iter().map(|(_, _, b)| b.split_whitespace().count()).sum::<usize>();
    Size { notes: notes.len(), words }
}

fn prompt(vault: &Vault, request: &Request) -> String {
    let mut out = String::new();
    if let Some(title) = &request.title {
        out += &format!("# The piece: {title}\n\n");
    }
    if request.mode == Mode::Shelf {
        out += "## The notes on my shelf\n\n";
        for (id, title, body) in shareable_notes(vault, &request.notes) {
            out += &format!("### {title} (id: {id})\n\n{}\n\n", body.trim());
        }
        return out;
    }
    if !request.outline.is_empty() {
        out += "## Outline\n";
        for heading in &request.outline {
            out += &format!("{heading}\n");
        }
        out += "\n";
    }
    out += &format!("## The section I'm working on\n\n{}\n\n", request.section.trim());
    let notes = shareable_notes(vault, &request.notes);
    if !notes.is_empty() {
        out += "## Related notes from my Zettelkasten\n\n";
        for (id, title, body) in notes {
            out += &format!("### {title} (id: {id})\n\n{}\n\n", body.trim());
        }
    }
    out
}

/// Apps opened from Finder get a minimal PATH, so look in the usual places.
pub(crate) fn find_claude() -> Option<PathBuf> {
    let home = dirs::home_dir().unwrap_or_default();
    ["/opt/homebrew/bin/claude", "/usr/local/bin/claude"]
        .into_iter()
        .map(PathBuf::from)
        .chain([home.join(".local/bin/claude"), home.join(".claude/local/claude"), home.join(".npm-global/bin/claude")])
        .find(|p| p.is_file())
}

/// Runs `claude -p` with no tools, so Claude sees only what's sent, and returns its points.
/// Ids it cites that aren't in the vault are dropped.
pub fn ask(vault: &Vault, request: &Request, data_dir: &Path, model: Option<&str>) -> Result<Vec<Point>, String> {
    let claude = find_claude().ok_or("Can't find the claude command. Install Claude Code, or check it's in /opt/homebrew/bin or ~/.local/bin.")?;
    let instructions = std::fs::read_to_string(instructions_path(data_dir, request.mode)?).map_err(|e| e.to_string())?;
    let mut command = Command::new(claude);
    command
        .args(["-p", "--output-format", "json", "--tools", "", "--no-session-persistence", "--json-schema", SCHEMA])
        .arg("--system-prompt")
        .arg(&instructions)
        // Run outside the vault so no project instructions or settings are picked up.
        .current_dir(data_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(model) = model {
        command.args(["--model", model]);
    }
    let mut child = command.spawn().map_err(|e| format!("Can't start claude: {e}"))?;
    child.stdin.take().ok_or("no stdin")?.write_all(prompt(vault, request).as_bytes()).map_err(|e| e.to_string())?;
    let out = child.wait_with_output().map_err(|e| e.to_string())?;

    #[derive(Deserialize)]
    struct Reply {
        is_error: Option<bool>,
        result: Option<String>,
        structured_output: Option<Points>,
    }
    #[derive(Deserialize)]
    struct Points {
        points: Vec<Point>,
    }
    let reply: Reply = serde_json::from_slice(&out.stdout).map_err(|_| {
        let stderr = String::from_utf8_lossy(&out.stderr);
        format!("claude didn't answer as expected. {}", stderr.lines().last().unwrap_or("Is Claude Code logged in?"))
    })?;
    if reply.is_error == Some(true) {
        return Err(reply.result.unwrap_or_else(|| "claude reported an error".into()));
    }
    let mut points = reply.structured_output.ok_or("claude didn't return any points")?.points;
    for p in &mut points {
        p.notes.retain(|id| vault.note_by_name(id).is_some_and(|n| !n.private));
    }
    Ok(points)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vault() -> Vault {
        Vault::load(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/vault")).unwrap()
    }

    fn request(notes: &[&str]) -> Request {
        Request {
            mode: Mode::Section,
            title: Some("Thinking in systems".into()),
            outline: vec!["# Thinking in systems".into(), "## Loops".into()],
            section: "## Loops\nFeedback is everything.".into(),
            notes: notes.iter().map(|s| s.to_string()).collect(),
        }
    }

    #[test]
    fn never_sends_private_notes() {
        let v = vault();
        let r = request(&["202001021000-stocks-and-flows", "202001111900-private-client", "202001019999-missing"]);
        let text = prompt(&v, &r);
        assert!(text.contains("stocks and flows (id: 202001021000-stocks-and-flows)"));
        assert!(!text.contains("private-client") && !text.contains("Client notes"));
        assert_eq!(size(&v, &r).notes, 1);
    }

    #[test]
    fn shelf_prompt_has_only_the_shelf_notes() {
        let mut r = request(&["202001021000-stocks-and-flows", "202001051300-feedback-loops", "202001111900-private-client"]);
        r.mode = Mode::Shelf;
        let text = prompt(&vault(), &r);
        assert!(text.starts_with("# The piece: Thinking in systems\n\n## The notes on my shelf\n\n### stocks and flows (id: 202001021000-stocks-and-flows)"));
        assert!(text.contains("(id: 202001051300-feedback-loops)"));
        assert!(!text.contains("private-client") && !text.contains("section I'm working on"));
    }

    #[test]
    fn prompt_has_outline_and_section() {
        let text = prompt(&vault(), &request(&[]));
        assert!(text.starts_with("# The piece: Thinking in systems\n\n## Outline\n# Thinking in systems\n## Loops\n"));
        assert!(text.contains("## The section I'm working on\n\n## Loops\nFeedback is everything."));
    }

    #[test]
    fn writes_default_instructions_once() {
        let dir = std::env::temp_dir().join(format!("cairn-ask-{}", std::process::id()));
        let path = instructions_path(&dir, Mode::Section).unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), DEFAULT_INSTRUCTIONS);
        std::fs::write(&path, "mine").unwrap();
        assert_eq!(std::fs::read_to_string(instructions_path(&dir, Mode::Section).unwrap()).unwrap(), "mine");
        let shelf = instructions_path(&dir, Mode::Shelf).unwrap();
        assert_eq!(std::fs::read_to_string(shelf).unwrap(), DEFAULT_SHELF_INSTRUCTIONS);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Calls the real `claude` CLI: `cargo test -p cairn-writer -- --ignored`.
    #[test]
    #[ignore]
    fn asks_claude_for_real() {
        let dir = std::env::temp_dir().join(format!("cairn-ask-live-{}", std::process::id()));
        let r = request(&["202001021000-stocks-and-flows", "202001051300-feedback-loops", "202001111900-private-client"]);
        let points = ask(&vault(), &r, &dir, Some("haiku")).unwrap();
        println!("{points:#?}");
        assert!(!points.is_empty());
        assert!(points.iter().all(|p| p.notes.iter().all(|id| id != "202001111900-private-client")));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// Calls the real `claude` CLI about a shelf: `cargo test -p cairn-writer -- --ignored`.
    #[test]
    #[ignore]
    fn asks_claude_about_the_shelf_for_real() {
        let dir = std::env::temp_dir().join(format!("cairn-ask-shelf-{}", std::process::id()));
        let mut r = request(&["202001021000-stocks-and-flows", "202001051300-feedback-loops", "202001031100-learning-organisation"]);
        r.mode = Mode::Shelf;
        let points = ask(&vault(), &r, &dir, Some("haiku")).unwrap();
        println!("{points:#?}");
        assert!(!points.is_empty());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
