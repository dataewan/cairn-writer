import { useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import * as ipc from "../ipc";
import { when } from "../AskClaude";
import { siteName, sourceName, type Capture, type Captures } from "../captures";

type Props = {
  captures: Captures;
  notes: Map<string, ipc.NoteSummary>;
  onOpen: (note: ipc.NoteSummary) => void;
};

export default function CaptureView({ captures, notes, onOpen }: Props) {
  const [source, setSource] = useState("");

  const start = (s: string) => {
    if (!s.trim()) return;
    captures.capture(s);
    setSource("");
  };

  const chooseFile = async () => {
    const file = await open({ title: "Capture a file", filters: [{ name: "Documents", extensions: ["pdf", "md", "txt", "html", "htm", "docx"] }] });
    if (typeof file === "string") start(file);
  };

  return (
    <div className="view capture-view">
      <form
        className="capture-form"
        onSubmit={(e) => {
          e.preventDefault();
          start(source);
        }}
      >
        <input type="url" placeholder="Paste a URL" value={source} onChange={(e) => setSource(e.target.value)} />
        <div className="ask-bar">
          <button className="ask-button" type="submit" disabled={!source.trim()}>
            Capture
          </button>
          <button className="link" type="button" onClick={chooseFile}>
            Choose file…
          </button>
          <button className="link" type="button" onClick={() => ipc.editCaptureInstructions()} title="Edit how captured notes are written">
            Edit
          </button>
        </div>
      </form>
      <ul className="lozenges">
        {captures.captures.map((c, i) => (
          <CaptureItem key={c.id} capture={c} open={i === 0} captures={captures} notes={notes} onOpen={onOpen} />
        ))}
      </ul>
    </div>
  );
}

function CaptureItem({ capture: c, open: startOpen, captures, notes, onOpen }: { capture: Capture; open: boolean } & Props) {
  const [expanded, setExpanded] = useState(startOpen);
  const [error, setError] = useState<string | null>(null);
  const existing = c.existing ? notes.get(c.existing) : undefined;
  const saved = c.saved ? notes.get(c.saved) : undefined;
  const status = c.status === "running" ? "reading…" : c.status === "error" ? "failed" : c.status === "saved" ? "saved" : "draft ready";

  const save = async () => {
    try {
      onOpen(await captures.save(c));
    } catch (e) {
      setError(String(e));
    }
  };

  return (
    <li className={`lozenge ${expanded ? "open" : ""} ${c.status === "running" ? "running" : c.status === "error" ? "error" : ""}`}>
      <div className="lozenge-head" onClick={() => setExpanded((e) => !e)}>
        <span className="chevron">{expanded ? "▾" : "▸"}</span>
        <span className="what">
          <strong>{c.title || sourceName(c.source)}</strong>
          <span className="muted small" title={c.source}>
            {siteName(c.source)} · {when(c.at)} · {status}
          </span>
        </span>
        <button
          className="remove"
          title="Remove"
          aria-label="Remove"
          onClick={(e) => {
            e.stopPropagation();
            captures.remove(c.id);
          }}
        >
          ×
        </button>
      </div>
      {expanded && (
        <div className="lozenge-body">
          {c.status === "running" && <p className="muted small">Claude is reading the source…</p>}
          {c.status === "error" && <p className="error small">{c.error}</p>}
          {c.status === "saved" && saved && (
            <button className="link small" onClick={() => onOpen(saved)}>
              Open “{saved.title}”
            </button>
          )}
          {c.status === "ready" && (
            <>
              {existing && (
                <label className="small existing">
                  <input type="checkbox" checked={c.fillExisting} onChange={(e) => captures.update(c.id, { fillExisting: e.target.checked })} />
                  Add to “{existing.title}”, which already has this URL
                </label>
              )}
              {!c.fillExisting && <input className="capture-title" value={c.title} onChange={(e) => captures.update(c.id, { title: e.target.value })} placeholder="Note title" />}
              <textarea className="capture-body" value={c.body} onChange={(e) => captures.update(c.id, { body: e.target.value })} rows={14} />
              {c.related.length > 0 && (
                <fieldset className="capture-links">
                  <legend className="small muted">Link to</legend>
                  {c.related.map((r) => (
                    <label key={r.id} className="small">
                      <input
                        type="checkbox"
                        checked={c.chosen.includes(r.id)}
                        onChange={(e) => captures.update(c.id, { chosen: e.target.checked ? [...c.chosen, r.id] : c.chosen.filter((x) => x !== r.id) })}
                      />
                      {r.title}
                    </label>
                  ))}
                </fieldset>
              )}
              {error && <p className="error small">{error}</p>}
              <div className="ask-bar">
                <button className="ask-button" onClick={save} disabled={!c.fillExisting && !c.title.trim()}>
                  {c.fillExisting ? "Add to note" : "Save note"}
                </button>
                <button className="link" onClick={() => captures.remove(c.id)}>
                  Discard
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </li>
  );
}
