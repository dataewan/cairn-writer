import type * as ipc from "../ipc";
import type { Related } from "../related";
import NoteCard from "./NoteCard";
import type { Shelf } from "../shelf";

type Props = {
  related: Related;
  section: string;
  shelf: Shelf;
  onOpen: (note: ipc.NoteSummary) => void;
  onLink: (note: ipc.NoteSummary) => void;
};

export default function RelatedView({ related, section, shelf, onOpen, onLink }: Props) {
  const heading = /^#{1,6}\s+(.*)$/m.exec(section)?.[1];
  return (
    <div className="view related-view">
      {heading && <p className="muted small">Related to “{heading}”</p>}
      {related.kind === "idle" && <p className="muted small">Nothing to go on yet</p>}
      {related.kind === "indexing" && <p className="muted small" title="The first time takes about a minute">Indexing notes…</p>}
      {related.kind === "error" && <p className="error small">{related.message}</p>}
      {related.kind === "ready" && related.items.length === 0 && <p className="muted small">Nothing new</p>}
      {related.kind === "ready" && (
        <ul className="cards">
          {related.items.map((n) => (
            <NoteCard key={n.id} note={n} shelf={shelf} onOpen={onOpen} onLink={onLink} />
          ))}
        </ul>
      )}
    </div>
  );
}
