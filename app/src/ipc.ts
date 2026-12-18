// Typed wrappers for the Rust commands in src-tauri/src/main.rs.
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type VaultInfo = { root: string; notes: number };

export type NoteSummary = {
  id: string;
  title: string;
  created: string | null;
  private: boolean;
  excerpt: string;
  path: string;
};

/** Something to show: a file, optionally at a line, and the note it is if it's one. */
export type Target = { path: string; note?: string };

export type Suggestion = NoteSummary & { score: number };

export const vaultInfo = () => invoke<VaultInfo | null>("vault_info");
export const setVault = (path: string) => invoke<VaultInfo>("set_vault", { path });
export const listNotes = () => invoke<NoteSummary[]>("list_notes");
export const listDrafts = () => invoke<string[]>("list_drafts");
export const createNote = (title: string, body?: string) => invoke<NoteSummary>("create_note", { title, body });
export const createDraft = (title: string) => invoke<string>("create_draft", { title });
export const noteBody = (id: string) => invoke<string>("note_body", { id });
export const readFile = (path: string) => invoke<string>("read_file", { path });
/** Rejects with "conflict" if the file no longer holds `base`. */
export const writeFile = (path: string, text: string, base: string) => invoke<void>("write_file", { path, text, base });

/** Rejects with "indexing" while the embeddings are being built. */
export const suggest = (text: string, exclude: string[], n: number) => invoke<Suggestion[]>("suggest", { text, exclude, n });
export const onIndexChanged = (f: () => void): Promise<UnlistenFn> => listen("index-changed", f);

export type AskMode = "section" | "shelf";
export type AskRequest = { mode?: AskMode; title: string | null; outline: string[]; section: string; notes: string[] };
export type AskPoint = { kind: string; title: string; text: string; research: string; notes: string[] };
export const askSize = (request: AskRequest) => invoke<{ notes: number; words: number }>("ask_size", { request });
export const askClaude = (request: AskRequest) => invoke<AskPoint[]>("ask_claude", { request });
/** Small JSON stores kept in the app's data folder. */
export type Store = "asks" | "shelf" | "captures";
export const loadStore = (name: Store) => invoke<string>("load_store", { name });
export const saveStore = (name: Store, json: string) => invoke<void>("save_store", { name, json });
export type CaptureDraft = { title: string; body: string; existing: string | null };
export const captureDraft = (source: string) => invoke<CaptureDraft>("capture_draft", { source });
export const saveCapture = (source: string, title: string, body: string, links: string[], existing: string | null) =>
  invoke<NoteSummary>("save_capture", { source, title, body, links, existing });
export const openVaultFile = (name: string) => invoke<void>("open_vault_file", { name });
export const editCaptureInstructions = () => invoke<void>("edit_capture_instructions");
export const editAskInstructions = (mode: AskMode = "section") => invoke<void>("edit_ask_instructions", { mode });

export type SearchHit = NoteSummary & { snippet: string };
export const search = (query: string, n: number) => invoke<SearchHit[]>("search", { query, n });
export type LinkedNote = NoteSummary & { out: boolean; back: boolean; label: string; score: number };
export type NearNote = NoteSummary & { score: number; nearest: string | null };
export type Neighbourhood = { linked: LinkedNote[]; more_linked: number; similar: NearNote[]; indexing: boolean };
/** The notes around a note, or around a draft's text and the notes it links to. */
export const neighbourhood = (centre: { id: string } | { text: string; links: string[] }, maxLinked: number, maxSimilar: number) =>
  invoke<Neighbourhood>("neighbourhood", { id: null, text: null, links: [], ...centre, maxLinked, maxSimilar });

export type LandscapeNote = NoteSummary & { links: string[]; vector: number[] };
export type Landscape = { notes: LandscapeNote[]; indexing: boolean };
/** Every note with its embedding, for the Landscape. */
export const landscape = () => invoke<Landscape>("landscape");
/** The `n` words that set each group of notes apart from the others. */
export const topicWords = (groups: string[][], n: number) => invoke<string[][]>("topic_words", { groups, n });

export const onVaultChanged = (f: () => void): Promise<UnlistenFn> => listen("vault-changed", f);
