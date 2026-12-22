# Plan: Cairn Writer

A writing app for a maintained Zettelkasten, plus AI-assisted maintenance.

## 1. Principles

- **The vault stays exactly as it is.** It is one flat folder of Markdown notes in Git (`~/Desktop/zettelkasten`), edited by hand (in Cairn Writer or any editor). Nothing in this project requires changing how notes are written.
- **Build only what doesn't exist.** Git is the version control and the review step, and Claude Code does maintenance. The one app is **Cairn Writer**: an editor for drafts and notes, with the Zettelkasten alongside, where notes are turned into writing.
- **Nothing edits notes behind your back.** Notes change only when you edit them, when you ask the app to make one (a new note, a captured source, an Ask Claude point), or when you accept an agent's proposed Git diff.
- **`.gitignore` marks a note as private.** Ignored notes stay on the machine. They appear locally in the CLI and the app, with a lock, but are never sent to a model (see §4).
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
  title:    a `# heading` in the first five lines, else slug → words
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
- Ignore `http(s):`, `mailto:` and image syntax (`![]()`). A plain link to an image or another existing file is recorded as a file link, not a dangling one.
- `[[id]]` and `[[id|text]]` wikilinks count as links too; `cairn lint` suggests the Markdown equivalent.
- Record a link to a missing file as **dangling**.
- **Edge label:** use the link text, unless it's generic ("here", "this", "link", empty, or the target's id, filename or slug). In that case use `context`.
- A link from a shared note to a private note becomes an edge, but the private note's text is never used in labels or prompts.
- Files that don't match `YYYYMMDDHHMM-*.md` (e.g. `TODO.md`) are listed but are not part of the graph. Drafts (`cairn-*.md`) and agent files (`AGENTS.md`, `CLAUDE.md`) are skipped entirely.
- A filename whose timestamp isn't a real date (e.g. month 13) stays in the graph and is reported by `cairn lint`.

## 4. Components

### A. `cairn` CLI (Rust, in a `core` crate shared with the app)
Gives facts about the vault to you and to Claude:

```
cairn lint                  # dangling links, wikilinks, self-links, misnamed files
cairn orphans               # notes with no links in or out
cairn backlinks <note>
cairn show <note>
cairn similar <note> [-n 10]    # embedding neighbours that aren't already linked
cairn similar --text "…"        # the same for a topic or idea
cairn graph --json          # notes and edges, for scripts and Claude
cairn drafts                # list drafts
cairn new <title words>     # creates YYYYMMDDHHMM-slug.md, prints the path
cairn guard                 # Claude Code hook: blocks access to gitignored files (see Privacy)
```

Privacy (the rules are enforced in `core`, so the CLI and the app behave the same):
- `.gitignore` is read with the `ignore` crate, the same matcher ripgrep uses.
- Anything that feeds a model leaves private notes out: `graph --json`, `similar` output, and the app's prompts to Claude. A `--include-private` flag exists for local-only uses.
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
- **`/capture <url|file>`** — turns a web page or file into one note, with the source as its first line (a PDF is copied into the vault beside it).
- **`/tidy`** — runs `cairn lint` and proposes fixes.

All edits arrive as uncommitted changes. You review them with `git diff`, then commit or discard.

### C. Cairn Writer, the app (Tauri v2 + Rust + TypeScript + CodeMirror)

Cairn Writer is a writing app built around a Markdown editor, with your Zettelkasten alongside.

The editor is in the middle, except while the Map (⌃⌥4) or the Landscape (⌃⌥5) takes its place; drag the panel's edge to resize it. A narrow **activity bar** on the left switches a single side panel between views, one at a time, so each way of working gets the space without the others crowding it. ⌘\ hides the panel for focused writing, and ⌘P finds any note or draft by its title, or a note by its text.

```
┌──┬──────────────────┬──────────────────────────────────────┐
│▤ │ OUTLINE          │ ← →  Draft · Attention essay          │
│☰ │ Attention essay  │                                      │
│◎ │   The problem  ◀ │  ## The problem                      │
│? │   Why it matters │  Writing about attention, and how    │
│◫ │   What to do     │  [context switching] costs…          │
│⤓ │                  │                                      │
│  │                  │                                      │
│⌘P│                  │                                      │
└──┴──────────────────┴──────────────────────────────────────┘
```

| View | Shortcut | For |
|---|---|---|
| ▤ Drafts | ⌃⌥1 | Drafts, recently opened files, new draft or note, changing the vault folder |
| ☰ Outline | ⌃⌥2 | The document's headings as a tree: click to jump, drag onto a sibling to move the section, limit the depth shown |
| ◫ Shelf | ⌃⌥3 | Notes set aside while writing. Shelve them from any note card or Ask Claude point; kept between sessions. *Ask Claude* here asks about the shelved notes together: connections, similarities, tensions and things to research (instructions in `ask-shelf.md`) |
| ◎ Map | ⌃⌥4 | Not a panel: swaps the editor for a map of the open note's links and similar notes (§9) |
| ? Ask | ⌃⌥6, or ⌘⇧K to ask straight away | Ask Claude about the section (below) |
| ⤓ Capture | ⌃⌥7 | Paste a URL or choose a file (PDF, Markdown, text, HTML, Word). Claude reads it, with only the one tool it needs, and drafts a note; review and edit the draft, tick related notes to link, then save. The note starts with the URL, or a link to the PDF copied into the vault beside it. A note already holding the URL can be filled in instead. Instructions in `capture.md` |

**Files**
- New notes and drafts can be created from the sidebar. Notes get the usual `YYYYMMDDHHMM-slug.md` name from the current time.
- A draft is one Markdown file, `cairn-<name>.md`, in the vault folder next to the notes, so links are ordinary `./id.md` links. Notes open in the same editor.

**Editor**
- **Live preview:** Markdown syntax is hidden except on the line you're editing, so headings, emphasis and links read as formatted text.
- **Formatting:** ⌘B, ⌘I, ⌘E, ⌘1–⌘6 for the six heading levels and ⌘0 for plain text; lists continue on Enter.
- **Spelling and grammar:** macOS's own spell check (red underlines, suggestions and *Learn Spelling* on right-click, your system dictionary), and grammar and style from [Harper](https://writewithharper.com), which runs on this machine in a background worker, set to British English, with its spelling rules off so nothing is underlined twice. Hover a finding for fixes or *Ignore*; the *Grammar* button switches Harper off.
- **Tables** show formatted unless the cursor is in them; then the raw Markdown shows in monospace so columns line up.
- **New notes:** ⌘N asks for a title, shows the filename it will get (`YYYYMMDDHHMM-slug.md`, named the same way as `cairn new`), then makes the note and opens it.
- **New notes from the text:** ⌘⇧N asks for a title, makes the note and links it at the cursor. With text selected, a short selection becomes the title, and a longer one moves into the new note and is replaced by the link.
- **Shelving while reading:** ⌘⇧S (or *Shelve* in the header, or in an inline note box) shelves the open note, or in a draft the note linked at the cursor.
- **Bringing notes in:** *Link* on a note card links it at the cursor, or drag the card into the text to link it where you drop it (clicking the title opens the note). A ⌄ after each link to a note, or ⌘⇧E, shows the note's text in a box under the paragraph; *Copy in* pastes it below to rewrite.
- **Links:** ⌘K or `[[` searches notes and inserts `[title](./id.md)`. Clicking a link opens it everywhere in the app: notes in the editor, web and email links in the system browser. In the editor, arrow into a link to edit it; ⌘-click always opens it.
- **Moving:** ⌥↑/⌥↓ moves a paragraph or list item, or on a heading its whole section; ⌥⇧↑/⌥⇧↓ moves a section with its subsections, within its parent. A collapsed section stays collapsed as it moves.
- **Folding:** fold arrows beside headings; ⌘. collapses or expands the current section; ⌘⇧. collapses everything to headings, or expands all.
- **Navigation:** ⌘[ and ⌘] (or the ← → buttons, or the mouse's back and forward buttons) go back and forward through where you've been: files you've opened and big jumps (10+ lines) within a file.
- **Saving:** automatic, about half a second after typing stops. A save only happens if the file still holds what the editor last read. Otherwise the editor offers *Use the disk version* or *Keep mine*, so edits from other editors or agents are never lost.

**Related notes**
- Notes related to the section the cursor is in (the whole document if the section is very short) come from the local embeddings used by `cairn similar`, so nothing leaves the machine. They feed the Map's outer ring and Ask Claude.
- Notes the document already links to are left out.
- The index builds in the background when the app starts and updates as notes change.

**Ask Claude**
- *Ask Claude* (or ⌘⇧K) sends the current section, the document's outline and the notes related to the section to Claude, through the `claude` CLI with no tools, using the person's own login. Private notes are never sent, and the button says how much will be sent.
- What Claude is asked for is in `~/Library/Application Support/cairn/ask.md` (*Edit* opens it). By default it returns 4–6 points: ideas, gaps, counter-arguments and things to research, each citing the notes it draws on. Kinds are whatever the instructions name; the app only fixes the output format.
- Each point can be saved as a new note (linked to its sources), have its sources linked at the cursor, or be dismissed. Nothing goes into the draft unless chosen.
- Each ask shows as a collapsible lozenge (section, time, number of points) holding its points; the newest is open. Running asks carry on when you switch views (the ? icon shows a dot); older asks sit collapsed below, and *Go to section* jumps back to the heading. The last 50 are saved in `asks.json` in the app's data folder.
- `ask_model` in `writer.json` picks the model (e.g. `"sonnet"`); otherwise it's Claude Code's default.

## 5. Not in scope

- A SQLite/FTS index (in-memory parsing plus ripgrep is enough at this size).
- ULIDs or required frontmatter.
- An LLM router or MCP client.

## 6. Milestones

1. **`core` + `cairn` CLI.** Parser with the link rules above, tested against the real vault, plus `backlinks`, `orphans`, `lint` and `graph --json`. *Done when* `cairn lint` on the real vault produces a list you agree with.
2. **Maintenance.** Vault `AGENTS.md`, the `cairn guard` hook, `cairn new` and the `/new-note`, `/tidy` and `/research` skills.
3. **Embeddings.** `cairn similar` and the `/connect` skill. *Done when* a `/connect` pass over 20 orphan notes yields links you'd actually keep.
4. **App, read-only.** Tauri shell, outline with cards and link arcs, live reload. Superseded by 5.
5. **App, writing.** The editor, the side panels, drafts as `cairn-*.md`, related notes from local embeddings.
6. **App, Claude.** Ask Claude for a section and for the Shelf, and Capture.

All done except export (§7). Milestones 1–3 are useful on their own, without the app.

## 7. Output formats (later)

Drafts will eventually be compiled into polished layouts, probably long-form documents and possibly presentations. The target layout isn't decided yet, so for now:
- Draft files stay plain CommonMark: headings, paragraphs, images, links. They contain no syntax tied to a particular format.
- A presentation is just another draft file built the same way (e.g. `cairn-attention-talk.md`), where sections become slides.
- Likely tools when the time comes: Pandoc or Typst for long-form documents, and Marp or Slidev for presentations. All of them take Markdown, so nothing built now needs redoing.

## 8. Decisions

- **Privacy:** respect `.gitignore` (§4A). One consequence is that private notes aren't version-controlled either. If a note should be in Git but kept away from models, add a separate `.cairnignore` later using the same syntax.
- **Export:** postponed, with draft files kept compatible with any of these tools (§7).
- **Draft storage:** one Markdown file per draft, which holds all the state (§4C).
- **Draft location:** `cairn-<name>.md` next to the notes, not a `drafts/` folder, so links in drafts are the same `./id.md` links as in notes.
- **Editing:** the app is built around its own editor for drafts and notes. The Neovim integration was removed.
- **App layout:** an activity bar switching one side panel between Drafts, Outline, Ask, Shelf and Capture, with quick open (⌘P, titles and full text) instead of a permanent notes list, and the Map in place of the editor for exploring links and similar notes. The Map replaced the Explore and Related views.
- **No cards:** the `<!-- note: … -->` card lines were removed. A section's source notes are simply the notes it links to.
- **Names:** the app is Cairn Writer (it was Cairn Desk), and the `cairn-<name>.md` writing files are drafts (they were desks).

## 9. Experiment: the Map

Links (the old Explore view) and similarity (the old Related view) are two kinds of edge between the same notes, so the Map shows them together as a picture instead of two lists. Built on the `plan-note-map` branch.

What it is for: **a)** making new connections, **b)** finding interesting notes through links, similarity or chance, and **c)** reading and editing a note.

### A mode, not a panel

The Map takes over the editor area for a while, because a picture needs room. This breaks the rule that the middle is always the editor, on purpose, to see how it feels.

- ⌃⌥4, or ◎ in the activity bar, switches to the Map, and hides the side panel. ⌃⌥4 or Esc goes back to the editor exactly as you left it, panel and all; any view's icon goes back with that view.
- **Opening** a note from the Map leaves the Map and opens the note in the editor.

### What it shows: rings

```
              ┌──────────────────────────────┬──────────────────┐
              │        · similar             │ PREVIEW          │
              │    ·       ╌╌╌╌╌·            │ Context switching│
              │  ·   ● linked      ·         │ 2021-03-04       │
              │     ↗      ↖                 │                  │
              │ ·  ●  [ CENTRE ]  ●  ·       │ text of the      │
              │     ↘      ↙                 │ selected note…   │
              │  ·   ●         ●   ·         │                  │
              │     ·      ·   ·             │ Open Link Shelve │
              │ ← → Trail: A › B › C         │ Centre here      │
              └──────────────────────────────┴──────────────────┘
```

- **Centre:** the open note. For a draft, the draft itself, with the outer ring related to the section the cursor was in.
- **Inner ring:** notes linked to or from the centre, drawn as solid lines with arrows showing direction (both ways shows both arrows). Hovering a line shows its label: the link text, or the sentence around it.
- **Outer ring:** similar notes that aren't linked yet, drawn as faint dashed lines from the centre. Closer means more similar. Each sits near the inner-ring note it is most similar to, so position means something.
- Up to about 12 notes per ring; more than that shows "+n more".
- Private notes show with a lock, as elsewhere. The embeddings are local, so nothing leaves the machine.

### What you do with it

| Goal | On the Map |
|---|---|
| a) connect | Select a dashed note and press *Link* (or Shift-L). The line turns solid. Centred on the draft you were editing, the link goes in at the editor's cursor; centred on a note, it's added to the end of that note as a list item (`- [title](./id.md)`), so links added this way collect together. |
| b) find | Click a note to preview it; *Centre here* (or double-click) makes it the centre. A trail of centres shows at the bottom, with ← → to go back and forward. |
| c) read and edit | The preview on the right shows the selected note's text. *Open* edits it. |

*Shelve* works as on note cards, so finds can be kept for later.

Keys: ← → (or h l) go round a ring, ↑ (or k) steps out (centre → inner → the nearest similar note) and ↓ (or j) steps in. Enter centres on the selected note, or opens it if it's the centre already. Shift-S shelves it, and Shift-L links it.

### What goes

- **⌘P becomes full-text search:** title matches first, then notes whose text matches (every word must match, as in Explore), with a snippet. It uses the existing `search` command.
- **Explore and Related go,** replaced by ⌘P and the Map. Ask, Shelf and Capture become ⌃⌥4–6.

### How it's built

- A `neighbourhood` command in the app's Rust side. It takes a note id, or a draft's text plus the ids it links to, and returns the centre, its links (direction and label), and similar unlinked notes with scores. For placement, it also returns which inner-ring note each outer one is closest to. It builds on `note_links`, and on `similar_to` and `similar_to_text` in `core`. It needs tests.
- The layout is a pure TypeScript function (neighbourhood → positions), unit-tested, and drawn as SVG in React. No graph library.

### Steps (each one tried before the next; all done)

1. ⌘P searches full text.
2. The `neighbourhood` command and the layout function, with tests.
3. The Map mode: rings, preview, Open, *Centre here* and the trail.
4. *Link* from the Map.
5. Remove Explore and Related, and renumber the shortcuts.

### Open questions

- **Later, if rings feel too thin:** links between the neighbours themselves (to show clusters and bridges), "bridge" notes one step sideways, highlighting notes not opened for a long time, and a whole-vault map.

## 10. Experiment: modal editing (Helix-style)

A normal mode for restructuring writing, alongside the usual typing. Like [Helix](https://helix-editor.com), you **select first, then act**: pick a block or a section, see it highlighted, then move it, cut it, or turn it into a linked note. The main jobs are **moving sections around** and **making new links from them**. Built on the `plan-modal-editing` branch.

### On and off

- A *Modal* toggle in the editor header, remembered between sessions. Off, the editor is exactly as it is now.
- On, files open in normal mode. **i** (or **a**, **o**, **O**) switches to insert mode, which is ordinary typing; **Esc** goes back to normal mode.
- Normal mode shows NOR in the header and highlights the selected unit instead of showing a cursor; insert mode shows the usual cursor and INS.
- The ⌘ shortcuts (formatting, ⌘K, ⌘P, ⌥↑↓ and so on) work in both modes. In normal mode, keys that aren't commands do nothing, so stray keys never type into the text.

### Normal mode

Helix's idea (select, then act) adapted for prose: instead of characters, words and lines, normal mode moves through the structure of the writing. Character-level editing is left to insert mode.

**Moving between units**

Normal mode always has one unit selected, highlighted, with a bar down the side of the section it's in. A selected section highlights just its heading; the bar shows how far it runs. Units form a hierarchy: **section → paragraph (or list item, table, code block) → sentence → word**. A link counts as one word (outlined, so it stands out), as does a `code` span; hyphens and apostrophes stay inside words. Every list item is a unit, including nested ones; a parent item holds its nested items, so moving or cutting it takes them along.

| Key | Does |
|---|---|
| ← → (or h l) | step out to the unit holding this one, or in to the first unit inside it. A section's first unit is its first paragraph, or its first subsection if it has no text of its own |
| ↑ ↓ (or k j) | the previous or next unit at the same level, across paragraphs and sections. Sections step through every heading in order, as in the outline, parents included |
| gg ge | the first or last unit at this level |
| / | search the note: a prompt at the bottom selects the next match as you type, with every match marked. Enter keeps it, Esc goes back. Lowercase ignores case; a capital makes it match case. The match is selected like a unit, so d, Space l, ms and the rest work on it |
| n N | the next or previous match of the last search, going round the note |
| v | extend mode (SEL in the header): j k (or ↓ ↑) grow or shrink the selection by the next or previous unit at the same level. v or Esc stops extending and keeps the selection; Esc again goes back to one unit |
| ⇧↓ ⇧↑ | extend the selection by one unit, without extend mode |
| click | goes to insert mode where you clicked |

A selection of several units grows the way j and k move, at the same level and across parents: sentences run on into the next paragraph, paragraphs into the next section. A section grows past its own subsections (they're already in it) to the next section, at any level; up, to the nearest section at its level or above. Each selected section's heading is highlighted, and the bar runs down all of them (for smaller units, down the sections they're in). Every action below works on the whole selection: d c y take everything from its first unit to its last (headings in between too), > < indent all the list items or shift all the sections, Space n makes one note of it, Space l links all the words. J K move a selection only when it's all siblings (paragraphs in one section, sections under one parent); one that spans parents stays put.

Sentences end at . ! ? or … before a space, not inside brackets or links, so abbreviations like "e.g." split a sentence; good enough to start with.

**Acting on the selection**

| Key | Does |
|---|---|
| J K | move the selected paragraph or section down or up past its sibling, keeping it selected (as ⌥↓ ⌥↑). A section with no sibling that way moves out of its parent: J on a last subsection makes it the first subsection of the next section (after that section's own text), K on a first subsection makes it the last subsection of the section before its parent. It keeps its heading level |
| < > | in a list, outdent or indent the item (with its nested items): > nests it under the item above, < moves it out to its parent's level. Elsewhere, promote or demote the section: every heading in it goes up or down a level |
| d | cut, with the blank lines or space that separated it, so no gap is left |
| c | cut just the unit's text and type in its place |
| y | copy |
| p P | paste after or before. Paragraphs and sections paste as whole blocks after or before the paragraph or section the selection is in; sentences and links paste beside the selected unit. What's cut stays available across files, so sections can move between drafts, and it also goes on the system clipboard |
| u U | undo and redo |

**Space: links and notes** (Helix's space menu, shown as a small hint after Space)

| Keys | Does |
|---|---|
| Space n | **new note from the selected unit**, with the title editable first, as with ⌘⇧N. A section keeps its heading: its heading is the title, its text moves into the note, and a link to the note goes under the heading. A short paragraph or sentence becomes the title and is replaced by the link; a longer one moves into the note and a link takes its place |
| Space l | **link the selected unit**: pick a note, and the unit's words become the link text, `[words](./id.md)`. On a section, its heading's words; on a link, it points the link at the chosen note instead |
| Space p | peek at the selected link, or the first link in the selected unit (as ⌘⇧E) |
| Space s | shelve that linked note (as ⌘⇧S) |
| Space m | open the Map |
| gd | follow that link (Helix's "go to definition") |

### Next: from Helix

Three more ideas taken from Helix, for the same job of rearranging writing and linking it.

**Go to a heading** (Helix's symbol picker, Space s, which is shelve here)

| Keys | Does |
|---|---|
| Space h | a fuzzy list of the note's headings, indented by level as in the Outline. Enter selects that section (⌘[ comes back) |

**Counts**

A number before a key repeats it: `3j` steps down three units, `5J` moves the selection five places (across section edges, as J does), `2>` indents twice, `3⇧↓` or `3j` while extending grows the selection by three. The number shows in the hint bar while it's being typed; Esc clears it. Counts work with h j k l and the arrows, J K, > <, and extending; other keys ignore them.

**Surround** (Helix's match mode, m)

| Keys | Does |
|---|---|
| ms then a key | wrap the selection: `*` bold (`**…**`), `_` italic, `"` quotes (“…”), `` ` `` code, `(` brackets. On a paragraph or section it wraps the text, not the list marker or heading marks |
| md | remove the wrapping around or inside the selection, innermost first: on a link, **unlink** it, leaving its text; on bold, italic, quotes, code or brackets, leave just what was inside |

### How it's built

- No Vim or Helix library: a CodeMirror extension of our own (`modal.ts`). A state field holds the mode, the selected unit and any half-typed prefix (g or Space), and a high-precedence key handler runs commands in normal mode and swallows other keys.
- The selected unit is kept in that field and drawn as a highlight; the editor's real selection is only a hidden cursor at its start, so live preview doesn't reveal the Markdown of a whole section.
- The hierarchy is `units.ts`: pure functions over the text, built on `blockAt` and `sectionFrom` in `structure.ts`, and tested. Moving reuses `moveBlock` and `moveSection`.
- Space n reuses the ⌘⇧N new-note prompt; Space l reuses the ⌘K note search.

- The heading list reuses the ⌘P list (`QuickOpen`) with headings in place of notes.

### Steps (each one tried before the next)

1. The toggle, normal and insert modes, the mode indicator, moving between units (← → ↑ ↓, h j k l, gg ge), the highlight, and i a o O, Esc. *Done.*
2. Acting on the selected unit: J K, < >, d c y p P, u U. *Done.*
3. Links and notes: Space n, Space l, gd, Space p, Space s, Space m. Add the modal keys to *Shortcuts*. *Done*, along with selecting several (v, ⇧↓ ⇧↑).
4. Space h, to go to a heading. *Done.* (Space t, to move the selection under a heading, was tried and dropped: J K and d p do the job.)
5. Counts. *Done.* A counted J K or > < is one change, so u undoes it all; it goes as far as it can and stops there.
6. Surround: ms and md, starting with md to unlink. *Done.* m and ms show their keys in the hint bar, as Space does. A section wraps its heading text; several words wrap as one, a paragraph at a time; md does nothing on a bare web address.

### Open questions

- **Later, if it earns its place:** moving sentences, `.` to repeat, moving to a heading in another note, and more from Helix: `gr` for the notes linking to the same place, `*` then `n` to find the selected words again, `ga` for the last note, `]h [h` for the next heading from any level, and `R` to replace the selection with what was cut.

## 11. Experiment: the Landscape (topics in 2D)

For felicitous discovery: see the whole vault at once, as topics laid out on a plane, and notice what's near what. The Map shows one note's neighbourhood; the Landscape shows everything.

### What it is

A full-screen view, like the Map (⌃⌥5, Esc to come back). Every note is a dot, placed so that notes close in meaning sit close together, and coloured by topic. Each topic's name floats over its cluster. The note open in the editor is highlighted.

- **Hover** a dot: its title, and its links drawn as faint lines to the notes they join.
- **Click** a dot: a preview beside the landscape, as on the Map, with Open, Map, Shelve and Link.
- **Zoom and pan**: scroll and drag. Labels for small topics appear as you zoom in.
- **Topic names**: three or four words that are common in the topic's notes and rare elsewhere, with the title of its most central note in the tooltip.

### Discovery

What the landscape makes easy to see, and a key to step through each:

- **Loners**: notes that belong to no topic.
- **Bridges**: notes sitting between two topics, close to both.
- **Strangers**: pairs of notes close on the landscape with no link between them, in either direction.
- **Islands**: small topics, especially ones you haven't opened in a long time.

### How it's built

Everything is local; nothing is sent to a model.

- **The vectors**: a new command returns every note's embedding (the same cached nomic-embed-text vectors the Map uses), with its title, links and created date.
- **Tuned on the vault**, scoring each setup by how often a note's links land among its ten nearest dots (random would be 2.5%). Embedding with nomic's `clustering:` prefix instead of `search_document:`, taking away the average vector, and UMAP with 10 neighbours and no minimum spacing scored 46%, against 36% at first. The vectors alone score 64%, so 2D keeps most of it. Stripping link addresses from the text didn't help. The Landscape's vectors are kept in a cache of their own, built in the background after the search ones.
- **2D**: UMAP (`umap-js`, in the frontend) with a fixed seed, so the picture is the same each time. The layout is cached; new notes are placed onto it (UMAP can place new points without redrawing everything), and it's redrawn only on request.
- **Topics**: the BERTopic recipe. UMAP down to about 5 dimensions (for clustering, not drawing), then HDBSCAN, which finds the number of topics itself and leaves notes that fit none as loners. HDBSCAN is small enough to write and test ourselves (about 800 notes: a minimum spanning tree, then the cluster tree).
- **Names**: class-based TF-IDF in Rust: each topic's notes are treated as one document, and its words scored against the other topics, skipping common words. The central note is the one nearest the topic's average vector.
- **Drawing**: SVG, as the Map is, unless 800 dots turns out too slow, then a canvas.

### Keys

| Key | Does |
|---|---|
| ⌃⌥5 | open or close the Landscape |
| ← → ↑ ↓ or h l k j | move to the nearest note that way |
| Enter | open the note in the editor |
| m | centre the Map on it |
| ⇧S | shelve it (linking is on the Map, or a strangers line) |
| Tab ⇧Tab | the next or previous topic |
| d | step through the discoveries: loners, bridges, strangers |
| + − 0 | zoom in, out, fit |

### Steps (each one tried before the next)

1. The vectors command, and the landscape drawn with UMAP: dots, the open note highlighted, hover titles, click to preview, zoom and pan. The layout cached. *Built.* A Redraw button lays it out again from scratch; Enter, m, ⇧S and ⇧L work on the selected note already.
2. Topics: HDBSCAN (tested), colours, and names from c-TF-IDF with the central note. *Built.* Tuned on the vault: a smallest topic of 8 notes and 3 samples gives about 30 topics, a quarter of notes alone, and 71% of links inside one topic. The 8 biggest topics have colours (the dataviz palette, checked for colour-blind separation on both backgrounds); the rest share a neutral ink, and every topic is named on the landscape, so colour is never the only way to tell them apart. Names skip common words and keep one of a word's singular and plural. Hovering a name lights up its notes.
3. Discovery: loners, bridges and strangers, and the d key. *Built*, with islands too. The header chooses the kind; d and ⇧D step through it, moving the view to each one with a line saying why. Loners come least linked first, then oldest. Bridges are notes whose second-closest topic is nearly as close as their own, at most two per pair of topics. Strangers are each note's closest unlinked neighbour, closest pairs first, each note in one pair at most; a pair with the same title is flagged as maybe the same note twice, and Link them adds a link at the end of the first. Islands are the smallest topics, lit up.
4. Keys, links on hover, and placing new notes without redrawing. *Built.* The arrows go to the nearest note within 60° of that way, preferring notes straight ahead. A note's links show as faint lines while it's hovered or selected. New notes are placed at the average place of the five saved notes nearest in meaning, and join their topic if most of them share one; notes that are gone drop out, and so does a topic left empty. Past a fifth of the notes being new, it's laid out afresh; Redraw does that any time. (UMAP's own way of placing new points needs the model it was fitted with, which isn't kept between visits.)
5. A timeline under the landscape. *Built.* Notes made, in bars of a day, week, month, quarter or year, whichever is the smallest at least 4 pixels wide. Scrolling on it zooms in time. Dragging across it filters the landscape to those dates (notes outside fade and can't be picked); clicking it clears the filter. Hovering a bar lights up its notes. Under the bars, rows of months and years in view: click one to filter to it, again to show every date.

### Open questions

- Is UMAP in the frontend fast enough for 800 notes (a few seconds, once, then cached)? If not, PCA first to 50 dimensions, or move it to Rust.
- Should private notes appear? They're only shown locally, so yes, with the lock, unless that's unwelcome.
- Later: a time slider, to watch topics appear as the vault grew.

## 12. Experiment: the Reader (RSS)

A feed reader inside Cairn, so reading turns into notes: feeds in a tree of folders, articles read with the same keys as the editor, the parts worth keeping highlighted, and a note made from them. On the branch `plan-reader`.

### Where it lives
- A full-screen Reader view like the Map and Landscape, at ⌃⌥8; ⌃⌥8 again (or Done) goes back to the editor. Esc doesn't leave it.
- Three columns: the feed tree, the article list, the article. h and l move sideways between them (Tab and ⇧Tab too); j and k step through whatever is in the column with focus. Enter folds and unfolds a folder.
- Feeds, articles and their state stay in the app's own data folder, never in the vault.
- Leaving the Reader hides it rather than closing it, so you come back to where you were.
- The Rust side fetches feeds (`feed-rs` for RSS, Atom and JSON Feed), since the webview can't.

### Step 1: Feeds and folders
*Built.* Feeds are read by `feed-rs` in the core crate (`feeds.rs`), with OPML through `quick-xml`; the Reader keeps `reader.json` in the app's data folder, with up to 300 articles in all, across every feed (the newest, plus any highlighted). Keys: a to add, ⇧A for a folder, c to rename, d to remove, drag or ⇧J ⇧K ⇧H ⇧L to move (as in an outline), g G for the ends, z to fold or unfold all, ⌘R to refresh. 

- Add a feed by URL, or by a site's address: its feed link on the page, or else the usual addresses (feed, rss/, feed.xml, rss.xml, atom.xml, index.xml), beside the page and at the top of the site.
- Folders in a tree: create, rename, delete, and move feeds between them.
- Import and export OPML, keeping the folders.
- Refresh on opening the Reader, every 30 minutes while the app runs, and with ⌘R.
- The tree shows unread counts. Choosing a folder or feed filters the article list.
- / on the feeds or the list searches every feed's article titles (all the words, in any order); in an article, / searches its text.

### Step 2: Reading
*Built.* An article with under 1,500 characters of text in its feed is read from its page instead (`dom_smoothie`, a port of Firefox's Reader mode), and HTML becomes Markdown with `htmd`. Read articles are kept as Markdown in `reader-text/`, so they open at once and stay the same. The article is a read-only editor with modal normal mode; the Reader takes h, l, ⇧J, ⇧K, x, i, n and u (so n doesn't repeat a / search there); modal editing's editing keys (d, c, p, i, o and so on) do nothing there, except to finish a command already started, such as the d of gd. In the list or the article, o opens the article in the browser.

- The list shows unread articles, newest first, with an Older section beneath for read ones.
- j and k step through the list, and each article shows beside it as you go; Enter or l moves into the article, h back to the list.
- The full text is fetched and the main content extracted, Reader-mode style, when the feed has only a summary.
- The article becomes Markdown in a read-only editor with modal normal mode on: j and k step by paragraph, ⇧J and ⇧K by section, with `/` search and gd on links. h and l move between the columns there too.
- x marks it read, moving it to Older; x on an article in Older marks it unread, moving it back. x on the feeds marks everything in the chosen feed or folder read. Opening an article doesn't mark it read.
- u takes back the last change: a read mark, a highlight, or a change to the feeds and folders. Not a new note: notes in the vault are only added to.
- An article's saved text is deleted when the article is pruned, or its feed removed.

### Step 3: Highlights
*Built.* Marked parts are kept as their text (a section with its subsections), found again in the article when it opens, and shown with a bar and a tint. Articles marked, or with parts marked, are kept however old. In the article, i with nothing selected marks the whole article; the ★ button in its header does too.

- i highlights the article, or takes the highlight off; in the article, it does the same for the selected section or paragraph.
- Highlighted sections are marked in the text, and kept if the article is fetched again.
- A Highlights filter (★ Highlights) at the top of the tree, across every feed.

### Step 4: A zettel from it
*Built.* Not through Capture: n makes the note at once, as `# Title`, a link to the article, its highlights as quotes (in the order they come in the article), and TODO, and you stay in the Reader. If a note already has the article's link, it says so instead. n works from the list too.

- n makes a new note for the article: its title, a link to it, its highlights as quotes, and TODO, to write up later.
- The note opens behind the Reader, as the active note, and the article is marked read.
- Space c instead sends the article's address to Capture, where Claude drafts a note from the page to review; that marks it read too.

### Decided
- ⌃⌥8 opens the Reader.
- Old articles are pruned by number, not age: the newest 300 across every feed, read or not, plus any highlighted.
- Refreshing is ⌘R, not `r`: it isn't needed often. x marks read, i highlights, n makes a note; the one Space key, Space c, sends the article's address to Capture for Claude to draft a note from its page. Both n and Space c mark the article read, moving it to Older (u takes that back).
