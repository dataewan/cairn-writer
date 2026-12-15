import { useState } from "react";
import type { VaultInfo } from "../ipc";
import NewItem from "./NewItem";

export type Recent = { path: string; title: string; desk: boolean };

type Props = {
  vault: VaultInfo;
  desks: string[];
  current: string | null;
  recent: Recent[];
  onOpenDesk: (name: string) => void;
  onOpenPath: (path: string) => void;
  onCreateDesk: (title: string) => Promise<void>;
  onCreateNote: (title: string) => Promise<void>;
  onChooseVault: () => void;
};

export default function DesksView({ vault, desks, current, recent, onOpenDesk, onOpenPath, onCreateDesk, onCreateNote, onChooseVault }: Props) {
  const [creating, setCreating] = useState<"desk" | "note" | null>(null);
  return (
    <div className="view desks-view">
      <div className="section-head">
        <h2>Desks</h2>
        <button className="add" title="New desk" onClick={() => setCreating("desk")}>
          +
        </button>
      </div>
      {creating === "desk" && <NewItem placeholder="Desk title, e.g. Attention essay" onCreate={onCreateDesk} onDone={() => setCreating(null)} />}
      {desks.length === 0 && creating !== "desk" && <p className="muted small">None yet</p>}
      <ul className="list">
        {desks.map((d) => (
          <li key={d}>
            <button className={d === current ? "selected" : ""} onClick={() => onOpenDesk(d)}>
              {d}
            </button>
          </li>
        ))}
      </ul>

      <div className="section-head">
        <h2>Recent</h2>
        <button className="add" title="New note" onClick={() => setCreating("note")}>
          +
        </button>
      </div>
      {creating === "note" && <NewItem placeholder="Note title" onCreate={onCreateNote} onDone={() => setCreating(null)} />}
      {recent.length === 0 && creating !== "note" && <p className="muted small">Nothing yet</p>}
      <ul className="list">
        {recent.map((r) => (
          <li key={r.path}>
            <button onClick={() => onOpenPath(r.path)}>
              <span className="title">{r.title}</span>
              {r.desk && <span className="tag">desk</span>}
            </button>
          </li>
        ))}
      </ul>

      <footer>
        <button className="link" title={vault.root} onClick={onChooseVault}>
          {vault.root.replace(/\/$/, "").split("/").pop()} · {vault.notes} notes
        </button>
      </footer>
    </div>
  );
}
