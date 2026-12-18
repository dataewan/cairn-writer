import Shortcuts from "../Shortcuts";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import MarkdownIt from "markdown-it";
import * as ipc from "../ipc";
import type { Shelf } from "../shelf";
import Resizer from "../Resizer";
import { layout, type Place } from "./layout";
import { moveSelection, type Move } from "./keys";
import { centreOn, current, moveTo, same, startTrail, type Centre, type Trail } from "./trail";
import { appendLink } from "./append";

const md = new MarkdownIt({ linkify: true });

const MAX_LINKED = 12;
const MAX_SIMILAR = 12;
const LABEL_CHARS = 28;
const PREVIEW_WIDTH = "cairn.mapPreviewWidth";
const DEFAULT_PREVIEW = 340;

function storedWidth(): number {
  try {
    return Number(localStorage.getItem(PREVIEW_WIDTH)) || DEFAULT_PREVIEW;
  } catch {
    return DEFAULT_PREVIEW;
  }
}

function storeWidth(w: number) {
  try {
    localStorage.setItem(PREVIEW_WIDTH, String(w));
  } catch {
    // Remembering is only a convenience.
  }
}

type Props = {
  start: Centre;
  notes: Map<string, ipc.NoteSummary>;
  shelf: Shelf;
  /** Leaves the Map and opens the note in the editor. */
  onOpen: (note: ipc.NoteSummary) => void;
  onClose: () => void;
  /** Links a note at the editor's cursor, in the draft the Map started from. */
  onLinkInEditor: (note: ipc.NoteSummary) => void;
  /** Rewrites the end of the note open in the editor (the one the Map started from). */
  onRewriteEditor: (f: (doc: string) => string) => void;
  /** A brief message. */
  onSay: (text: string) => void;
};

type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "ready"; data: ipc.Neighbourhood };

const short = (s: string) => (s.length > LABEL_CHARS ? `${s.slice(0, LABEL_CHARS - 1)}…` : s);

/**
 * The Map: the centre note (or draft), the notes linked with it on an inner ring, and similar
 * unlinked notes on an outer ring. Click a note to preview it; double-click, or Centre here,
 * to move the Map onto it.
 */
export default function MapView({ start, notes, shelf, onOpen, onClose, onLinkInEditor, onRewriteEditor, onSay }: Props) {
  const [trail, setTrail] = useState<Trail>(() => startTrail(start));
  const [help, setHelp] = useState(false);
  const centre = current(trail);
  const [state, setState] = useState<State>({ kind: "loading" });
  const [selected, setSelected] = useState<string | null>(centre.kind === "note" ? centre.id : null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [previewWidth, setPreviewWidth] = useState(storedWidth);
  /** Bumped to fetch the neighbourhood again after linking. */
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState((s) => (s.kind === "ready" ? s : { kind: "loading" }));
    ipc.neighbourhood(centre.kind === "note" ? { id: centre.id } : { text: centre.text, links: centre.links }, MAX_LINKED, MAX_SIMILAR).then(
      (data) => !cancelled && setState({ kind: "ready", data }),
      (e) => !cancelled && setState({ kind: "error", message: String(e) }),
    );
    return () => {
      cancelled = true;
    };
  }, [centre, notes, version]);

  const centreTo = (id: string) => {
    setTrail((t) => centreOn(t, { kind: "note", id }));
    setSelected(id);
  };
  const step = (dir: -1 | 1) =>
    setTrail((t) => {
      const next = moveTo(t, t.index + dir);
      const c = current(next);
      setSelected(c.kind === "note" ? c.id : null);
      return next;
    });

  // While the Map is open, Esc leaves it and ⌘[ ⌘] move along the trail instead of the editor's history.
  const data = state.kind === "ready" ? state.data : null;
  const places = useMemo(() => (data ? layout(data) : new Map<string, Place>()), [data]);
  const centreId = centre.kind === "note" ? centre.id : null;

  const move = (m: Move) =>
    data && setSelected((s) => moveSelection({ centre: centreId, inner: data.linked.map((l) => l.id), outer: data.similar, places }, s, m));

  /** Enter: centre on the selected note, or open it if it's the centre already (a draft centre goes back to the editor). */
  const enter = () => {
    if (!selected || selected === centreId) {
      const note = centreId ? notes.get(centreId) : undefined;
      return note ? onOpen(note) : onClose();
    }
    centreTo(selected);
  };

  const shelve = () => selected && shelf.toggle(selected);

  /**
   * Linking adds the link to the end of the centre note (through the editor if it's open there,
   * so unsaved edits are kept); in a draft, it goes in at the editor's cursor.
   */
  const inEditor = same(centre, start);
  const atCursor = inEditor && centre.kind === "draft";
  const centreName = centre.kind === "note" ? (notes.get(centre.id)?.title ?? centre.id) : centre.title;
  const linkedOut = (id: string) => !!data?.linked.some((l) => l.id === id && l.out);

  const link = async () => {
    const note = selected ? notes.get(selected) : undefined;
    if (!note || note.id === centreId) return;
    if (linkedOut(note.id)) return onSay(`“${centreName}” already links to “${note.title}”`);
    if (atCursor) {
      onLinkInEditor(note);
      onSay(`Linked “${note.title}” at the cursor in “${centreName}”`);
      // A draft's links come from the Map's start, so add this one there too.
      setTrail((t) => ({ ...t, centres: t.centres.map((c, i) => (i === t.index && c.kind === "draft" ? { ...c, links: [...c.links, note.id] } : c)) }));
      return;
    }
    if (inEditor) {
      onRewriteEditor((doc) => appendLink(doc, note.id, note.title));
      onSay(`Added a link to “${note.title}” at the end of “${centreName}”`);
      // Fetch again once the editor has saved.
      window.setTimeout(() => setVersion((v) => v + 1), 1000);
      return;
    }
    const target = centreId ? notes.get(centreId) : undefined;
    if (!target) return;
    try {
      const text = await ipc.readFile(target.path);
      await ipc.writeFile(target.path, appendLink(text, note.id, note.title), text);
      onSay(`Added a link to “${note.title}” at the end of “${centreName}”`);
      setVersion((v) => v + 1);
    } catch (e) {
      onSay(String(e) === "conflict" ? `“${centreName}” changed just then; try again` : String(e));
    }
  };

  // While the Map is open it has the keyboard: arrows move round and between the rings, Enter
  // centres or opens, S shelves, Esc leaves, and ⌘[ ⌘] move along the trail instead of the
  // editor's history.
  const keys = useRef({ step, onClose, move, enter, shelve, link });
  keys.current = { step, onClose, move, enter, shelve, link };
  useEffect(() => {
    // Arrows, or h j k l as in Vim and Helix (and in modal editing).
    const arrows: Record<string, Move> = { ArrowRight: "clockwise", l: "clockwise", ArrowLeft: "anticlockwise", h: "anticlockwise", ArrowUp: "out", k: "out", ArrowDown: "in", j: "in" };
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest?.("input, textarea, .overlay")) return;
      const k = keys.current;
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
      if (e.key === "Escape") k.onClose();
      else if (e.metaKey && (e.key === "[" || e.key === "]")) k.step(e.key === "[" ? -1 : 1);
      else if (plain && !e.shiftKey && arrows[e.key]) k.move(arrows[e.key]);
      else if (plain && e.key === "Enter") k.enter();
      // Shift-S and Shift-L, so actions that change things take a deliberate key (plain l moves).
      else if (plain && e.key === "S") k.shelve();
      else if (plain && e.key === "L") k.link();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const centreTitle = (c: Centre) => (c.kind === "note" ? (notes.get(c.id)?.title ?? c.id) : c.title);
  const selectedNote = selected ? notes.get(selected) : undefined;

  return (
    <div className="map">
      <header className="pane-head">
        <div className="nav">
          <button className="toggle" title="Back (⌘[)" disabled={trail.index === 0} onClick={() => step(-1)}>
            ←
          </button>
          <button className="toggle" title="Forward (⌘])" disabled={trail.index === trail.centres.length - 1} onClick={() => step(1)}>
            →
          </button>
        </div>
        <span className="crumb current">
          Map · {centreTitle(centre)}
          {state.kind === "ready" && state.data.indexing && (
            <span className="muted small" title="Similar notes appear once the notes are indexed">
              {" "}
              · indexing
            </span>
          )}
        </span>
        <div className="actions">
          <button className={help ? "toggle on" : "toggle"} title="Keyboard shortcuts" onClick={() => setHelp((h) => !h)}>
            Shortcuts
          </button>
          <button className="toggle" title="Back to the editor (Esc)" onClick={onClose}>
            Done
          </button>
        </div>
      </header>
      {help && <Shortcuts where="map" onClose={() => setHelp(false)} />}
      <div className="map-body" style={{ "--preview-width": `${previewWidth}px` } as React.CSSProperties}>
        <div className="map-canvas">
          {state.kind === "error" && <p className="error small">{state.message}</p>}
          {state.kind === "ready" && (
            <Rings centre={centre} centreTitle={centreTitle(centre)} data={state.data} places={places} selected={selected} hovered={hovered} onHover={setHovered} onSelect={setSelected} onCentre={centreTo} />
          )}
          {trail.centres.length > 1 && (
            <nav className="trail">
              {trail.centres.map((c, i) => (
                <span key={i}>
                  {i > 0 && <span className="muted"> › </span>}
                  <button className={i === trail.index ? "on" : ""} onClick={() => setTrail((t) => moveTo(t, i))}>
                    {short(centreTitle(c))}
                  </button>
                </span>
              ))}
            </nav>
          )}
        </div>
        <Preview
          resizer={<Resizer edge="left" width={previewWidth} min={240} max={900} reset={DEFAULT_PREVIEW} onChange={setPreviewWidth} onDone={storeWidth} />}
          note={selectedNote}
          isCentre={centre.kind === "note" && centre.id === selected}
          shelf={shelf}
          onOpen={onOpen}
          onCentre={centreTo}
          linked={selected ? linkedOut(selected) : false}
          linkHint={atCursor ? `Link it at the cursor in “${centreName}” (⇧L)` : `Add a link to it at the end of “${centreName}” (⇧L)`}
          onLink={link}
        />
      </div>
    </div>
  );
}

type RingsProps = {
  centre: Centre;
  centreTitle: string;
  data: ipc.Neighbourhood;
  places: Map<string, Place>;
  selected: string | null;
  hovered: string | null;
  onHover: (id: string | null) => void;
  onSelect: (id: string) => void;
  onCentre: (id: string) => void;
};

function Rings({ centre, centreTitle, data, places, selected, hovered, onHover, onSelect, onCentre }: RingsProps) {
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 600, h: 500 });
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Room round the outer ring for labels.
  const scale = Math.max(80, Math.min(size.w / 2 - 150, size.h / 2 - 40));
  const cx = size.w / 2;
  const cy = size.h / 2;
  const px = (p: Place) => ({ x: cx + p.x * scale, y: cy + p.y * scale });

  const node = (n: ipc.NoteSummary, p: Place, kind: "linked" | "similar") => {
    const { x, y } = px(p);
    const anchor = Math.abs(p.x) < 0.15 ? "middle" : p.x > 0 ? "start" : "end";
    const dx = anchor === "middle" ? 0 : p.x > 0 ? 10 : -10;
    const dy = anchor === "middle" ? (p.y > 0 ? 18 : -10) : 4;
    const cls = [kind, n.private ? "private" : "", selected === n.id ? "selected" : "", hovered === n.id ? "hovered" : ""].join(" ");
    return (
      <g key={n.id} className={`node ${cls}`} onMouseEnter={() => onHover(n.id)} onMouseLeave={() => onHover(null)} onClick={() => onSelect(n.id)} onDoubleClick={() => onCentre(n.id)}>
        <title>{`${n.title}${n.private ? " 🔒" : ""}\nClick to preview · double-click to centre here`}</title>
        {selected === n.id && <circle className="halo" cx={x} cy={y} r={13} />}
        <circle cx={x} cy={y} r={kind === "linked" ? 6 : 5} />
        <text x={x + dx} y={y + dy} textAnchor={anchor}>
          {short(n.title)}
          {n.private ? " 🔒" : ""}
        </text>
      </g>
    );
  };

  const centreSelected = centre.kind === "note" && selected === centre.id;
  return (
    <div className="rings" ref={host}>
      <svg width={size.w} height={size.h}>
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" className="arrowhead" />
          </marker>
          <marker id="arrow-chosen" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" className="arrowhead chosen" />
          </marker>
        </defs>
        {data.similar.map((s) => {
          const p = places.get(s.id);
          if (!p) return null;
          const { x, y } = px(p);
          return <line key={`e-${s.id}`} className={`edge similar ${selected === s.id ? "chosen" : hovered === s.id ? "lit" : ""}`} x1={cx} y1={cy} x2={x} y2={y} />;
        })}
        {data.linked.map((l) => {
          const p = places.get(l.id);
          if (!p) return null;
          const { x, y } = px(p);
          // Stop short of the circles so the arrowheads show.
          const len = Math.hypot(x - cx, y - cy);
          const ux = (x - cx) / len;
          const uy = (y - cy) / len;
          return (
            <line
              key={`e-${l.id}`}
              className={`edge linked ${selected === l.id ? "chosen" : hovered === l.id ? "lit" : ""}`}
              x1={cx + ux * 14}
              y1={cy + uy * 14}
              x2={x - ux * 9}
              y2={y - uy * 9}
              markerEnd={l.out ? `url(#${selected === l.id ? "arrow-chosen" : "arrow"})` : undefined}
              markerStart={l.back ? `url(#${selected === l.id ? "arrow-chosen" : "arrow"})` : undefined}
            >
              <title>{`${l.out && l.back ? "Linked both ways" : l.out ? "Links to it" : "Links here"}${l.label ? `: ${l.label}` : ""}`}</title>
            </line>
          );
        })}
        {data.similar.map((s) => places.get(s.id) && node(s, places.get(s.id)!, "similar"))}
        {data.linked.map((l) => places.get(l.id) && node(l, places.get(l.id)!, "linked"))}
        <g className={`node centre ${centreSelected ? "selected" : ""}`} onClick={() => centre.kind === "note" && onSelect(centre.id)}>
          {centreSelected && <circle className="halo" cx={cx} cy={cy} r={17} />}
          <circle cx={cx} cy={cy} r={10} />
          <text x={cx} y={cy + 28} textAnchor="middle">
            {short(centreTitle)}
          </text>
        </g>
        {data.more_linked > 0 && (
          <text className="more" x={cx} y={cy - scale * 0.45 - 18} textAnchor="middle">
            +{data.more_linked} more linked
          </text>
        )}
      </svg>
      {data.linked.length === 0 && data.similar.length === 0 && <p className="muted small map-empty">Nothing linked or similar yet</p>}
    </div>
  );
}

export type PreviewProps = {
  resizer: React.ReactNode;
  note: ipc.NoteSummary | undefined;
  isCentre: boolean;
  shelf: Shelf;
  onOpen: (note: ipc.NoteSummary) => void;
  onCentre: (id: string) => void;
  /** The centre already links to this note. */
  linked?: boolean;
  linkHint?: string;
  /** Without it, there's no Link button. */
  onLink?: () => void;
  /** The button that moves the Map onto the note (the Landscape opens the Map there instead). */
  centreLabel?: string;
  centreHint?: string;
  /** Shown before a note is picked. */
  emptyHint?: string;
  /** Show the centre button even on the centre note (the Landscape's Map button). */
  alwaysCentre?: boolean;
};

export function Preview({ resizer, note, isCentre, shelf, onOpen, onCentre, linked = false, linkHint, onLink, centreLabel = "Centre here", centreHint = "Put this note in the middle (Enter, or double-click it)", emptyHint = "Or use the keys: ← → (h l) round a ring, ↑ ↓ (k j) out and in", alwaysCentre = false }: PreviewProps) {
  const [body, setBody] = useState<string | null>(null);
  useEffect(() => {
    setBody(null);
    if (!note) return;
    let cancelled = false;
    ipc.noteBody(note.id).then(
      (b) => !cancelled && setBody(b),
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [note]);

  if (!note)
    return (
      <aside className="map-preview empty muted small">
        {resizer}
        <div className="scroll" title={emptyHint}>
          Click a note to read it here
        </div>
      </aside>
    );
  const shelved = shelf.has(note.id);
  return (
    <aside className={note.private ? "map-preview private" : "map-preview"}>
      {resizer}
      <div className="scroll">
        <h3>
          {note.title}
          {note.private && " 🔒"}
        </h3>
        <p className="date">{note.created}</p>
        <div className="buttons">
          <button onClick={() => onOpen(note)} title={isCentre ? "Edit it (Enter)" : "Edit it"}>
            Open
          </button>
          {!isCentre && onLink && (
            <button onClick={onLink} disabled={linked} title={linked ? "Already linked from the centre" : linkHint}>
              {linked ? "Linked" : "Link"}
            </button>
          )}
          {(!isCentre || alwaysCentre) && (
            <button onClick={() => onCentre(note.id)} title={centreHint}>
              {centreLabel}
            </button>
          )}
          <button onClick={() => shelf.toggle(note.id)} title={shelved ? "Take off the shelf (⇧S)" : "Keep on the shelf (⇧S)"}>
            {shelved ? "Unshelve" : "Shelve"}
          </button>
        </div>
        {body !== null && <div className="body" dangerouslySetInnerHTML={{ __html: md.render(body) }} />}
      </div>
    </aside>
  );
}
