import { useEffect, useState } from "react";
import * as ipc from "../ipc";
import { JobDetail } from "../AskClaude";
import type { useAsks } from "../asks";
import type { EditorApi } from "../editor/Editor";
import type { Shelf } from "../shelf";
import NoteCard from "./NoteCard";

type Props = {
  shelf: Shelf;
  notes: Map<string, ipc.NoteSummary>;
  asks: ReturnType<typeof useAsks>;
  editor: React.RefObject<EditorApi | null>;
  /** The open document, recorded with an ask so it has some context. */
  path: string | null;
  docTitle: string;
  onOpen: (note: ipc.NoteSummary) => void;
  onLink: (note: ipc.NoteSummary) => void;
};

export default function ShelfView({ shelf, notes, asks, editor, path, docTitle, onOpen, onLink }: Props) {
  const shelved = shelf.ids.map((id) => notes.get(id)).filter((n): n is ipc.NoteSummary => !!n);
  const [size, setSize] = useState<{ notes: number; words: number } | null>(null);
  const request = (): ipc.AskRequest => ({ mode: "shelf", title: docTitle || null, outline: [], section: "", notes: shelved.map((n) => n.id) });

  useEffect(() => {
    if (shelved.length === 0) return setSize(null);
    ipc.askSize(request()).then(setSize, () => setSize(null));
  }, [shelf.ids.join(" ")]);

  const ask = () => asks.ask(request(), { path: path ?? "", docTitle: "Shelf", heading: `${shelved.length} shelved notes` });
  const shelfJobs = asks.jobs.filter((j) => j.mode === "shelf");

  return (
    <div className="view shelf-view">
      {shelved.length === 0 ? (
        <p className="muted small">Empty. Shelve notes from the Map (⇧S), Ask, or ⌘⇧S in the editor.</p>
      ) : (
        <>
          <ul className="cards">
            {shelved.map((n) => (
              <NoteCard key={n.id} note={n} shelf={shelf} onOpen={onOpen} onLink={onLink} />
            ))}
          </ul>
          <button className="link small clear" onClick={shelf.clear}>
            Clear the shelf
          </button>
          <section className="ask shelf-ask">
            <div className="ask-bar">
              <button className="ask-button" disabled={size !== null && size.notes < 2} onClick={ask} title="Ask Claude what connects these notes">
                Ask Claude
              </button>
              <button className="link" onClick={() => ipc.editAskInstructions("shelf")} title="Edit what Claude is asked about the shelf">
                Edit
              </button>
            </div>
            {size && (
              <p className="muted small" title="What will be sent to Claude. Private notes never are.">
                {size.notes} note{size.notes === 1 ? "" : "s"} · {size.words.toLocaleString()} words
              </p>
            )}
            <ul className="lozenges">
              {shelfJobs.map((j, i) => (
                <JobDetail key={j.id} job={j} open={i === 0} notes={notes} editor={editor} asks={asks} shelf={shelf} onOpen={onOpen} />
              ))}
            </ul>
          </section>
        </>
      )}
    </div>
  );
}
