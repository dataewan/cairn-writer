import { useState } from "react";
import MarkdownIt from "markdown-it";
import * as ipc from "../ipc";

const md = new MarkdownIt({ linkify: true });

type Props = {
  note: ipc.NoteSummary;
  /** Shown instead of the excerpt, e.g. a search snippet. */
  text?: string;
  onOpen: (note: ipc.NoteSummary) => void;
  onLink: (note: ipc.NoteSummary) => void;
};

/** A note in a panel: read it in place (More), link it at the cursor, or open it. */
export default function NoteCard({ note, text, onOpen, onLink }: Props) {
  const [body, setBody] = useState<string | null>(null);
  const toggle = () => (body === null ? ipc.noteBody(note.id).then(setBody) : setBody(null));
  return (
    <li className={note.private ? "note-card private" : "note-card"}>
      <div className="top">
        <button className="title" title="Open this note" onClick={() => onOpen(note)}>
          {note.title}
          {note.private && " 🔒"}
        </button>
        <span className="date">{note.created}</span>
      </div>
      {body === null ? (text ?? note.excerpt) && <p className="excerpt">{text ?? note.excerpt}</p> : <div className="body" dangerouslySetInnerHTML={{ __html: md.render(body) }} />}
      <div className="buttons">
        <button onClick={() => onLink(note)} title="Insert a link at the cursor">
          Link
        </button>
        <button onClick={toggle}>{body === null ? "More" : "Less"}</button>
      </div>
    </li>
  );
}
