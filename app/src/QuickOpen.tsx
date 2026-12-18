import { useEffect, useMemo, useState } from "react";
import * as ipc from "./ipc";

/**
 * No macOS suggestions while searching: autocomplete, autocorrect, capitals, spelling, or the
 * grey inline predictions (writingsuggestions, which React's types don't know yet).
 */
const NO_SUGGESTIONS = { autoComplete: "off", autoCorrect: "off", autoCapitalize: "off", spellCheck: false, writingsuggestions: "false" } as React.InputHTMLAttributes<HTMLInputElement>;

export type Openable = { path: string; title: string; note?: ipc.NoteSummary; draft?: string; snippet?: string; /** A heading's level, to indent it. */ depth?: number };

const SHOWN = 30;
const WAIT_MS = 150;
/** A note's headings are all listed; notes are cut off at SHOWN. */
const textSearchLimit = (notes: boolean) => (notes ? SHOWN : Infinity);

/** Items whose title or path holds every word of `query`. */
export function titleMatches(items: Openable[], query: string, paths = true): Openable[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return items.filter((i) => words.every((w) => i.title.toLowerCase().includes(w) || (paths && i.path.toLowerCase().includes(w)))).slice(0, textSearchLimit(paths));
}

/** Title matches first, then notes found by their text that aren't already listed. */
export function mergeMatches(byTitle: Openable[], byText: ipc.SearchHit[]): Openable[] {
  const seen = new Set(byTitle.map((i) => i.path));
  const more = byText.filter((h) => !seen.has(h.path)).map((h) => ({ path: h.path, title: h.title, note: h, snippet: h.snippet }));
  return [...byTitle, ...more].slice(0, SHOWN);
}

/** ⌘P: type to find a note or draft by its title or text, Enter to open. */
/** `textSearch` off matches titles only (for lists that aren't notes, like headings). */
export default function QuickOpen({ items, onOpen, onClose, placeholder = "Find a note or draft", textSearch = true }: { items: Openable[]; onOpen: (item: Openable) => void; onClose: () => void; placeholder?: string; textSearch?: boolean }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [hits, setHits] = useState<ipc.SearchHit[]>([]);

  useEffect(() => {
    if (!query.trim() || !textSearch) return setHits([]);
    let cancelled = false;
    const timer = window.setTimeout(() => ipc.search(query, SHOWN).then((h) => !cancelled && setHits(h), () => {}), WAIT_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, textSearch]);

  const matches = useMemo(() => {
    const byTitle = titleMatches(items, query, textSearch);
    return query.trim() ? mergeMatches(byTitle, hits) : byTitle;
  }, [items, query, hits, textSearch]);

  const choose = (item: Openable | undefined) => {
    if (!item) return;
    onOpen(item);
    onClose();
  };

  return (
    <div className="overlay" onMouseDown={onClose}>
      <div className="quick-open" onMouseDown={(e) => e.stopPropagation()}>
        <input
          autoFocus
          {...NO_SUGGESTIONS}
          placeholder={placeholder}
          title={textSearch ? "Matches titles first, then the text inside notes" : undefined}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            else if (e.key === "ArrowDown") setIndex((i) => Math.min(i + 1, matches.length - 1));
            else if (e.key === "ArrowUp") setIndex((i) => Math.max(i - 1, 0));
            else if (e.key === "Enter") choose(matches[Math.min(index, matches.length - 1)]);
            else return;
            e.preventDefault();
          }}
        />
        <ul>
          {matches.map((m, i) => (
            <li key={m.path} className={i === index ? "selected" : ""} style={m.depth ? { paddingLeft: 10 + (m.depth - 1) * 16 } : undefined} onMouseEnter={() => setIndex(i)} onMouseDown={() => choose(m)}>
              <div className="row">
                <span className="title">
                  {m.title}
                  {m.note?.private && " 🔒"}
                </span>
                <span className="date">{m.draft ? "draft" : m.note?.created}</span>
              </div>
              {m.snippet && <div className="snippet">{m.snippet}</div>}
            </li>
          ))}
          {matches.length === 0 && <li className="muted">No matches</li>}
        </ul>
      </div>
    </div>
  );
}
