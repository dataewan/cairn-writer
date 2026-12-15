# Milestone 4: the desk, read-only

> **Changed after this milestone:** desks moved from `desks/<name>.md` to `cairn-<name>.md` next to the notes (card lines use `./`), the desk became an editor for desks and notes, and the outline column, arcs, card lines and Neovim integration were removed. See `PLAN.md` §4C.

The first version of the desk app. It opens a desk file, shows it as an outline with note cards, draws links between cards, previews the draft, and opens notes in Neovim. You arrange the outline by editing the desk file in Neovim, and the desk follows along live. Dragging and generation come in milestone 5. See `PLAN.md` §4C for the full design.

**Done when:** you can write a desk file by hand in Neovim, see it in the app as you save, and click any card or paragraph to jump to it in Neovim.

## 1. Scope

| In | Not yet |
|---|---|
| Tauri v2 app: vault sidebar, desk column, draft preview | Drag and drop, any writes to files (milestone 5) |
| Desk file parser in `cairn-core` | Generating prose (milestone 5) |
| Cards with three sizes: one line, excerpt, full note | The *Suggested* group, similarity suggestions (milestone 6) |
| Link arcs between cards, with labels | Exporting drafts |
| Click a card or paragraph to open it in Neovim | Code signing and distribution beyond your own Mac |
| Live reload when notes or the desk file change | |
| `cairn desk <name>` in the CLI, for checking the parser | |

## 2. Desk file format

A desk is `desks/<name>.md` inside the vault. It's parsed line by line rather than with a Markdown parser, because consecutive comment lines would otherwise merge into one HTML block.

```markdown
# Attention essay

## The problem
<!-- note: ../202011020900-attention-residue.md -->
<!-- note: ../202010150800-context-switching.md -->

Draft prose for this section...

### A subtopic
<!-- note: ../202104110932-nelson-funnel.md -->
```

| Line | Becomes |
|---|---|
| `#` to `######` heading, outside code fences | A **heading** at that level. The first `# ` heading is the desk's title. |
| `<!-- note: <path> -->` on its own line | A **card**. The note is found by filename, so `../x.md`, `./x.md` and `x.md` all work. A note that doesn't exist becomes a "missing" card instead of an error. |
| Any other non-blank lines | **Prose**, grouped into paragraphs at blank lines and fenced code blocks. |

Every item records its line number, so the app can open Neovim at that exact spot.

## 3. Architecture

```
crates/core/src/desk.rs   # Desk::parse(text, &Vault) -> Desk { title, items, arcs }
desk/                     # Vite + React + TypeScript (Tauri's standard layout)
  src-tauri/              # Tauri v2 app (Rust side)
    src/main.rs           # state, commands, file watcher
    src/nvim.rs           # the desk's own Neovim in a Ghostty window
    tauri.conf.json
  src/
    App.tsx               # three-pane layout
    Sidebar.tsx           # desk picker, note search
    DeskColumn.tsx        # headings, cards, prose stubs; arcs overlay
    Arcs.tsx              # SVG arcs measured from card positions
    DraftPane.tsx         # rendered preview, one block per prose item
    ipc.ts                # typed wrappers for commands and events
```

**Rust side**
- The app holds a `Vault` and the open `Desk` in a `Mutex`.
- **File watcher:** `notify-debouncer-full` watches the vault's top level and `desks/`, with a 200 ms debounce. On any change the app reloads the vault, which takes about 50 ms, and re-parses the open desk. It then sends a `vault-changed` or `desk-changed` event, so it never needs to work out exactly what changed.
- **Commands:** `vault_info`, `list_notes`, `list_desks`, `open_desk(name)`, `note_body(id)`, `open_in_nvim(path, line)`.
- **Card content:** `Note` gains an `excerpt` field holding the first ~200 characters of plain text, taken while loading. A `note_body(id)` command returns the full note when a card is expanded.
- **Card sizes:** each card cycles through one line (title and date), excerpt (the default), and the full note rendered as Markdown.

**Arcs**
- `Desk::parse` computes them: for every pair of cards on the desk with a link between them (either direction), one arc carrying the link's label (§3 of `PLAN.md`).
- The UI measures the card positions in the page and draws each arc as an SVG path in the right margin. The arc's width grows with the distance between the two cards, so links that span far apart in the outline stand out.

**UI**
- Plain CSS, no component library.
- Light and dark modes follow the macOS setting.
- The draft pane renders each prose item with `markdown-it`, so a click maps straight back to a line. Card comments don't appear in the preview.

## 4. Opening notes in Neovim

You usually have several Neovims open, so the desk doesn't take over any of them. It keeps **one Neovim of its own, in its own Ghostty window**:

1. **First click:** the desk opens a new Ghostty window through Ghostty's AppleScript support (Ghostty 1.4+). The window runs `nvim --listen <socket> +<line> <path>`, and the desk remembers the window's id. The socket is `~/Library/Application Support/cairn/nvim.sock`.
2. **Later clicks:** if that Neovim is still listening, the desk sends it the file and line, then brings its Ghostty window to the front:
   ```sh
   nvim --server <socket> --remote-send '<C-\><C-N>:e +42 <path><CR>'
   ```
3. **After you close that window,** the socket goes away, so the next click opens a fresh window.

Details:
- **Neovim's location:** apps launched from Finder have a minimal `PATH`, so the desk finds `nvim` by checking `/opt/homebrew/bin`, `/usr/local/bin` and `~/.local/bin`. The path can also be set in `desk.json`.
- **Permission:** macOS asks once for permission for the desk to control Ghostty. If you refuse, the desk falls back to `open -na Ghostty.app --args -e nvim +<line> <path>`, which opens a new window on every click.
- **Picking up the desk's own edits:** for milestone 5, when the desk starts editing the desk file, the desk's Neovim needs `autoread`. The desk passes `-c "set autoread"` when it starts Neovim, so your `init.lua` doesn't need changing.

## 5. Finding the vault

An app launched from Finder doesn't see shell variables like `$ZETTELKASTENDIR`. The desk therefore looks for the vault in this order:
1. `$ZETTELKASTENDIR`, which works when it's launched from a terminal or with `pnpm tauri dev`.
2. The path saved in `~/Library/Application Support/cairn/desk.json`.
3. A folder picker on first launch, whose answer is saved to that file.

## 6. Tests

- **`desk.rs` unit tests:** headings at each level, cards in the three path forms, a missing note, prose paragraphs, headings and comments inside code fences being ignored, line numbers, and arcs in both link directions.
- **Fixture desk** `fixtures/vault/desks/systems.md`, with snapshot tests of `cairn desk systems --json`.
- **UI:** a Vitest test for the arc geometry. Everything else is checked by running the app against the fixture vault and the real vault, with screenshots.

## 7. Task order

1. `desk.rs` parser and arcs, `Note::excerpt`, and `cairn desk <name>` (with `--json`); tests and the fixture desk.
2. Scaffold Tauri v2 and Vite + React (`desk/`); add `desk/src-tauri` to the workspace; `pnpm tauri dev` opens an empty window.
3. Commands, and the vault-path lookup with the first-run picker.
4. Sidebar: desk list, note list with search.
5. Desk column: headings, cards (collapsible), prose stubs, private and missing states.
6. Draft pane.
7. Arcs overlay.
8. Neovim integration: the Ghostty window, reusing it, and the fallback.
9. File watcher and live reload.
10. Try it on the real vault with a desk you write. Fix what's awkward.

## 8. Decisions

- **Neovim:** the desk opens and reuses its own Ghostty window, and leaves your other Neovims alone (§4).
- **Cards:** three sizes, defaulting to the excerpt (§3).
