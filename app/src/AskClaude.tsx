import { useEffect, useRef, useState } from "react";
import * as ipc from "./ipc";
import type { AskJob, useAsks } from "./asks";
import { dragLink, type Shelf } from "./shelf";
import type { EditorApi } from "./editor/Editor";

/** The document's title (first `# ` heading) and outline (all headings), for context. */
export function outlineOf(doc: string): { title: string | null; outline: string[] } {
  const outline: string[] = [];
  let fenced = false;
  for (const line of doc.split("\n")) {
    if (/^\s*(```|~~~)/.test(line)) fenced = !fenced;
    else if (!fenced && /^#{1,6}\s/.test(line)) outline.push(line.trim());
  }
  const title = outline.find((h) => /^#\s/.test(h))?.replace(/^#\s+/, "") ?? null;
  return { title, outline };
}

/** The body of a note made from a point: the point, what to read, and links to its sources. */
export function noteBody(point: ipc.AskPoint, notes: Map<string, ipc.NoteSummary>): string {
  let body = point.text.trim() + "\n";
  if (point.research.trim()) body += `\nTo research: ${point.research.trim()}\n`;
  const sources = point.notes.map((id) => notes.get(id)).filter((n): n is ipc.NoteSummary => !!n);
  if (sources.length) body += "\n" + sources.map((n) => `- [${n.title}](./${n.id}.md)`).join("\n") + "\n";
  return body;
}

/** "10:32" for today, otherwise "14 Dec". */
export function when(iso: string, now = new Date()): string {
  const d = new Date(iso);
  return d.toDateString() === now.toDateString()
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString([], { day: "numeric", month: "short" });
}

type Props = {
  section: string;
  doc: string;
  /** The file being edited and its title, recorded with each ask. */
  path: string | null;
  docTitle: string;
  /** Notes related to the section, from the local embeddings, sent along as context. */
  related: string[];
  notes: Map<string, ipc.NoteSummary>;
  editor: React.RefObject<EditorApi | null>;
  asks: ReturnType<typeof useAsks>;
  shelf: Shelf;
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** Changes when ⌘⇧K is pressed. */
  trigger: number;
  onOpen: (note: ipc.NoteSummary) => void;
  /** Reopen an ask's document at its section. */
  onGoto: (job: AskJob) => void;
};

export default function AskClaude({ section, doc, path, docTitle, related, notes, editor, asks, shelf, selected, onSelect, trigger, onOpen, onGoto }: Props) {
  const [size, setSize] = useState<{ notes: number; words: number } | null>(null);
  const [, tick] = useState(0);

  const request = (): ipc.AskRequest => ({ ...outlineOf(doc), section, notes: related });
  const requestRef = useRef(request);
  requestRef.current = request;

  useEffect(() => {
    if (!section.trim()) return setSize(null);
    const timer = window.setTimeout(() => ipc.askSize(requestRef.current()).then(setSize, () => setSize(null)), 300);
    return () => window.clearTimeout(timer);
  }, [section, related.join(" ")]);

  const ask = () => {
    if (!section.trim() || !path) return;
    const heading = /^#{1,6}\s+(.*)$/m.exec(section)?.[1] ?? "Untitled section";
    onSelect(asks.ask(requestRef.current(), { path, docTitle, heading }));
  };
  const askRef = useRef(ask);
  askRef.current = ask;
  useEffect(() => {
    if (trigger) askRef.current();
  }, [trigger]);

  const running = asks.jobs.some((j) => j.status === "running");

  // Show how long a running ask has been going.
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => tick((t) => t + 1), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  return (
    <section className="ask">
      <div className="ask-bar">
        <button className="ask-button" disabled={!section.trim() || !path} onClick={ask} title="Ask Claude about this section (⌘⇧K)">
          Ask Claude
        </button>
        <button className="link" onClick={() => ipc.editAskInstructions()} title="Edit what Claude is asked for">
          Edit
        </button>
      </div>
      {size && (
        <p className="muted small" title="What will be sent to Claude. Private notes never are.">
          Section{size.notes ? ` + ${size.notes} note${size.notes === 1 ? "" : "s"}` : ""} · {size.words.toLocaleString()} words
        </p>
      )}
      <ul className="lozenges">
        {asks.jobs.map((j, i) => (
          <JobDetail key={j.id} job={j} open={i === 0 || j.id === selected} notes={notes} editor={editor} asks={asks} shelf={shelf} onOpen={onOpen} onGoto={onGoto} />
        ))}
      </ul>
    </section>
  );
}

type DetailProps = {
  job: AskJob;
  notes: Map<string, ipc.NoteSummary>;
  editor: React.RefObject<EditorApi | null>;
  asks: ReturnType<typeof useAsks>;
  shelf: Shelf;
  onOpen: (note: ipc.NoteSummary) => void;
  /** Reopen a section ask's document at its section; left out where that makes no sense. */
  onGoto?: (job: AskJob) => void;
  /** Whether it starts expanded. */
  open?: boolean;
};

/** One ask: what it was about, its status, and its points with their actions. */
/** One ask as a collapsible lozenge: what it was about, then its points and their actions. */
export function JobDetail({ job, notes, editor, asks, shelf, onOpen, onGoto, open = false }: DetailProps) {
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(open);
  useEffect(() => {
    if (open) setExpanded(true);
  }, [open]);
  const shown = job.points.filter((_, i) => !job.dismissed.includes(i)).length;
  const status = job.status === "running" ? `asking… ${Math.round((Date.now() - Date.parse(job.at)) / 1000)}s` : job.status === "error" ? "failed" : `${shown} point${shown === 1 ? "" : "s"}`;
  const makeNote = async (j: AskJob, i: number) => {
    try {
      const note = await ipc.createNote(j.points[i].title, noteBody(j.points[i], notes));
      asks.markMade(j.id, i, note.id);
    } catch (e) {
      setError(String(e));
    }
  };

  const linkSources = (point: ipc.AskPoint) => {
    const links = point.notes
      .map((id) => notes.get(id))
      .filter((n): n is ipc.NoteSummary => !!n)
      .map((n) => `[${n.title}](./${n.id}.md)`);
    editor.current?.insert(links.join(", "));
  };

  return (
    <li className={`lozenge ${expanded ? "open" : ""} ${job.status}`}>
      <div className="lozenge-head" onClick={() => setExpanded((e) => !e)} title={expanded ? "Collapse" : "Expand"}>
        <span className="chevron">{expanded ? "▾" : "▸"}</span>
        <span className="what">
          <strong>{job.heading}</strong>
          <span className="muted small">
            {job.docTitle} · {when(job.at)} · {status}
          </span>
        </span>
        <button
          className="remove"
          title="Remove from history"
          aria-label="Remove from history"
          onClick={(e) => {
            e.stopPropagation();
            asks.remove(job.id);
          }}
        >
          ×
        </button>
      </div>
      {expanded && (
      <div className="lozenge-body">
        {error && <p className="error small">{error}</p>}
        {onGoto && (job.mode ?? "section") === "section" && (
          <button className="link small goto" onClick={() => onGoto(job)} title={`Open ${job.docTitle} at this section`}>
            Go to section
          </button>
        )}
        {job.status === "error" && <p className="error small">{job.error}</p>}
        {job.status === "done" && job.points.length === 0 && <p className="muted small">Claude had nothing to add.</p>}
        <ul className="points">
          {job.points.map((p, i) =>
            job.dismissed.includes(i) ? null : (
              <li key={i} className="point">
                <div className="top">
                  <span className={`kind kind-${p.kind.toLowerCase().replace(/[^a-z]+/g, "-")}`}>{p.kind}</span>
                  <strong>{p.title}</strong>
                </div>
                <p>{p.text}</p>
                {p.research && <p className="research">Read: {p.research}</p>}
                {p.notes.length > 0 && (
                  <p className="sources">
                    {p.notes.map((id) => {
                      const n = notes.get(id);
                      return n ? (
                        <button key={id} className="source" title="Open · drag into the text to link" draggable onDragStart={(e) => dragLink(e, n)} onClick={() => onOpen(n)}>
                          {n.title}
                        </button>
                      ) : null;
                    })}
                  </p>
                )}
                <div className="buttons">
                  {job.made[i] && notes.get(job.made[i]) ? (
                    <button onClick={() => onOpen(notes.get(job.made[i])!)}>Note saved ↗</button>
                  ) : (
                    <button onClick={() => makeNote(job, i)} title="Save this point as a new note">
                      Make a note
                    </button>
                  )}
                  {p.notes.length > 0 && (
                    <button onClick={() => linkSources(p)} title="Insert links to these notes at the cursor">
                      Link
                    </button>
                  )}
                  {p.notes.some((id) => notes.has(id) && !shelf.has(id)) && (
                    <button onClick={() => p.notes.filter((id) => notes.has(id) && !shelf.has(id)).forEach(shelf.toggle)} title="Put these notes on the shelf">
                      Shelve
                    </button>
                  )}
                  <button onClick={() => asks.dismiss(job.id, i)}>Dismiss</button>
                </div>
              </li>
            ),
          )}
        </ul>
      </div>
      )}
    </li>
  );
}
