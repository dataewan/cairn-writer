// Following links, wherever they appear: notes open in the editor, web and email links in the
// system browser. Nothing navigates the app's own window.
import { openUrl } from "@tauri-apps/plugin-opener";
import { openVaultFile } from "./ipc";

const NOTE_LINK = /^\.?\/?(\d{12}-[^/#?]+)\.md(?:[#?].*)?$/;
const EXTERNAL = /^(https?:|mailto:)/i;
/** Another file beside the notes, e.g. a captured PDF: `./name.pdf`. */
const VAULT_FILE = /^\.?\/?([^/:#?]+\.(pdf|png|jpe?g|gif|svg|docx?|pptx?|xlsx?|txt|html?|epub))$/i;

/** The note id a link destination points at, e.g. `./202006100416-x.md`. */
export function noteIdFromUrl(url: string): string | null {
  let decoded = url.trim();
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // Not valid percent-encoding; use it as written.
  }
  const m = NOTE_LINK.exec(decoded);
  return m ? m[1] : null;
}

export type LinkKind = { kind: "note"; id: string } | { kind: "external"; url: string } | { kind: "file"; name: string } | null;

export function classify(href: string): LinkKind {
  const id = noteIdFromUrl(href);
  if (id) return { kind: "note", id };
  if (EXTERNAL.test(href.trim())) return { kind: "external", url: href.trim() };
  const file = VAULT_FILE.exec(href.trim());
  if (file) return { kind: "file", name: file[1] };
  return null;
}

/** Opens a link: a note in the editor, anything web or email in the browser. */
export function follow(href: string, openNote: (id: string) => void): boolean {
  const link = classify(href);
  if (link?.kind === "note") openNote(link.id);
  else if (link?.kind === "external") openUrl(link.url).catch(() => {});
  else if (link?.kind === "file") openVaultFile(link.name).catch(() => {});
  return link !== null;
}
