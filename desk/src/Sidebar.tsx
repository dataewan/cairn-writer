import { useMemo, useState } from "react";
import type { NoteSummary, VaultInfo } from "./ipc";

const SHOWN = 200;

type Props = {
  vault: VaultInfo;
  notes: NoteSummary[];
  desks: string[];
  current: string | null;
  onChooseDesk: (name: string) => void;
  onCreateDesk: (title: string) => Promise<void>;
  onCreateNote: (title: string) => Promise<void>;
  onChooseVault: () => void;
  onOpenNote: (note: NoteSummary) => void;
};

export default function Sidebar({ vault, notes, desks, current, onChooseDesk, onCreateDesk, onCreateNote, onChooseVault, onOpenNote }: Props) {
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState<"desk" | "note" | null>(null);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    const newest = [...notes].reverse();
    return q ? newest.filter((n) => n.title.toLowerCase().includes(q) || n.id.includes(q)) : newest;
  }, [notes, query]);

  return (
    <nav className="sidebar">
      <section>
        <div className="section-head">
          <h2>Desks</h2>
          <button className="add" title="New desk" onClick={() => setCreating("desk")}>
            +
          </button>
        </div>
        {creating === "desk" && <NewItem placeholder="Desk title, e.g. Attention essay" onCreate={onCreateDesk} onDone={() => setCreating(null)} />}
        {desks.length === 0 && creating !== "desk" && <p className="muted">None yet</p>}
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
        <div className="section-head">
          <h2>Notes</h2>
          <button className="add" title="New note" onClick={() => setCreating("note")}>
            +
          </button>
        </div>
        {creating === "note" && <NewItem placeholder="Note title" onCreate={onCreateNote} onDone={() => setCreating(null)} />}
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

function NewItem({ placeholder, onCreate, onDone }: { placeholder: string; onCreate: (title: string) => Promise<void>; onDone: () => void }) {
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return onDone();
    try {
      await onCreate(title);
      onDone();
    } catch (err) {
      setError(String(err));
    }
  };
  return (
    <form className="new-desk" onSubmit={submit}>
      <input
        autoFocus
        placeholder={placeholder}
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => e.key === "Escape" && onDone()}
        onBlur={() => !title.trim() && onDone()}
      />
      {error && <p className="error">{error}</p>}
    </form>
  );
}
