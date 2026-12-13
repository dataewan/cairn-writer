# Milestone 1: `core` + `cairn` CLI

The parser and the read-only commands, tested against the real vault. See `PLAN.md` §3 (note model) and §4A (CLI).

**Done when:** `cairn lint` on `~/Desktop/zettelkasten` produces a list you agree with, and `cairn graph --json` contains no private notes.

## 1. What the real vault looks like

Surveyed on 2026-12-13. These findings set the parser rules and the test fixtures.

| Finding | Count | Handling |
|---|---|---|
| Notes matching `YYYYMMDDHHMM-slug.md` | 773 | Notes in the graph |
| Other `.md` files (`TODO.md`) | 1 | Listed as "loose" and kept out of the graph |
| Notes with frontmatter | 0 | No frontmatter parsing in this milestone |
| Notes starting with a `# ` heading | 66 | Title comes from the heading; otherwise from the slug |
| Internal links with spaces inside the parentheses, e.g. `[ x.md ]( x.md )` | ~85 | Valid CommonMark; `pulldown-cmark` trims them |
| Links whose text is the filename or slug | many | Treated as generic text (see §4) |
| Wikilinks `[[id]]` | 2 (in `202610021158-ai-maturity-in-sdlc.md`) | Counted as edges; `lint` suggests converting them |
| Internal links with `%20` or `#anchor` | 0 | Handled anyway, because it's cheap |
| Images and other files in the folder | many | Ignored, except that a link to one isn't reported as dangling |
| Subfolders `.git`, `.trash`, `.constellate`, `.ctags.d` | 4 | Not scanned; the vault is flat, so only the top level is read |
| Gitignored notes | 1 (`202612011041-luke.md`) | Marked private |

## 2. Workspace layout

```
cairn-writer/
├── Cargo.toml              # workspace, edition 2024
├── crates/
│   ├── core/               # package cairn-core (library)
│   │   └── src/
│   │       ├── lib.rs      # Vault::load(path) -> Vault
│   │       ├── note.rs     # NoteId, Note, filename parsing, title
│   │       ├── links.rs    # link extraction, resolution, context sentence, generic-text check
│   │       ├── privacy.rs  # .gitignore matching
│   │       ├── graph.rs    # backlinks, orphans, edges (plain maps, no petgraph)
│   │       └── lint.rs     # lint rules → Vec<Finding>
│   └── cli/                # package cairn (binary)
│       └── src/main.rs     # clap commands, human-readable + --json output
└── fixtures/vault/         # small synthetic vault covering every case in §1
```

Dependencies:
- **core:** `pulldown-cmark` (with `ENABLE_WIKILINKS`), `ignore` (gitignore matching), `jiff` (dates), `serde`, `thiserror`.
- **cli:** `clap` (derive), `serde_json`, `anyhow`.
- **tests:** `insta` (snapshot tests).

## 3. Core API

```rust
pub struct Vault { notes: BTreeMap<NoteId, Note>, loose: Vec<PathBuf>, root: PathBuf }

pub struct Note {
    pub id: NoteId,             // filename stem
    pub created: jiff::civil::DateTime,
    pub title: String,
    pub path: PathBuf,
    pub private: bool,
    pub links: Vec<Link>,
}

pub struct Link {
    pub target: LinkTarget,     // Note(NoteId) | Dangling(String) | File(PathBuf)
    pub text: String,
    pub context: String,        // the sentence containing the link
    pub generic_text: bool,
    pub syntax: LinkSyntax,     // Markdown | Wiki
    pub line: usize,
}

impl Vault {
    pub fn load(root: &Path) -> Result<Vault>;
    pub fn backlinks(&self, id: &NoteId) -> Vec<(&Note, &Link)>;
    pub fn orphans(&self) -> Vec<&Note>;       // no links in or out
    pub fn lint(&self) -> Vec<Finding>;
    pub fn graph(&self, include_private: bool) -> Graph;  // serialisable
    pub fn resolve(&self, query: &str) -> Result<&Note>;  // id, filename, path or unique slug fragment
}
```

`Vault::load` reads every file in the top level of the folder, in parallel if that turns out to be useful. The target is under 200 ms for the real vault.

## 4. Parsing rules

**Filename → id and date**
- The filename must match `^(\d{12})-(.+)\.md$`. The 12 digits are parsed as `YYYYMMDDHHMM`. A name that matches the pattern but isn't a real date is reported by `lint` and stays in the graph.

**Title**
- The first ATX `# ` heading in the first 5 lines.
- Otherwise, the slug with `-` replaced by spaces (`realtime personalisation bigtable`).

**Links**
- Walk `pulldown-cmark` events. Code spans and code blocks are skipped automatically.
- **Internal link:** the destination has no URL scheme. Steps:
  1. Percent-decode it.
  2. Strip `#anchor`.
  3. Strip a leading `./`.
  4. Take the filename.
  5. If it ends in `.md`, look it up as a note id. If that note doesn't exist, the link is `Dangling`.
  6. If it doesn't end in `.md` and the file exists, it's a `File` link (e.g. an image).
- **Ignored:** destinations with a scheme (`http`, `https`, `mailto`, …) and image syntax `![]()`.
- **Wikilinks:** `[[id]]` and `[[id|text]]`. They resolve the same way, with `.md` added.
- **Context:**
  1. Take the plain text of the enclosing block (paragraph, list item or heading).
  2. Split it into sentences on `.`, `!` or `?` followed by whitespace.
  3. Keep the sentence containing the link, capped at 200 characters.

**Generic link text.** This replaces the "one word" rule in `PLAN.md` §3, because one-word text like `[flow]` is often a perfectly good description. Text counts as generic when, after trimming and lowercasing, it:
- is empty,
- is one of `here`, `this`, `that`, `link`, `see`, `this note`, `more`, or
- equals the target's id, filename or slug, with `-` and spaces treated as the same.

Each case is recorded as a kind: **filler** (empty or a filler word), **filename** (the target's id or filename) or **title** (the target's slug as words, e.g. `[breadth first](…breadth-first.md)`). All three use the context sentence as the edge label. Only filler and filename are reported by `lint`. Title-style links are your normal style and read fine; on the real vault this brings the rule from 263 findings to 68.

**Privacy**
- Use `ignore::gitignore::GitignoreBuilder` on the vault's `.gitignore`. Notes that match are marked `private = true`.
- In this milestone, privacy affects `graph --json`, which leaves private notes and edges to them out unless `--include-private` is passed. It also affects text output, which shows private notes with a 🔒 marker.

## 5. Commands

Every command takes `--vault <path>` (default: `$CAIRN_VAULT`, then the current directory) and `--json`.

```
cairn backlinks <note>      # notes linking here, with the link text or context
cairn orphans               # notes with no links in or out, oldest first
cairn lint                  # findings grouped by rule
cairn graph --json [--include-private]
cairn show <note>           # id, title, date, private, outgoing links, backlinks (handy for debugging)
```

`<note>` can be an id, a filename, a path, or a slug fragment that matches exactly one note (`cairn backlinks bigtable` errors if it matches two and lists them).

Lint rules:

| Rule | Severity | Example |
|---|---|---|
| `dangling-link` | error | Link to a `.md` file that doesn't exist |
| `invalid-date` | error | `202013451200-x.md` |
| `wikilink` | warning | `[[id]]`, with the suggested Markdown link |
| `generic-link-text` | info | `[here](./x.md)` or `[x.md](./x.md)`, with the context sentence shown |
| `self-link` | info | A note links to itself |
| `loose-file` | info | A `.md` file outside the naming pattern |

`graph --json` shape:

```json
{
  "notes": [{ "id": "...", "title": "...", "created": "2020-06-10T04:16", "private": false }],
  "edges": [{ "from": "...", "to": "...", "label": "...", "text": "...", "context": "..." }],
  "dangling": [{ "from": "...", "target": "..." }]
}
```

`label` is `text`, or `context` when the text is generic.

## 6. Tests

- **Fixture vault** (`fixtures/vault/`), committed. About 15 synthetic notes covering every row of §1, plus:
  - a `.gitignore`,
  - a note with a link inside a code block,
  - an invalid date,
  - a self-link,
  - a link to an image.
- **Unit tests** in `core`: filename parsing, titles, link resolution, the generic-text check, context sentences.
- **Snapshot tests** (`insta`): the `lint`, `orphans`, `backlinks` and `graph --json` output for the fixture vault.
- **Real-vault smoke test,** `#[ignore]`d and run with `CAIRN_VAULT=~/Desktop/zettelkasten cargo test -- --ignored`. It checks that the vault loads, that there are 773 notes, that there are about 335 internal edges, that no private note appears in `graph --json`, and that loading takes under 200 ms. No real note content is committed.

## 7. Task order

1. Workspace scaffold: two crates, `clap` skeleton, CI-free `cargo test` passing.
2. `note.rs`: filename parsing and titles, with unit tests.
3. `links.rs`: extraction, resolution, wikilinks, context and generic text, with unit tests.
4. Fixture vault and `Vault::load`.
5. `privacy.rs`.
6. `graph.rs`: backlinks, orphans, graph export.
7. `lint.rs`.
8. CLI commands with text and `--json` output; snapshot tests.
9. Run against the real vault. Review the `lint` output with you and tune the rules (especially the generic-text list) until you agree with it.

## 8. Not in this milestone

- `cairn new`, the `cairn guard` hook, and Claude Code skills (milestone 2).
- Embeddings and `cairn similar` (milestone 3).
- A file watcher. The CLI re-reads the vault on every run.
- `cairn mv`.
- Writing to the vault in any form. Every command in this milestone is read-only.
