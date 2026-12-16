// CodeMirror pieces specific to the vault: [[ link search.
import { autocompletion, type CompletionContext, type CompletionResult } from "@codemirror/autocomplete";
import type { NoteSummary } from "../ipc";

/** Live view of the vault's notes; the editor reads it on every use, so it never goes stale. */
export type NotesRef = { current: Map<string, NoteSummary> };

const SHOWN = 40;

/** Typing `[[` searches notes; picking one inserts an ordinary Markdown link to it. */
export function linkCompletion(notes: NotesRef) {
  return autocompletion({ override: [linkSource(notes)], icons: false });
}

export function linkSource(notes: NotesRef) {
  return (ctx: CompletionContext): CompletionResult | null => {
    const match = ctx.matchBefore(/\[\[[^\]\n]*/);
    if (!match) return null;
    const query = match.text.slice(2).toLowerCase();
    const options = [...notes.current.values()]
      .reverse()
      .filter((n) => !query || n.title.toLowerCase().includes(query) || n.id.includes(query))
      .slice(0, SHOWN)
      .map((n) => ({
        label: n.title,
        detail: n.created ?? "",
        apply: `[${n.title}](./${n.id}.md)`,
      }));
    return { from: match.from, options, filter: false };
  };
}
