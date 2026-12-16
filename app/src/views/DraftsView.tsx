import { useState } from "react";
import type { VaultInfo } from "../ipc";
import NewItem from "./NewItem";

export type Recent = { path: string; title: string; draft: boolean };

type Props = {
  vault: VaultInfo;
  drafts: string[];
  current: string | null;
  recent: Recent[];
  onOpenDraft: (name: string) => void;
  onOpenPath: (path: string) => void;
  onCreateDraft: (title: string) => Promise<void>;
  onCreateNote: (title: string) => Promise<void>;
  onChooseVault: () => void;
};

export default function DraftsView({ vault, drafts, current, recent, onOpenDraft, onOpenPath, onCreateDraft, onCreateNote, onChooseVault }: Props) {
  const [creating, setCreating] = useState<"draft" | "note" | null>(null);
  return (
    <div className="view drafts-view">
      <div className="section-head">
        <h2>Drafts</h2>
        <button className="add" title="New draft" onClick={() => setCreating("draft")}>
          +
        </button>
      </div>
      {creating === "draft" && <NewItem placeholder="Draft title, e.g. Attention essay" onCreate={onCreateDraft} onDone={() => setCreating(null)} />}
      {drafts.length === 0 && creating !== "draft" && <p className="muted small">None yet</p>}
      <ul className="list">
        {drafts.map((d) => (
          <li key={d}>
            <button className={d === current ? "selected" : ""} onClick={() => onOpenDraft(d)}>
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
              {r.draft && <span className="tag">draft</span>}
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
