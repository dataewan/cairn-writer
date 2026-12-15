import type * as ipc from "../ipc";
import type { Shelf } from "../shelf";
import NoteCard from "./NoteCard";

type Props = {
  shelf: Shelf;
  notes: Map<string, ipc.NoteSummary>;
  onOpen: (note: ipc.NoteSummary) => void;
  onLink: (note: ipc.NoteSummary) => void;
};

export default function ShelfView({ shelf, notes, onOpen, onLink }: Props) {
  const shelved = shelf.ids.map((id) => notes.get(id)).filter((n): n is ipc.NoteSummary => !!n);
  return (
    <div className="view shelf-view">
      {shelved.length === 0 ? (
        <p className="muted small">Empty. Shelve notes from Explore, Related or Ask.</p>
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
        </>
      )}
    </div>
  );
}
