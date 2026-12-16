import { useMemo, useState } from "react";
import type { NoteSummary } from "./ipc";

export type Openable = { path: string; title: string; note?: NoteSummary; draft?: string };

const SHOWN = 30;

/** ⌘P: type to find a note or draft by title, Enter to open. */
export default function QuickOpen({ items, onOpen, onClose }: { items: Openable[]; onOpen: (item: Openable) => void; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const matches = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((i) => words.every((w) => i.title.toLowerCase().includes(w) || i.path.toLowerCase().includes(w))).slice(0, SHOWN);
  }, [items, query]);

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
          placeholder="Open a note or draft"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            else if (e.key === "ArrowDown") setIndex((i) => Math.min(i + 1, matches.length - 1));
            else if (e.key === "ArrowUp") setIndex((i) => Math.max(i - 1, 0));
            else if (e.key === "Enter") choose(matches[index]);
            else return;
            e.preventDefault();
          }}
        />
        <ul>
          {matches.map((m, i) => (
            <li key={m.path} className={i === index ? "selected" : ""} onMouseEnter={() => setIndex(i)} onMouseDown={() => choose(m)}>
              <span className="title">
                {m.title}
                {m.note?.private && " 🔒"}
              </span>
              <span className="date">{m.draft ? "draft" : m.note?.created}</span>
            </li>
          ))}
          {matches.length === 0 && <li className="muted">No matches</li>}
        </ul>
      </div>
    </div>
  );
}
