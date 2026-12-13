```markdown
# Implementation Plan: Markdown-Backed Writing & Research Assistant

## 1. System Vision & Core Principles
A macOS-native, local-first writing and research application built with **Rust + Tauri v2** and a **TypeScript (React/Svelte + CodeMirror 6)** frontend.

- **Plain-Text Source of Truth:** All notes, references, and chapters live as standard `.md` files on disk so they can be edited in any external editor (Neovim, VS Code, Obsidian) at any time.
- **Derived, Rebuildable Index:** An embedded SQLite database (with FTS5 and `sqlite-vec`) caches full-text search, embeddings, and graph topology. It can be wiped and rebuilt from the Markdown directory in milliseconds.
- **Version-Controlled Structure:** Both prose and graph links (`[[wiki-links]]`, typed edges, chapter manifests) are stored inside Markdown/YAML and versioned automatically via Git (`git2`), with optional remote push and cloud DB replication.
- **Graph-Grounded AI & Extensibility:** An integrated LLM router (local Ollama/LM Studio + cloud APIs) and Model Context Protocol (MCP) client/server assemble multi-hop graph context for drafting, rewriting, and synthesis.

---

## 2. File & Graph Data Schema

### A. Atomic Notes & References (`notes/*.md`, `references/*.md`)
Every Markdown file includes YAML frontmatter with an immutable ULID so renaming files never breaks links.

```yaml
---
id: 01JFA9X2K8M4P7Q1R3S5T6V8W0
title: "Local-First Software Architecture"
type: reference # note | reference | chapter
tags: [architecture, local-first, sync]
created: 2026-12-13T09:00:00Z
updated: 2026-12-13T10:15:00Z
# Optional bibliographic fields for type: reference
source_url: "[https://www.inkandswitch.com/local-first/](https://www.inkandswitch.com/local-first/)"
authors: ["Martin Kleppmann", "Adam Wiggins"]
year: 2019
# Optional explicit typed edges (in addition to inline [[wiki-links]])
links:
  - target: 01JFA9X9B2C3D4E5F6G7H8J9K0
    rel: supports
---

Body prose with inline links like [[01JFA9X9B2C3D4E5F6G7H8J9K0|CRDTs]] or citation callouts `[@kleppmann2019]`.

```

### B. Long-Form Manuscripts & Chapters (`projects/<project-slug>/manifest.yaml`)

Chapters are standard `.md` files ordered declaratively via a project manifest rather than brittle filename prefixes.

```yaml
title: "Designing Resilient Knowledge Tools"
chapters:
  - id: ch-01
    title: "Why Plain Text Endures"
    file: chapters/01-plain-text.md
    status: drafting
  - id: ch-02
    title: "Graphs Over Folders"
    file: chapters/02-graphs.md
    status: outline

```

---

## 3. Repository & Workspace Architecture

```text
folio/
├── Cargo.toml                      # Workspace root
├── crates/
│   ├── core/                       # Pure Rust library (reusable by Tauri GUI, CLI, or MCP server)
│   │   ├── Cargo.toml
│   │   └── src/
│   │       ├── lib.rs
│   │       ├── schema.rs           # Frontmatter, Node, Edge, and Manifest structs
│   │       ├── parser.rs           # gray_matter + pulldown-cmark link/citation extractor
│   │       ├── graph.rs            # petgraph DiGraph + N-hop context traversal
│   │       ├── store.rs            # SQLite (rusqlite + FTS5 + sqlite-vec) + sync hooks
│   │       ├── watcher.rs          # notify + notify-debouncer-mini file watcher
│   │       ├── vcs.rs              # git2 stage, commit, diff, branch, push/pull
│   │       └── integrations/
│   │           ├── mod.rs
│   │           ├── llm.rs          # Unified streaming trait (Ollama, OpenAI, Anthropic)
│   │           ├── mcp_client.rs   # rmcp client for external DBs, Zotero, web tools
│   │           └── cloud_sync.rs   # Optional Turso (libsql) / Postgres metadata mirror
│   └── tauri-app/                  # macOS desktop wrapper
│       ├── Cargo.toml
│       ├── tauri.conf.json         # Overlay titlebar, vibrancy, bundle config
│       ├── capabilities/default.json
│       └── src/
│           ├── main.rs
│           └── commands.rs         # #[tauri::command] IPC bridge + event emitters
└── ui/                             # TypeScript frontend (React + Vite + Tailwind)
    ├── package.json
    └── src/
        ├── lib/ipc.ts              # Typed Tauri invoke/listen wrappers
        ├── components/
        │   ├── Sidebar.tsx         # Chapters, vault tree, tags, Git status
        │   ├── Editor.tsx          # CodeMirror 6 (wiki-link autocomplete, citations, live preview)
        │   ├── SearchModal.tsx     # Cmd+K hybrid FTS5 + semantic vector search
        │   ├── GraphPanel.tsx      # Interactive local/global node-link view
        │   └── AgentDrawer.tsx     # Context inspector, model selector, diff review
        └── App.tsx

```

---

## 4. Phased Implementation Roadmap

### Phase 1: Core Engine & Local Storage (Days 1–3)

**Goal:** Parse a folder of Markdown files into an in-memory graph and SQLite FTS5 index, reacting live to external editor saves.

1. Initialize Cargo workspace (`crates/core`, `crates/tauri-app`) and Vite/TypeScript frontend (`ui/`).
2. Implement `schema.rs` and `parser.rs` using `gray_matter` and `pulldown-cmark` to extract YAML frontmatter, `[[id|alias]]` links, and `[@cite]` references.
3. Build `store.rs` with `rusqlite` (bundled SQLite):
* Tables: `nodes`, `edges`, `chapters`, `nodes_fts` (FTS5 virtual table).
* Implement idempotent `upsert_file(path)` and `delete_file(path)` transactions.


4. Build `graph.rs` using `petgraph::graphmap::DiGraphMap` to compute backlinks, forward links, orphans, and N-hop subgraphs.
5. Implement `watcher.rs` with `notify-debouncer-mini` (300ms debounce) to watch the vault directory, update SQLite + `petgraph`, and broadcast change events.
6. **Milestone Check:** Write integration tests verifying that creating/editing/renaming `.md` files on disk updates SQLite FTS5 and `petgraph` edges accurately.

### Phase 2: Tauri v2 Shell & Native macOS Editor (Days 4–7)

**Goal:** A polished macOS window with simultaneous editing support (in-app CodeMirror 6 + external editor) and instant search.

1. Configure `tauri.conf.json` for macOS native polish (`"titleBarStyle": "Overlay"`, `"hiddenTitle": true`) and apply `window-vibrancy` to the sidebar.
2. Expose core commands in `commands.rs`: `get_tree`, `read_node`, `save_node`, `search_notes`, `get_local_graph`, and emit `vault:file-changed` events to the UI.
3. Build the 3-pane layout in `ui/`:
* **Left:** Project/chapter tree and quick filters.
* **Center:** **CodeMirror 6** editor with Markdown syntax highlighting, custom `[[` wiki-link autocomplete dropdown, and conflict-safe external reload detection (comparing content hash/mtime before overwriting buffer).
* **Right:** Contextual inspector showing backlinks, outgoing references, and metadata.


4. Build `Cmd+K` `SearchModal.tsx` querying SQLite FTS5 with instant snippet previews and "Insert Link / Transclude" actions.
5. **Milestone Check:** Open a note in both the app and Neovim; save in Neovim and watch the app update seamlessly without cursor jumps or data loss.

### Phase 3: Persistent Git Versioning & Cloud Backup (Days 8–10)

**Goal:** Automatic, human-readable version history of both writing and graph structure, backed up to a remote repository or cloud DB.

1. Implement `vcs.rs` using `git2`:
* Auto-initialize a Git repo in the vault if none exists.
* Background debounced auto-commits (e.g., every 5 minutes of inactivity or manual `Cmd+S` snapshot) with descriptive messages (`chore(vault): update 3 notes`).
* Expose `get_history(file_path)`, `get_diff(commit_a, commit_b)`, and `sync_remote()` (pull/rebase + push using macOS Keychain credentials via `keyring`).


2. Add a History/Diff drawer in the UI so you can inspect past versions of any note or chapter and restore sections.
3. *(Optional Cloud DB Mirror)* Add `cloud_sync.rs` using `libsql` (Turso) or `sqlx` (Postgres) to replicate the derived node/edge index and embeddings across machines while keeping Git as the canonical prose sync.
4. **Milestone Check:** Edit links and chapters, inspect the Git commit diff showing exact structural edge changes, and verify push to a private GitHub/GitLab remote.

### Phase 4: Semantic Search & Interactive Graph View (Days 11–13)

**Goal:** Discover non-obvious connections across research notes and visualize chapter/note topology.

1. Integrate `sqlite-vec` into `store.rs` and add an embedding worker (supporting local Ollama `nomic-embed-text` or OpenAI `text-embedding-3-small`).
2. Upgrade `SearchModal.tsx` to hybrid search (combining FTS5 BM25 rank + cosine similarity via Reciprocal Rank Fusion).
3. Build `GraphPanel.tsx` using React Flow or D3 force-directed graph:
* Toggle between **Local Neighborhood** (1–2 hops from active note) and **Full Vault / Project Graph**.
* Filter by node `type` (`note`, `reference`, `chapter`) and click nodes to open or link them.


4. **Milestone Check:** Query a concept without using exact keywords and pull semantically related research notes into an active chapter.

### Phase 5: Graph-Aware AI Agent & MCP Integrations (Days 14–18)

**Goal:** Pass selected notes, linked references, and chapter outlines into local or cloud LLMs to draft, rewrite, and synthesize content safely.

1. Implement `integrations/llm.rs` with a unified `LlmProvider` trait supporting streaming SSE responses from:
* Local endpoints (`Ollama`, `LM Studio` via OpenAI-compatible API).
* Cloud APIs (`Anthropic`, `OpenAI`, `OpenRouter`) with API keys stored securely in macOS Keychain (`keyring`).


2. Build the **Graph Context Assembler** in `core`:
* Given a target chapter/note and selected seed nodes, traverse 1–2 hops in `petgraph` to pack primary text, linked atomic notes, full reference metadata, and project style guidelines within a configurable token budget.


3. Implement `integrations/mcp_client.rs` using `rmcp` so the agent can call external MCP tools (e.g., querying an external Postgres/SQLite research DB, Zotero library, or web search) during drafting.
4. Build `AgentDrawer.tsx`:
* Shows exact assembled context pills (with token counts) so you control what the LLM sees.
* Streams generated drafts or proposed rewrites as a **side-by-side diff** against the current Markdown file, letting you accept, reject, or insert into a new chapter.


5. **Milestone Check:** Select 4 research notes and a reference, run a "Synthesize into Chapter 2 draft" agent action using a local or cloud model, review the diff, and commit the result to Git.

---

## 5. Immediate Next Steps (Day 1 Checklist)

* [ ] Run `cargo new --lib crates/core` and `npm create tauri-app@latest` (selecting Rust + TypeScript + Vite).
* [ ] Add core crates to `crates/core/Cargo.toml`: `serde`, `serde_yaml`, `pulldown-cmark`, `gray_matter`, `petgraph`, `rusqlite` (with `bundled` and `fts5` features), `notify-debouncer-mini`, `git2`, `tokio`, `ulid`.
* [ ] Create a `sample-vault/` directory with 5 interlinked Markdown notes, 2 references, and 1 `manifest.yaml` to test parsing and indexing immediately.

```

<ElicitationsGroup message="Ready to start writing code? We can kick off implementation right away:">
  <Elicitation label="Generate the Cargo.toml and core Rust parser & schema files" query="Write the initial Cargo.toml and the Rust code for schema.rs and parser.rs using gray_matter and pulldown-cmark to parse frontmatter, wiki-links, and citations."/>
  <Elicitation label="Build the SQLite FTS5 store and petgraph indexer in Rust" query="Write store.rs (using rusqlite with FTS5) and graph.rs (using petgraph) so we can index Markdown files and query backlinks and N-hop neighborhoods."/>
  <Elicitation label="Set up the Tauri v2 app shell and CodeMirror 6 editor" query="Provide the exact commands and configuration files to scaffold the Tauri v2 macOS app with overlay titlebar vibrancy and a CodeMirror 6 Markdown editor."/>
</ElicitationsGroup>

```
