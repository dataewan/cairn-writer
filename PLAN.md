# Plan: cairn-writer

An editing desk for a maintained Zettelkasten, plus AI-assisted maintenance.

## 1. Principles

- **The vault stays exactly as it is.** It is one flat folder of Markdown notes in Git (`~/Desktop/zettelkasten`), edited in Neovim. Nothing in this project requires changing how notes are written.
- **Build only what doesn't exist.** Neovim is the editor, Git is the version control and the review step, and Claude Code does maintenance. The one app is the **desk**: an outline where notes are arranged under headings and turned into writing.
- **The desk never edits notes behind your back.** It reads notes and writes only desk files (`desks/*.md`). Every change to a note is either made by you in Neovim or proposed as a Git diff that you accept.
- **`.gitignore` marks a note as private.** Ignored notes stay on the machine. They appear locally in the CLI and on the desk, with a lock, but are never sent to a model (see §4).
- **No database.** Notes are re-parsed in memory on startup and on change. The only cached derived data is embeddings, stored in a file keyed by content hash.

## 2. The vault as it is today

Surveyed on 2026-12-13:

| | |
|---|---|
| Notes | 774 `.md` files, about 193k words (around 250 words each) |
| Filenames | `YYYYMMDDHHMM-slug.md`, e.g. `202006100416-realtime-personalisation-bigtable.md` |
| Other files | Images (png/jpg/svg), a `.pptx`, a `.log`, `TODO.md` |
| Links | About 335 internal Markdown links, found in only 127 notes. Most notes have no links. |
| Link text | Usually descriptive. Sometimes sparse (`[here](./…)`) or just the slug. |
| Git | Already a repo. `.gitignore` already excludes one note (`202612011041-luke.md`) and `.constellate/`. |

Consequences:
- **Finding connections is the most valuable maintenance job**, because 429 of the 773 notes have no links in or out (measured by `cairn orphans`).
- The full vault (about 250k tokens) is too big to hand to a model in one go. Finding connections across it needs embeddings to shortlist candidates; a model then judges the shortlist.
- The link parser has to tolerate real-world quirks (see §3).

## 3. Note model (parsed, never required)

```
Note {
  id:       "202006100416-realtime-personalisation-bigtable"  // filename stem
  created:  2020-06-10T04:16                                   // from the filename
  title:    first `# heading`, else slug → words
  private:  matched by .gitignore
  body:     raw markdown
  links:    [Link]
}
Link {
  target:   note id (or dangling)
  text:     link text
  context:  the sentence containing the link
}
```

Link extraction rules (`pulldown-cmark`, which skips code blocks):
- An internal link is a relative link to a `.md` file. `./x.md` and `x.md` are equivalent because the folder is flat.
- Trim whitespace inside the parentheses: about 85 existing links have stray spaces, like `( 2020…md )`.
- Decode `%20`. Drop `#anchor`.
- Ignore `http(s):`, `mailto:` and links to images. Images can be shown on cards later.
- Record a link to a missing file as **dangling**.
- **Edge label:** use the link text, unless it's generic ("here", "this", "link", empty, or the target's id, filename or slug). In that case use `context`.
- A link from a shared note to a private note becomes an edge, but the private note's text is never used in labels or prompts.
- Files that don't match `YYYYMMDDHHMM-*.md` (e.g. `TODO.md`) are listed but are not part of the graph.

## 4. Components

### A. `cairn` CLI (Rust, in a `core` crate shared with the desk)
Gives facts about the vault to you and to Claude:

```
cairn new "title"           # creates YYYYMMDDHHMM-slug.md, prints the path
cairn backlinks <note>
cairn orphans               # notes with no links in or out
cairn lint                  # dangling links, wikilinks, self-links, misnamed files
cairn similar <note> [-n 10]   # embedding neighbours that aren't already linked
cairn graph --json          # notes and edges, for scripts and Claude
cairn mv <old> <new>        # rename and rewrite incoming links (rarely needed)
cairn guard                 # Claude Code hook: blocks reads of gitignored files (see Privacy)
```

Privacy (the rules are enforced in `core`, so the CLI and the desk behave the same):
- `.gitignore` is read with the `ignore` crate, the same matcher ripgrep uses.
- Anything that feeds a model leaves private notes out: `graph --json`, `similar` output, and desk generation prompts. A `--include-private` flag exists for local-only uses.
- Private notes are still embedded, because the embedding model runs locally.
- **Claude Code is guarded live, with nothing to keep in sync.** The vault's `.claude/settings.json` registers `cairn guard` once as a `PreToolUse` hook on file tools and `Bash`. On every call, the hook checks the target path against the current `.gitignore` and blocks the call if the path matches. Editing `.gitignore` takes effect immediately. There are no generated rules that can go stale.
- For `Bash`, the hook blocks commands that name a private file (`cat private.md`). It can't see which files broad commands like `grep -r` will open, so `AGENTS.md` tells agents to search with `rg`, which skips gitignored files.

Embeddings:
- Computed per note.
- Cached in `~/Library/Application Support/cairn/embeddings.bin`, keyed by content hash and model id.
- Use a local model (Ollama `nomic-embed-text`) so note contents don't leave the machine for indexing.

### B. Maintenance through Claude Code
An `AGENTS.md` in the vault (installed from `cairn-kit/`) describes the conventions for any coding agent: flat folder, filename format, links written as `[descriptive text](./id.md)`, notes kept short. Skills:

- **`/new-note`** — creates a note with `cairn new` and suggests links to and from existing notes.
- **`/connect [note|topic]`** — uses `cairn similar` to shortlist candidates, reads them, and proposes links with descriptive text.
- **`/research [topic]`** — looks at clusters, orphans and dangling links to suggest gaps, open questions and things to read.
- **`/tidy`** — runs `cairn lint` and proposes fixes.

All edits arrive as uncommitted changes. You review them with `git diff` or in Neovim, then commit or discard.

### C. The desk (Tauri v2 + Rust + TypeScript)

The desk is a **single top-to-bottom column**: an outline of headings with note cards placed among them. There's no 2D canvas. A card's position is simply its place in the outline, so the desk file stores everything and nothing else needs saving.

```
┌──────────────┬──────────────────────────────────┬────────────────┐
│ Vault        │ Desk (one column)              ╭╮│ Draft          │
│ search /     │ # Attention essay              ││ │ preview of the │
│ filter /     │ ## The problem                 ││ │ desk file;     │
│ suggested    │   [card] attention residue ────╯│ │ click → nvim   │
│              │   [card] context switching ──╮  │ │                │
│              │   ¶ prose…                   │  │ │                │
│              │ ### A subtopic               │  │ │                │
│              │   [card] nelson funnel ──────╯  │ │                │
│              │ ## Why it matters               │ │                │
└──────────────┴─────────────────────────────────┴─┴────────────────┘
                          link arcs in the margin ↑
```

Each desk is one Markdown file, `desks/<name>.md`, in a `desks/` subfolder of the vault. Each card is a comment line at its position in the heading hierarchy:

```markdown
# Attention essay

## The problem
<!-- note: ../202011020900-attention-residue.md -->
<!-- note: ../202010150800-context-switching.md -->

Draft prose for this section...

### A subtopic
<!-- note: ../202104110932-nelson-funnel.md -->

...
```

**Structure**
- **Everything is read from the file.** Headings at any level (`#`–`####`) form the hierarchy. Each `<!-- note: … -->` line is a card, and its position among the headings and paragraphs is its position on the desk.
- **Desk actions are text edits to that file.**
  - Dragging a card moves its line.
  - Dragging a heading moves its whole subtree: subheadings, cards and prose.
  - Indenting or outdenting a heading changes its level.
  - You can also add or rename a heading, drop a note from the sidebar to insert a card line, or insert generated prose.
- **Drag and drop uses a sortable list, not a graph library** (e.g. dnd-kit). Moves are limited to valid positions within the hierarchy.

**Display**
- **Cards** show a note's title, date and the start of its text, and can be collapsed to one line. Clicking a card opens the note in your running Neovim (`nvim --server $SOCK --remote <path>`).
- **Links between cards are drawn as arcs in the margin.** They use the existing links, labelled as described in §3, and give a sense of how far apart related material sits in the outline.
- **The sidebar shows the vault**, with a *Suggested* group: notes that cards on the desk link to (or are linked from) but that aren't on the desk yet, plus `cairn similar` neighbours. Drag one in to place it.
- **The draft pane is a rendered preview.** Neovim is the only prose editor; clicking a paragraph opens the desk file in Neovim at that line.

**Writing and safety**
- **Generation** writes prose for a section from the cards in it, including those in its subsections, and inserts it after them. Private notes are greyed out and skipped.
- **Accepting a suggested link** between two cards asks Claude to write the link into the note, which appears as a Git diff.
- **The desk file has two writers, so writes are careful.** Before every write, the desk re-reads the file and applies its change as a small edit to the current text, never as a rewrite of the whole file. If the target section changed since the desk last read it, the desk reloads instead of writing. Neovim with `autoread` picks up the desk's edits.
- **Live updates:** a file watcher re-parses changed notes and the open desk file.

## 5. Not in scope

- An in-app note editor (Neovim does this).
- A SQLite/FTS index (in-memory parsing plus ripgrep is enough at this size).
- ULIDs or required frontmatter.
- An LLM router or MCP client.

## 6. Milestones

1. **`core` + `cairn` CLI.** Parser with the link rules above, tested against the real vault, plus `backlinks`, `orphans`, `lint` and `graph --json`. *Done when* `cairn lint` on the real vault produces a list you agree with.
2. **Maintenance.** Vault `AGENTS.md`, the `cairn guard` hook, `cairn new` and the `/new-note`, `/tidy` and `/research` skills.
3. **Embeddings.** `cairn similar` and the `/connect` skill. *Done when* a `/connect` pass over 20 orphan notes yields links you'd actually keep.
4. **Desk, read-only.** Tauri shell: vault sidebar, desk file rendered as an outline with cards, link arcs, open-in-Neovim, live reload.
5. **Desk, writing.** Drag and drop of cards and headings, written back as small edits; draft preview with click-to-Neovim; generation per section.
6. **Desk, suggestions.** Suggested group in the sidebar, and accepting suggested links.

Milestones 1–3 are useful on their own, before any UI exists.

## 7. Output formats (later)

Drafts will eventually be compiled into polished layouts, probably long-form documents and possibly presentations. The target layout isn't decided yet, so for now:
- Desk files stay plain CommonMark: headings, paragraphs, images, links. They contain no syntax tied to a particular format.
- The `note:` lines are HTML comments, so Pandoc and similar tools leave them out of the output.
- A presentation is just another desk file built the same way (e.g. `desks/attention-talk.md`), where sections become slides.
- Likely tools when the time comes: Pandoc or Typst for long-form documents, and Marp or Slidev for presentations. All of them take Markdown, so nothing built now needs redoing.

## 8. Decisions

- **Privacy:** respect `.gitignore` (§4A). One consequence is that private notes aren't version-controlled either. If a note should be in Git but kept away from models, add a separate `.cairnignore` later using the same syntax.
- **Desk layout:** a single column within the heading hierarchy. There's no canvas, so no graph library is needed.
- **Export:** postponed, with desk files kept compatible with any of these tools (§7).
- **Desk storage:** one Markdown file per desk, which holds all the state (§4C).
