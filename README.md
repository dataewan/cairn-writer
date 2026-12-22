# Cairn Writer

Tools for a Zettelkasten of short Markdown notes: the `cairn` command line for finding links and problems, Claude Code skills for maintaining notes, and the Cairn Writer app for turning notes into writing.

The notes are a single flat folder of `YYYYMMDDHHMM-slug.md` files, linked with ordinary Markdown links (`[text](./202006100416-some-note.md)`) and versioned with Git. Nothing here needs the notes to change shape: no frontmatter, no special syntax.

See [PLAN.md](PLAN.md) for the design and the decisions behind it.

## The `cairn` command

```sh
cargo install --path crates/cli
export ZETTELKASTENDIR=~/path/to/notes   # or pass --vault
```

```sh
cairn lint                  # broken links, wikilinks, self-links, misnamed files
cairn orphans               # notes with no links in or out
cairn backlinks <note>      # notes that link to <note>
cairn show <note>           # title, date, links and backlinks for one note
cairn similar <note>        # notes similar in meaning that aren't linked to it yet
cairn similar --text "…"    # notes similar to a topic or idea
cairn graph --json          # every note and link, for scripts and Claude
cairn drafts                # list drafts (cairn-<name>.md)
cairn new <title words>     # create an empty YYYYMMDDHHMM-slug.md note, print its path
cairn guard                 # Claude Code hook that keeps private notes private (see below)
```

`<note>` can be a filename, an id, or any fragment that matches a single note, e.g. `cairn show bigtable`. Add `--json` to any command for machine-readable output.

**Private notes.** Notes matched by the vault's `.gitignore` are private. They're marked 🔒 and left out of anything that could reach a model: `graph --json` and `similar` skip them unless you pass `--include-private`, and the app never sends them to Claude.

**Similar notes** use a local [Ollama](https://ollama.com) embedding model: `nomic-embed-text` by default (`ollama pull nomic-embed-text`). The first run embeds every note, about 40 s for 800 notes; after that only new or changed notes are embedded. Vectors are cached in `~/Library/Application Support/cairn/`. Set `CAIRN_EMBED_MODEL` or `OLLAMA_HOST` to change the model or server.

**Lint rules.** `cairn lint` exits with an error status if there are any errors.

| Rule | Severity | What |
|---|---|---|
| `dangling-link` | error | A link to a `.md` file that doesn't exist |
| `invalid-date` | error | A filename timestamp that isn't a real date |
| `wikilink` | warning | A `[[…]]` link, with the Markdown link to use instead |
| `self-link` | info | A note links to itself |
| `loose-file` | info | A `.md` file that isn't named `YYYYMMDDHHMM-slug.md` (drafts and `AGENTS.md` excepted) |

**Graph JSON.** An edge's `label` is its link text, or the sentence around the link when the text just names the note:

```json
{
  "notes": [{ "id": "…", "title": "…", "created": "2020-06-10T04:16", "private": false }],
  "edges": [{ "from": "…", "to": "…", "label": "…", "text": "…", "context": "…" }],
  "dangling": [{ "from": "…", "target": "…" }]
}
```

## Claude Code in the vault

`cairn-kit/` holds the files to copy into the vault root:

- `AGENTS.md`: the note conventions, editing rules and privacy rules, for any coding agent. Claude Code reads it directly (v2.1.277 or later).
- `.claude/skills/`: `/new-note`, `/connect`, `/capture`, `/tidy` and `/research`.
- `.claude/settings.json`: permissions, and `cairn guard` as a hook that runs before every file and shell tool call and blocks any that would touch a private note. `cairn` must be on your `PATH`.

Agents leave their changes uncommitted, so you review them with `git diff`.

## The app

```sh
cd app
pnpm install
pnpm tauri dev      # run in development
pnpm tauri build    # build target/release/bundle/macos/Cairn Writer.app
```

Cairn Writer is a Markdown editor for **drafts** (`cairn-<name>.md` files next to your notes) and for notes themselves, with your Zettelkasten in a side panel. The activity bar on the left opens a side panel beside the editor (the top group), or, below its divider, a view that takes the editor's place (Map, Landscape, Reader); Esc goes back:

| | View | Shortcut |
|---|---|---|
| ▤ | **Drafts**: your drafts, recent files, new draft or note | ⌃⌥1 |
| ☰ | **Outline**: the document's headings; click to jump, drag to move sections | ⌃⌥2 |
| ◫ | **Shelf**: notes set aside while writing, and what connects them | ⌃⌥3 |
| ◎ | **Map**: swaps the editor for the open note's links and similar notes, in rings; preview, link, shelve and wander from note to note | ⌃⌥4 |
| ⁘ | **Landscape**: the whole vault laid out by meaning, coloured by topic, with discoveries and a timeline | ⌃⌥5 |
| ? | **Ask Claude**: ideas, gaps, counter-arguments and research for the section | ⌃⌥6, ⌘⇧K |
| ⤓ | **Capture**: turn a URL or a PDF into a note | ⌃⌥7 |
| ≋ | **Reader**: your RSS feeds; turn an article and its highlights into a note | ⌃⌥8 |

⌘P finds any note or draft by title or text, ⌘N makes a new note, ⌘\\ hides the panel, and *Shortcuts* in the app lists the editor's keys: formatting, `[[` links, moving paragraphs and sections, folding, back and forward. Spelling is checked by macOS, and grammar and style by [Harper](https://writewithharper.com), on your machine; the *Grammar* button turns it off.

**Claude.** Ask Claude and Capture use the `claude` command (Claude Code) with your own login. They send only what the panel says they will, never private notes. What Claude is asked for lives in editable files in `~/Library/Application Support/cairn/`: `ask.md`, `ask-shelf.md` and `capture.md`. Set `"ask_model"` in `writer.json` there to choose a model.

**Finding your notes.** Started from a terminal, the app uses `$ZETTELKASTENDIR`. Opened from Finder, it uses the folder saved in `writer.json`, and asks on first launch. Click the folder name at the bottom of the Drafts panel to change it.

## Development

```sh
cargo test                              # Rust: unit and snapshot tests against fixtures/vault
cargo test -- --ignored                 # also: smoke test against $ZETTELKASTENDIR, and live calls to claude
cd app && pnpm test                     # the app's TypeScript tests
```

Snapshots use [insta](https://insta.rs). After an intended output change, run `cargo insta review` or `INSTA_UPDATE=always cargo test`.

## Status

- [x] `cairn` command line: parser, lint, graph, similar notes
- [x] Claude Code kit: conventions, privacy hook, skills
- [x] Cairn Writer: editor, panels, related notes, Ask Claude, Shelf, Capture
- [ ] Export to a finished document or slides
