mod guard;

use std::path::PathBuf;
use std::process::ExitCode;

use anyhow::Result;
use cairn_core::{LinkTarget, Note, Severity, Vault};
use clap::{Parser, Subcommand};
use serde_json::json;

/// Facts about a Zettelkasten vault: links, backlinks, orphans and problems.
#[derive(Parser)]
#[command(name = "cairn", version)]
struct Cli {
    /// The vault folder. Defaults to $ZETTELKASTENDIR, then the current directory.
    #[arg(long, global = true, env = "ZETTELKASTENDIR", default_value = ".")]
    vault: PathBuf,
    /// Print JSON instead of text.
    #[arg(long, global = true)]
    json: bool,
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    /// Notes that link to a note.
    Backlinks { note: String },
    /// Notes with no links to or from another note, oldest first.
    Orphans,
    /// Broken links, wikilinks, links whose text says nothing, and other problems.
    Lint,
    /// Every note and link. Private (gitignored) notes are left out unless asked for.
    Graph {
        #[arg(long)]
        include_private: bool,
    },
    /// Everything known about one note.
    Show { note: String },
    /// Create an empty note named YYYYMMDDHHMM-<title as slug>.md and print its path.
    New {
        /// Words for the filename, e.g. "Boehm's curve" → 202612131405-boehms-curve.md
        title: Vec<String>,
        /// Timestamp to use instead of now, as YYYYMMDDHHMM.
        #[arg(long, value_parser = parse_stamp)]
        at: Option<jiff::civil::DateTime>,
    },
    /// Notes similar in meaning to a note (or to --text) that aren't linked to it yet.
    /// Uses a local Ollama embedding model; the first run embeds every note.
    Similar {
        /// The note to compare against.
        #[arg(required_unless_present = "text", conflicts_with = "text")]
        note: Option<String>,
        /// Compare against this text instead, e.g. a topic or a new idea.
        #[arg(long)]
        text: Option<String>,
        /// How many notes to list.
        #[arg(short, default_value_t = 10)]
        n: usize,
        /// Include notes already linked to or from the note.
        #[arg(long)]
        include_linked: bool,
        /// Include private (gitignored) notes.
        #[arg(long)]
        include_private: bool,
        /// Ollama embedding model.
        #[arg(long, env = "CAIRN_EMBED_MODEL", default_value = cairn_core::embed::DEFAULT_MODEL)]
        model: String,
        /// Ollama address.
        #[arg(long, env = "OLLAMA_HOST", default_value = cairn_core::embed::DEFAULT_OLLAMA)]
        ollama: String,
    },
    /// List desks, or show one desk's outline: headings, cards, prose and links between cards.
    Desk { name: Option<String> },
    /// Claude Code PreToolUse hook: reads the hook's JSON on stdin and blocks any tool
    /// call that would read or change a private (gitignored) file in the vault.
    Guard,
}

fn parse_stamp(s: &str) -> Result<jiff::civil::DateTime, String> {
    jiff::civil::DateTime::strptime("%Y%m%d%H%M", s).map_err(|e| format!("expected YYYYMMDDHHMM: {e}"))
}

fn main() -> ExitCode {
    match run(Cli::parse()) {
        Ok(code) => code,
        Err(e) => {
            eprintln!("cairn: {e:#}");
            ExitCode::FAILURE
        }
    }
}

fn run(cli: Cli) -> Result<ExitCode> {
    match cli.command {
        Command::Guard => return Ok(guard::run(&cli.vault)),
        Command::New { title, at } => {
            let at = at.unwrap_or_else(|| jiff::ZonedDateTime::now().datetime());
            let path = Vault::create_note(&cli.vault, &title.join(" "), at)?;
            if cli.json {
                print!("{}", pretty(json!({ "path": path })));
            } else {
                println!("{}", path.display());
            }
            return Ok(ExitCode::SUCCESS);
        }
        _ => {}
    }
    let vault = Vault::load(&cli.vault)?;
    let out = match cli.command {
        Command::Backlinks { note } => backlinks(&vault, &note, cli.json)?,
        Command::Orphans => orphans(&vault, cli.json),
        Command::Lint => {
            let findings = vault.lint();
            let failed = findings.iter().any(|f| f.severity == Severity::Error);
            print!("{}", lint(&vault, &findings, cli.json));
            return Ok(if failed { ExitCode::FAILURE } else { ExitCode::SUCCESS });
        }
        Command::Graph { include_private } => graph(&vault, include_private, cli.json),
        Command::Show { note } => show(&vault, &note, cli.json)?,
        Command::Similar { note, text, n, include_linked, include_private, model, ollama } => {
            similar(&vault, note.as_deref(), text.as_deref(), n, include_linked, include_private, &model, &ollama, cli.json)?
        }
        Command::Desk { name } => desk(&vault, name.as_deref(), cli.json)?,
        Command::Guard | Command::New { .. } => unreachable!(),
    };
    print!("{out}");
    Ok(ExitCode::SUCCESS)
}

fn lock(n: &Note) -> &'static str {
    if n.private { " 🔒" } else { "" }
}

fn pretty(value: serde_json::Value) -> String {
    format!("{}\n", serde_json::to_string_pretty(&value).unwrap())
}

fn note_json(n: &Note) -> serde_json::Value {
    json!({
        "id": n.id,
        "title": n.title,
        "created": n.created.map(|d| d.strftime("%Y-%m-%dT%H:%M").to_string()),
        "private": n.private,
        "path": n.path,
    })
}

fn backlinks(vault: &Vault, query: &str, as_json: bool) -> Result<String> {
    let note = vault.resolve(query)?;
    let links = vault.backlinks(&note.id);
    if as_json {
        let items: Vec<_> = links
            .iter()
            .map(|(from, l)| json!({ "from": from.id, "label": l.label(), "text": l.text, "context": l.context, "line": l.line }))
            .collect();
        return Ok(pretty(json!({ "note": note.id, "backlinks": items })));
    }
    let mut out = format!("{} links to {}{}\n", links.len(), note.id, lock(note));
    for (from, l) in links {
        out += &format!("  {}{}:{}  {}\n", from.id, lock(from), l.line, l.label());
    }
    Ok(out)
}

fn orphans(vault: &Vault, as_json: bool) -> String {
    let orphans = vault.orphans();
    if as_json {
        return pretty(json!(orphans.iter().map(|n| note_json(n)).collect::<Vec<_>>()));
    }
    let mut out = format!("{} of {} notes have no links\n", orphans.len(), vault.notes().count());
    for n in orphans {
        out += &format!("  {}{}\n", n.id, lock(n));
    }
    out
}

fn lint(vault: &Vault, findings: &[cairn_core::Finding], as_json: bool) -> String {
    if as_json {
        return pretty(json!(findings));
    }
    let mut out = String::new();
    let mut current = None;
    for f in findings {
        if current != Some(f.rule) {
            let count = findings.iter().filter(|g| g.rule == f.rule).count();
            out += &format!("{}{} ({:?}, {count})\n", if current.is_some() { "\n" } else { "" }, f.rule.name(), f.severity);
            current = Some(f.rule);
        }
        let name = f.path.strip_prefix(&vault.root).unwrap_or(&f.path).display();
        let line = f.line.map_or(String::new(), |l| format!(":{l}"));
        out += &format!("  {name}{line}  {}\n", f.message);
    }
    if findings.is_empty() {
        out += "no problems found\n";
    }
    out
}

fn graph(vault: &Vault, include_private: bool, as_json: bool) -> String {
    let graph = vault.graph(include_private);
    if as_json {
        return pretty(json!(graph));
    }
    format!(
        "{} notes, {} links, {} dangling{}\nuse --json for the full graph\n",
        graph.notes.len(),
        graph.edges.len(),
        graph.dangling.len(),
        if include_private { " (including private notes)" } else { "" }
    )
}

fn show(vault: &Vault, query: &str, as_json: bool) -> Result<String> {
    let note = vault.resolve(query)?;
    let backlinks = vault.backlinks(&note.id);
    let target = |t: &LinkTarget| match t {
        LinkTarget::Note(id) => id.to_string(),
        LinkTarget::Dangling(name) => format!("{name} (missing)"),
        LinkTarget::File(name) => format!("{name} (file)"),
    };
    if as_json {
        let mut value = note_json(note);
        value["links"] = json!(note.links.iter().map(|l| json!({ "target": target(&l.target), "label": l.label(), "text": l.text, "context": l.context, "line": l.line })).collect::<Vec<_>>());
        value["backlinks"] = json!(backlinks.iter().map(|(from, l)| json!({ "from": from.id, "label": l.label(), "line": l.line })).collect::<Vec<_>>());
        return Ok(pretty(value));
    }
    let created = note.created.map_or("invalid date".to_string(), |d| d.strftime("%Y-%m-%d %H:%M").to_string());
    let mut out = format!("{}{}\n  title    {}\n  created  {created}\n", note.id, lock(note), note.title);
    out += &format!("\nlinks ({})\n", note.links.len());
    for l in &note.links {
        out += &format!("  :{}  {}  — {}\n", l.line, target(&l.target), l.label());
    }
    out += &format!("\nbacklinks ({})\n", backlinks.len());
    for (from, l) in backlinks {
        out += &format!("  {}{}:{}  {}\n", from.id, lock(from), l.line, l.label());
    }
    Ok(out)
}

#[allow(clippy::too_many_arguments)]
fn similar(
    vault: &Vault,
    note: Option<&str>,
    text: Option<&str>,
    n: usize,
    include_linked: bool,
    include_private: bool,
    model: &str,
    ollama: &str,
    as_json: bool,
) -> Result<String> {
    use std::io::{IsTerminal, Write};

    use cairn_core::embed::{Cache, Embeddings, Ollama};

    let embedder = Ollama::new(ollama, model);
    let mut cache = Cache::open(std::env::var_os("CAIRN_CACHE_DIR").as_deref().map(std::path::Path::new), model)?;
    let tty = std::io::stderr().is_terminal();
    let embeddings = Embeddings::build(vault, &embedder, &mut cache, |done, total| {
        if tty {
            eprint!("\rembedding {done}/{total} notes with {model}…");
            if done == total {
                eprintln!();
            }
            let _ = std::io::stderr().flush();
        } else if done == 0 {
            eprintln!("embedding {total} notes with {model}…");
        }
    })?;
    let hidden = |n: &Note| n.private && !include_private;

    let (about, results) = match (note, text) {
        (Some(q), _) => {
            let target = vault.resolve(q)?;
            if hidden(target) {
                anyhow::bail!("{} is private; pass --include-private to use it", target.id);
            }
            let mut linked: std::collections::HashSet<&cairn_core::NoteId> =
                vault.backlinks(&target.id).into_iter().map(|(from, _)| &from.id).collect();
            linked.extend(target.links.iter().filter_map(|l| match &l.target {
                LinkTarget::Note(id) => Some(id),
                _ => None,
            }));
            let results = embeddings.similar_to(vault, &target.id, n, |c| hidden(c) || (!include_linked && linked.contains(&c.id)));
            (target.id.to_string(), results)
        }
        (None, Some(t)) => (format!("\"{t}\""), embeddings.similar_to_text(vault, &embedder, t, n, hidden)?),
        (None, None) => unreachable!("clap requires one"),
    };

    if as_json {
        let items: Vec<_> = results.iter().map(|s| json!({ "id": s.note.id, "title": s.note.title, "score": (s.score * 1000.0).round() / 1000.0 })).collect();
        return Ok(pretty(json!(items)));
    }
    let mut out = format!("most similar to {about}{}\n", if note.is_some() && !include_linked { " (not already linked)" } else { "" });
    for s in results {
        out += &format!("  {:.2}  {}{}\n", s.score, s.note.id, lock(s.note));
    }
    Ok(out)
}

fn desk(vault: &Vault, name: Option<&str>, as_json: bool) -> Result<String> {
    use cairn_core::desk::{Desk, Item};

    let Some(name) = name else {
        let names = Desk::list(vault);
        if as_json {
            return Ok(pretty(json!(names)));
        }
        return Ok(if names.is_empty() { "no desks yet; create desks/<name>.md in the vault\n".into() } else { names.join("\n") + "\n" });
    };
    let desk = Desk::load(vault, name)?;
    if as_json {
        return Ok(pretty(json!(desk)));
    }
    let mut out = String::new();
    let mut depth = 0;
    for item in &desk.items {
        match item {
            Item::Heading { level, text, line } => {
                depth = *level as usize;
                out += &format!("{line:>4}  {} {text}\n", "#".repeat(depth));
            }
            Item::Card { note, target, line } => {
                let pad = " ".repeat(depth + 1);
                match note.as_ref().and_then(|id| vault.note(id)) {
                    Some(n) => out += &format!("{line:>4}  {pad}[{}]{}\n", n.title, lock(n)),
                    None => out += &format!("{line:>4}  {pad}[missing: {target}]\n"),
                }
            }
            Item::Prose { text, line, .. } => {
                let first: String = text.lines().next().unwrap_or_default().chars().take(60).collect();
                out += &format!("{line:>4}  {}¶ {first}\n", " ".repeat(depth + 1));
            }
        }
    }
    if !desk.arcs.is_empty() {
        out += &format!("\nlinks between cards ({})\n", desk.arcs.len());
        for arc in &desk.arcs {
            out += &format!("  {} → {}  {}\n", desk.items[arc.from].line(), desk.items[arc.to].line(), arc.label);
        }
    }
    Ok(out)
}
