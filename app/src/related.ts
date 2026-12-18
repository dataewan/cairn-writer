// Related notes for the section being written, from the local embeddings.
import { useEffect, useState } from "react";
import * as ipc from "./ipc";

const WAIT_MS = 900;
const SHOWN = 8;
/** Below this, a section says too little to search with, so use the whole document. */
const MIN_CHARS = 40;

/** Note ids a document already links to, so they aren't suggested again. */
export function linkedIds(doc: string): string[] {
  const ids = new Set<string>();
  for (const m of doc.matchAll(/\]\(\.?\/?(\d{12}-[^)\s/]+?)\.md/g)) ids.add(m[1]);
  return [...ids];
}

/** The text to find related notes with: the section, or the whole document if the section says too little. */
export function sectionQuery(section: string, doc: string): string {
  const strip = (s: string) => s.replace(/<!--.*?-->/g, "").trim();
  return (strip(section).length >= MIN_CHARS ? strip(section) : strip(doc)).slice(0, 4000);
}

export type Related = { kind: "idle" } | { kind: "indexing" } | { kind: "error"; message: string } | { kind: "ready"; items: ipc.Suggestion[] };

/** Keeps a list of notes related to `section` (or `doc`), updated a moment after typing stops. */
export function useRelated(section: string, doc: string, current?: string): Related {
  const [state, setState] = useState<Related>({ kind: "idle" });
  const [indexVersion, setIndexVersion] = useState(0);

  useEffect(() => {
    const unlisten = ipc.onIndexChanged(() => setIndexVersion((v) => v + 1));
    return () => {
      unlisten.then((f) => f());
    };
  }, []);

  const query = sectionQuery(section, doc);
  const exclude = [...linkedIds(doc), ...(current ? [current] : [])].join(" ");

  useEffect(() => {
    if (!query) return setState({ kind: "idle" });
    let cancelled = false;
    const timer = window.setTimeout(() => {
      ipc.suggest(query, exclude.split(" ").filter(Boolean), SHOWN).then(
        (items) => !cancelled && setState({ kind: "ready", items }),
        (e) => !cancelled && setState(String(e) === "indexing" ? { kind: "indexing" } : { kind: "error", message: String(e) }),
      );
    }, WAIT_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, exclude, indexVersion]);

  return state;
}
