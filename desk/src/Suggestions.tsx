import { useEffect, useState } from "react";
import MarkdownIt from "markdown-it";
import * as ipc from "./ipc";
import type { EditorApi } from "./editor/Editor";

const md = new MarkdownIt({ linkify: true });
const WAIT_MS = 900;
const SHOWN = 8;
/** Below this, a section says too little to search with, so use the whole document. */
const MIN_CHARS = 40;

/** Note ids a document already links to, so they aren't suggested again. */
export function linkedIds(doc: string): string[] {
  const ids = new Set<string>();
  for (const m of doc.matchAll(/\]\(\.?\/?(\d{12}-[^)\s/]+?)\.md/g)) ids.add(m[1]);
  return [...ids];
}

type Props = {
  section: string;
  doc: string;
  /** The note being edited, which shouldn't suggest itself. */
  current?: string;
  editor: React.RefObject<EditorApi | null>;
  onOpen: (note: ipc.NoteSummary) => void;
};

type State = { kind: "idle" } | { kind: "indexing" } | { kind: "error"; message: string } | { kind: "ready"; items: ipc.Suggestion[] };

export default function Suggestions({ section, doc, current, editor, onOpen }: Props) {
  const [state, setState] = useState<State>({ kind: "idle" });
  const [indexVersion, setIndexVersion] = useState(0);

  useEffect(() => {
    const unlisten = ipc.onIndexChanged(() => setIndexVersion((v) => v + 1));
    return () => {
      unlisten.then((f) => f());
    };
  }, []);

  const query = (section.replace(/<!--.*?-->/g, "").trim().length >= MIN_CHARS ? section : doc).replace(/<!--.*?-->/g, "").trim().slice(0, 4000);
  const exclude = [...linkedIds(doc), ...(current ? [current] : [])].join(" ");

  useEffect(() => {
    if (!query) {
      setState({ kind: "idle" });
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      ipc.suggest(query, exclude.split(" ").filter(Boolean), SHOWN).then(
        (items) => !cancelled && setState({ kind: "ready", items }),
        (e) => !cancelled && setState(String(e) === "indexing" ? { kind: "indexing" } : { kind: "error", message: String(e) }),
      );
    }, WAIT_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, exclude, indexVersion]);

  const heading = /^#{1,6}\s+(.*)$/m.exec(section)?.[1];

  return (
    <aside className="suggestions">
      <header>
        <h2>From your notes</h2>
        {heading && <p className="muted">Related to “{heading}”</p>}
      </header>
      {state.kind === "idle" && <p className="muted hint">Start writing, and related notes will appear here.</p>}
      {state.kind === "indexing" && <p className="muted hint">Indexing your notes… The first time takes about a minute.</p>}
      {state.kind === "error" && <p className="error hint">{state.message}</p>}
      {state.kind === "ready" && state.items.length === 0 && <p className="muted hint">Nothing new to suggest.</p>}
      {state.kind === "ready" && (
        <ul>
          {state.items.map((s) => (
            <SuggestionCard key={s.id} note={s} editor={editor} onOpen={onOpen} />
          ))}
        </ul>
      )}
    </aside>
  );
}

function SuggestionCard({ note, editor, onOpen }: { note: ipc.Suggestion; editor: React.RefObject<EditorApi | null>; onOpen: Props["onOpen"] }) {
  const [body, setBody] = useState<string | null>(null);
  const toggle = () => (body === null ? ipc.noteBody(note.id).then(setBody) : setBody(null));
  return (
    <li className={note.private ? "suggestion private" : "suggestion"}>
      <div className="top">
        <button className="title" title="Open this note" onClick={() => onOpen(note)}>
          {note.title}
          {note.private && " 🔒"}
        </button>
        <span className="date">{note.created}</span>
      </div>
      {body === null ? (
        note.excerpt && <p className="excerpt">{note.excerpt}</p>
      ) : (
        <div className="body" dangerouslySetInnerHTML={{ __html: md.render(body) }} />
      )}
      <div className="buttons">
        <button onClick={() => editor.current?.insertLink(note.id, note.title)} title="Insert a link at the cursor">
          Link
        </button>
        <button onClick={toggle}>{body === null ? "More" : "Less"}</button>
      </div>
    </li>
  );
}
