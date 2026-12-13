import { useMemo, useState } from "react";
import type { NoteSummary, VaultInfo } from "./ipc";

const SHOWN = 200;

type Props = {
  vault: VaultInfo;
  notes: NoteSummary[];
  desks: string[];
  current: string | null;
  onChooseDesk: (name: string) => void;
  onChooseVault: () => void;
  onOpenNote: (note: NoteSummary) => void;
};

export default function Sidebar({ vault, notes, desks, current, onChooseDesk, onChooseVault, onOpenNote }: Props) {
  const [query, setQuery] = useState("");
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const newest = [...notes].reverse();
    return q ? newest.filter((n) => n.title.toLowerCase().includes(q) || n.id.includes(q)) : newest;
  }, [notes, query]);

  return (
    <nav className="sidebar">
      <section>
        <h2>Desks</h2>
        {desks.length === 0 && <p className="muted">None yet</p>}
        <ul className="desks">
          {desks.map((d) => (
            <li key={d}>
              <button className={d === current ? "selected" : ""} onClick={() => onChooseDesk(d)}>
                {d}
              </button>
            </li>
          ))}
        </ul>
      </section>
      <section className="notes">
        <h2>Notes</h2>
        <input type="search" placeholder={`Search ${notes.length} notes`} value={query} onChange={(e) => setQuery(e.target.value)} />
        <ul>
          {matches.slice(0, SHOWN).map((n) => (
            <li key={n.id}>
              <button title={n.excerpt} onClick={() => onOpenNote(n)}>
                <span className="title">
                  {n.title}
                  {n.private && " 🔒"}
                </span>
                <span className="date">{n.created}</span>
              </button>
            </li>
          ))}
        </ul>
        {matches.length > SHOWN && <p className="muted">{matches.length - SHOWN} more; search to narrow</p>}
      </section>
      <footer>
        <button className="link" title={vault.root} onClick={onChooseVault}>
          {vault.root.replace(/\/$/, "").split("/").pop()} · {vault.notes} notes
        </button>
      </footer>
    </nav>
  );
}
