import { useState } from "react";
import MarkdownIt from "markdown-it";
import * as ipc from "../ipc";
import { dragLink, type Shelf } from "../shelf";

const md = new MarkdownIt({ linkify: true });

type Props = {
  note: ipc.NoteSummary;
  /** Shown instead of the excerpt, e.g. a search snippet. */
  text?: string;
  shelf: Shelf;
  onOpen: (note: ipc.NoteSummary) => void;
  onLink: (note: ipc.NoteSummary) => void;
};

/**
 * A note in a panel. Click (or drag it into the editor) to link it; ↗ opens it; More reads it in
 * place; Shelve keeps it to hand.
 */
export default function NoteCard({ note, text, shelf, onOpen, onLink }: Props) {
  const [body, setBody] = useState<string | null>(null);
  const toggle = () => (body === null ? ipc.noteBody(note.id).then(setBody) : setBody(null));
  const shelved = shelf.has(note.id);
  return (
    <li className={note.private ? "note-card private" : "note-card"} draggable onDragStart={(e) => dragLink(e, note)}>
      <div className="top">
        <button className="title" title="Link this note at the cursor (or drag it into the text)" onClick={() => onLink(note)}>
          {note.title}
          {note.private && " 🔒"}
        </button>
        <span className="date">{note.created}</span>
        <button className="open" title="Open this note" onClick={() => onOpen(note)}>
          ↗
        </button>
      </div>
      {body === null ? (text ?? note.excerpt) && <p className="excerpt">{text ?? note.excerpt}</p> : <div className="body" dangerouslySetInnerHTML={{ __html: md.render(body) }} />}
      <div className="buttons">
        <button onClick={toggle}>{body === null ? "More" : "Less"}</button>
        <button onClick={() => shelf.toggle(note.id)} title={shelved ? "Take off the shelf" : "Keep on the shelf"}>
          {shelved ? "Unshelve" : "Shelve"}
        </button>
      </div>
    </li>
  );
}
