import { useEffect, useState } from "react";
import * as ipc from "../ipc";
import { linkedIds } from "../related";
import NoteCard from "./NoteCard";
import type { Shelf } from "../shelf";

const SHOWN = 40;

type Props = {
  /** The note being edited, if it's a note. */
  current?: string;
  doc: string;
  notes: Map<string, ipc.NoteSummary>;
  shelf: Shelf;
  onOpen: (note: ipc.NoteSummary) => void;
  onLink: (note: ipc.NoteSummary) => void;
};

export default function ExploreView({ current, doc, notes, shelf, onOpen, onLink }: Props) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<ipc.SearchHit[] | null>(null);
  const [links, setLinks] = useState<{ links: ipc.NoteSummary[]; backlinks: ipc.NoteSummary[] } | null>(null);

  useEffect(() => {
    if (!query.trim()) return setHits(null);
    let cancelled = false;
    const timer = window.setTimeout(() => ipc.search(query, SHOWN).then((h) => !cancelled && setHits(h)), 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  // A note's links and backlinks; for a draft, the notes it links to.
  useEffect(() => {
    if (current) ipc.noteLinks(current).then(setLinks, () => setLinks(null));
    else setLinks(null);
  }, [current, notes]);
  const draftLinks = current ? [] : linkedIds(doc).map((id) => notes.get(id)).filter((n): n is ipc.NoteSummary => !!n);

  const card = (n: ipc.NoteSummary, text?: string) => <NoteCard key={n.id} note={n} text={text} shelf={shelf} onOpen={onOpen} onLink={onLink} />;

  return (
    <div className="view explore-view">
      <input type="search" autoFocus placeholder="Search inside notes" value={query} onChange={(e) => setQuery(e.target.value)} />
      {hits !== null ? (
        <>
          <p className="muted small">{hits.length === SHOWN ? `First ${SHOWN} matches` : `${hits.length} match${hits.length === 1 ? "" : "es"}`}</p>
          <ul className="cards">{hits.map((h) => card(h, h.snippet))}</ul>
        </>
      ) : (
        <>
          {links && (
            <>
              <h2>Links from this note</h2>
              {links.links.length === 0 && <p className="muted small">None</p>}
              <ul className="cards">{links.links.map((n) => card(n))}</ul>
              <h2>Backlinks</h2>
              {links.backlinks.length === 0 && <p className="muted small">None</p>}
              <ul className="cards">{links.backlinks.map((n) => card(n))}</ul>
            </>
          )}
          {!current && (
            <>
              <h2>Notes this draft links to</h2>
              {draftLinks.length === 0 && <p className="muted small">None</p>}
              <ul className="cards">{draftLinks.map((n) => card(n))}</ul>
            </>
          )}
        </>
      )}
    </div>
  );
}
