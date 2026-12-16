# cairn-writer

Tools for a Zettelkasten of short Markdown notes: find links and problems, maintain notes with Claude, and turn notes into writing in Cairn Writer.

The notes are a single flat folder of `YYYYMMDDHHMM-slug.md` files, linked with ordinary Markdown links (`[text](./202006100416-some-note.md)`). Notes are written in any editor and versioned with Git. cairn only reads them.

See [PLAN.md](PLAN.md) for the full design.

## Install

```sh
cargo install --path crates/cli
export ZETTELKASTENDIR=~/path/to/notes   # or pass --vault
```

## Usage

```sh
cairn lint                  # broken links, wikilinks, self-links, misnamed files
cairn orphans               # notes with no links in or out
cairn backlinks <note>      # notes that link to <note>
cairn show <note>           # title, date, links and backlinks for one note
cairn graph --json          # every note and link, for scripts and Claude
cairn drafts                 # list drafts (cairn-<name>.md)
cairn new <title words>     # create an empty YYYYMMDDHHMM-slug.md note, print its path
cairn similar <note>        # notes similar in meaning that aren't linked to it yet
cairn similar --text "…"    # notes similar to a topic or idea
```

`similar` uses a local [Ollama](https://ollama.com) embedding model (`nomic-embed-text` by default; `ollama pull nomic-embed-text`). The first run embeds every note, which takes about 40 s for 800 notes. After that, only new or changed notes are embedded. Vectors are cached in `~/Library/Application Support/cairn/`. Set `CAIRN_EMBED_MODEL` or `OLLAMA_HOST` to change the model or server.

`<note>` can be a filename, an id, or any fragment that matches a single note, e.g. `cairn show bigtable`.

Add `--json` to any command for machine-readable output. `cairn graph --json` looks like this; an edge's `label` is its link text, or the sentence around the link when the text just names the note:

```json
{
  "notes": [{ "id": "…", "title": "…", "created": "2020-06-10T04:16", "private": false }],
  "edges": [{ "from": "…", "to": "…", "label": "…", "text": "…", "context": "…" }],
  "dangling": [{ "from": "…", "target": "…" }]
}
```

`cairn lint` reports these, and exits with an error status if there are any errors:

| Rule | Severity | What |
|---|---|---|
| `dangling-link` | error | A link to a `.md` file that doesn't exist |
| `invalid-date` | error | A filename timestamp that isn't a real date |
| `wikilink` | warning | A `[[…]]` link, with the Markdown link to use instead |
| `self-link` | info | A note links to itself |
| `loose-file` | info | A `.md` file that isn't named `YYYYMMDDHHMM-slug.md` (drafts and `AGENTS.md` excepted) |

Notes matched by the vault's `.gitignore` are private. They're marked 🔒 and left out of `graph --json` unless you pass `--include-private`.

## Agents in the vault

`cairn-kit/` holds the files to copy into the vault root:

- `AGENTS.md`: the note conventions, editing rules and privacy rules, for any coding agent. Claude Code reads it directly (v2.1.277 or later).
- `.claude/skills/`: the Claude Code skills `/new-note`, `/connect`, `/tidy` and `/research`.
- `.claude/settings.json`: Claude Code permissions and the privacy hook.

The settings register `cairn guard` as a hook. It runs before every file and shell tool call and blocks any that would read or change a gitignored (private) note, so `cairn` must be on your `PATH`.

## Cairn Writer, the app

An app for turning notes into writing. A draft is a `cairn-<name>.md` file next to your notes, holding a piece of writing that links to the notes it draws on. `cairn drafts` lists them.

```sh
cd app
pnpm install
pnpm tauri dev      # run in development
pnpm tauri build    # build Cairn Writer.app
```

Cairn Writer is a Markdown editor with a side panel you switch between views from the activity bar on the left: **Drafts** (⌃⌥1), **Outline** (⌃⌥2, drag headings to move sections), **Explore** (⌃⌥3, full-text search, links and backlinks), **Related** (⌃⌥4), **Ask Claude** (⌃⌥5, or ⌘⇧K to ask straight away), **Shelf** (⌃⌥6) and **Capture** (⌃⌥7, turn a URL or PDF into a note). ⌘P opens any note or draft; ⌘\\ hides the panel. The editor has live preview, six heading levels, tables, `[[` note links, ⌥↑/⌥↓ to move paragraphs and ⌥⇧↑/⌥⇧↓ to move sections, and ⌘. to fold sections (*Shortcuts* in the app lists them all). New notes and drafts can be created from the sidebar. *Ask Claude* (⌘⇧K) sends the section you're writing and its related notes, never private ones, to Claude via the `claude` command and returns ideas, gaps, counter-arguments and things to research; edit `~/Library/Application Support/cairn/ask.md` to change what it asks for. Alongside, a panel suggests notes related to the section you're writing, using the local embeddings. Everything updates live as files change on disk.

The app finds your notes folder from `$ZETTELKASTENDIR` when it's started from a terminal (`pnpm tauri dev`). Opened from Finder, it uses the folder saved in `~/Library/Application Support/cairn/writer.json`, and on first launch asks you to choose one. Click the folder name at the bottom of the sidebar to change it.

## Development

```sh
cargo test                                         # unit + snapshot tests against fixtures/vault
cargo test -- --ignored                            # smoke test against $ZETTELKASTENDIR
```

Snapshots use [insta](https://insta.rs). After an intended output change, run `cargo insta review` or `INSTA_UPDATE=always cargo test`.

## Status

- [x] Milestone 1: parser and `cairn` CLI
- [x] Milestone 2: maintenance with Claude Code (`cairn new`, privacy hook, skills)
- [x] Milestone 3: embeddings, `cairn similar` and `/connect`
- [x] Milestones 4–6: the Cairn Writer app (editor, panels, suggestions, Ask Claude, Capture)
- [ ] Generating prose for a section; export
