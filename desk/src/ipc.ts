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
export const listDesks = () => invoke<string[]>("list_desks");
export const createNote = (title: string) => invoke<NoteSummary>("create_note", { title });
export const createDesk = (title: string) => invoke<string>("create_desk", { title });
export const noteBody = (id: string) => invoke<string>("note_body", { id });
export const readFile = (path: string) => invoke<string>("read_file", { path });
/** Rejects with "conflict" if the file no longer holds `base`. */
export const writeFile = (path: string, text: string, base: string) => invoke<void>("write_file", { path, text, base });

/** Rejects with "indexing" while the embeddings are being built. */
export const suggest = (text: string, exclude: string[], n: number) => invoke<Suggestion[]>("suggest", { text, exclude, n });
export const onIndexChanged = (f: () => void): Promise<UnlistenFn> => listen("index-changed", f);

export const onVaultChanged = (f: () => void): Promise<UnlistenFn> => listen("vault-changed", f);
