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
