// Captures: a URL or file being turned into a note. Kept in the app so they carry on in the
// background, and saved so a draft you haven't reviewed yet survives a restart.
import { useEffect, useRef, useState } from "react";
import * as ipc from "./ipc";

export type Capture = {
  id: string;
  at: string;
  source: string;
  status: "running" | "ready" | "saved" | "error";
  title: string;
  body: string;
  error?: string;
  /** A note that already has this URL, and whether to fill it in rather than make a new one. */
  existing: string | null;
  fillExisting: boolean;
  related: ipc.Suggestion[];
  /** Related notes to link at the end of the note. */
  chosen: string[];
  saved?: string;
};

const KEEP = 30;
const LINKS_TICKED = 3;

export function restore(json: string): Capture[] {
  try {
    const all = JSON.parse(json) as Capture[];
    return all.map((c) => (c.status === "running" ? { ...c, status: "error", error: "Interrupted when the app closed." } : c));
  } catch {
    return [];
  }
}

/** A short name for a source: the web page's address without the scheme, or the file's name. */
export function sourceName(source: string): string {
  const s = source.trim();
  return /^https?:\/\//.test(s) ? s.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "") : (s.split("/").pop() ?? s);
}

/** Just the site of a web address ("bits.logic.inc"); a file's name, as `sourceName`. */
export function siteName(source: string): string {
  const s = source.trim();
  const host = /^https?:\/\/(?:www\.)?([^/?#]+)/.exec(s)?.[1];
  return host ?? sourceName(s);
}

export function useCaptures() {
  const [captures, setCaptures] = useState<Capture[]>([]);
  const loaded = useRef(false);

  useEffect(() => {
    ipc.loadStore("captures").then((json) => {
      setCaptures(restore(json));
      loaded.current = true;
    });
  }, []);

  useEffect(() => {
    if (loaded.current) ipc.saveStore("captures", JSON.stringify(captures.slice(0, KEEP))).catch(() => {});
  }, [captures]);

  const update = (id: string, change: Partial<Capture>) => setCaptures((cs) => cs.map((c) => (c.id === id ? { ...c, ...change } : c)));

  const capture = (source: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const c: Capture = { id, at: new Date().toISOString(), source: source.trim(), status: "running", title: "", body: "", existing: null, fillExisting: false, related: [], chosen: [] };
    setCaptures((cs) => [c, ...cs].slice(0, KEEP));
    ipc.captureDraft(source).then(
      async (draft) => {
        update(id, { status: "ready", title: draft.title, body: draft.body, existing: draft.existing, fillExisting: !!draft.existing });
        // Suggest links from the draft itself; quietly skipped if the index isn't ready.
        const related = await ipc.suggest(draft.body, draft.existing ? [draft.existing] : [], 6).catch(() => []);
        update(id, { related, chosen: related.slice(0, LINKS_TICKED).map((r) => r.id) });
      },
      (e) => update(id, { status: "error", error: String(e) }),
    );
  };

  const save = async (c: Capture): Promise<ipc.NoteSummary> => {
    const note = await ipc.saveCapture(c.source, c.title, c.body, c.chosen, c.fillExisting ? c.existing : null);
    update(c.id, { status: "saved", saved: note.id });
    return note;
  };

  const remove = (id: string) => setCaptures((cs) => cs.filter((c) => c.id !== id));

  return { captures, capture, update, save, remove };
}

export type Captures = ReturnType<typeof useCaptures>;
