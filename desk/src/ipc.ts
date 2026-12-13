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

export type Item =
  | { kind: "heading"; level: number; text: string; line: number }
  | { kind: "card"; note: string | null; target: string; line: number }
  | { kind: "prose"; text: string; line: number; end_line: number };

export type Arc = { from: number; to: number; label: string };

export type Desk = { name: string; path: string; title: string | null; items: Item[]; arcs: Arc[] };

export const vaultInfo = () => invoke<VaultInfo | null>("vault_info");
export const setVault = (path: string) => invoke<VaultInfo>("set_vault", { path });
export const listNotes = () => invoke<NoteSummary[]>("list_notes");
export const listDesks = () => invoke<string[]>("list_desks");
export const openDesk = (name: string) => invoke<Desk>("open_desk", { name });
export const noteBody = (id: string) => invoke<string>("note_body", { id });
export const openInNvim = (path: string, line?: number) => invoke<void>("open_in_nvim", { path, line });

export const onVaultChanged = (f: () => void): Promise<UnlistenFn> => listen("vault-changed", f);
