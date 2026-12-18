import { useEffect, useMemo, useRef, useState } from "react";
import * as ipc from "../ipc";
import type { Shelf } from "../shelf";
import Resizer from "../Resizer";
import Shortcuts from "../Shortcuts";
import { Preview } from "../map/MapView";
import { CACHE, cacheLayout, cachedLayout, project, type Point } from "./project";

const PREVIEW_WIDTH = "cairn.landscapePreviewWidth";
const DEFAULT_PREVIEW = 340;
/** Room around the notes, in pixels. */
const MARGIN = 24;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 40;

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
  /** The note open in the editor, highlighted. */
  here: string | null;
  /** What the editor has open, for the Link button's tooltip. */
  hereName: string;
  /** Whether the open note or draft already links to a note. */
  linkedFromHere: (id: string) => boolean;
  shelf: Shelf;
  /** Leaves the Landscape and opens the note in the editor. */
  onOpen: (note: ipc.NoteSummary) => void;
  /** Leaves the Landscape for the Map, centred on the note. */
  onMap: (id: string) => void;
  /** Links the note from what's open in the editor. */
  onLink: (note: ipc.NoteSummary) => void;
  onClose: () => void;
  onSay: (text: string) => void;
};

type State =
  | { kind: "loading"; progress: number }
  | { kind: "indexing" }
  | { kind: "error"; message: string }
  | { kind: "ready"; notes: ipc.LandscapeNote[]; points: Point[] };

/** Where the view is: zoom `k`, and the shift `x`, `y` in pixels. */
type View = { k: number; x: number; y: number };
const WHOLE: View = { k: 1, x: 0, y: 0 };

/**
 * The Landscape: every note as a dot, placed so that notes close in meaning sit together.
 * Hover a dot for its title, click it to read it alongside; scroll to zoom, drag to move.
 */
export default function LandscapeView({ here, hereName, linkedFromHere, shelf, onOpen, onMap, onLink, onClose, onSay }: Props) {
  const [state, setState] = useState<State>({ kind: "loading", progress: 0 });
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<string | null>(here);
  const [hovered, setHovered] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const [previewWidth, setPreviewWidth] = useState(storedWidth);
  const [view, setView] = useState<View>(WHOLE);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const canvas = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading", progress: 0 });
    ipc.landscape().then(
      async (data) => {
        if (cancelled) return;
        if (data.indexing) return setState({ kind: "indexing" });
        const ids = data.notes.map((n) => n.id);
        let points = cachedLayout(ids);
        if (!points) {
          points = await project(
            data.notes.map((n) => n.vector),
            (progress) => !cancelled && setState({ kind: "loading", progress }),
          );
          cacheLayout(ids, points);
        }
        if (!cancelled) setState({ kind: "ready", notes: data.notes, points });
      },
      (e) => !cancelled && setState({ kind: "error", message: String(e) }),
    );
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  // Follow the canvas's size, to lay the notes out to fill it.
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const byId = useMemo(() => (state.kind === "ready" ? new Map(state.notes.map((n) => [n.id, n])) : new Map<string, ipc.LandscapeNote>()), [state]);
  const selectedNote = selected ? byId.get(selected) : undefined;

  // A note's place on screen: the 0–1 layout fitted to the canvas, then zoomed and moved.
  const side = Math.max(1, Math.min(size.w, size.h) - MARGIN * 2);
  const left = (size.w - side) / 2;
  const top = (size.h - side) / 2;
  const screen = (p: Point) => ({ x: (left + p.x * side) * view.k + view.x, y: (top + p.y * side) * view.k + view.y });

  /** Zooms by `factor`, keeping the point under (`cx`, `cy`) where it is. */
  const zoom = (factor: number, cx = size.w / 2, cy = size.h / 2) =>
    setView((v) => {
      const k = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.k * factor));
      return { k, x: cx - (cx - v.x) * (k / v.k), y: cy - (cy - v.y) * (k / v.k) };
    });

  const shelve = () => {
    if (!selectedNote) return;
    const on = shelf.has(selectedNote.id);
    shelf.toggle(selectedNote.id);
    onSay(on ? `Took “${selectedNote.title}” off the shelf` : `Shelved “${selectedNote.title}”`);
  };

  const link = () => {
    if (!selectedNote || selectedNote.id === here) return;
    if (linkedFromHere(selectedNote.id)) return onSay(`“${hereName}” already links to “${selectedNote.title}”`);
    onLink(selectedNote);
  };

  const keys = useRef({ onClose, zoom, shelve, link, open: () => selectedNote && onOpen(selectedNote), map: () => selected && onMap(selected) });
  keys.current = { onClose, zoom, shelve, link, open: () => selectedNote && onOpen(selectedNote), map: () => selected && onMap(selected) };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = keys.current;
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
      if (e.key === "Escape") k.onClose();
      else if (plain && (e.key === "+" || e.key === "=")) k.zoom(1.5);
      else if (plain && e.key === "-") k.zoom(1 / 1.5);
      else if (plain && e.key === "0") setView(WHOLE);
      else if (plain && e.key === "Enter") k.open();
      else if (plain && e.key === "m") k.map();
      else if (plain && e.key === "S") k.shelve();
      else if (plain && e.key === "L") k.link();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Dragging the background moves the view; a click without moving clears the selection.
  const drag = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  const dragged = useRef(false);
  const onMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    drag.current = { x: e.clientX, y: e.clientY, moved: false };
  };
  const onMouseMove = (e: React.MouseEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    d.moved = true;
    d.x = e.clientX;
    d.y = e.clientY;
    setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
  };
  const onMouseUp = () => {
    // The click that ends a drag comes after this, and shouldn't clear the selection.
    dragged.current = !!drag.current?.moved;
    drag.current = null;
  };
  const onWheel = (e: React.WheelEvent) => {
    const rect = canvas.current!.getBoundingClientRect();
    zoom(Math.exp(-e.deltaY * 0.002), e.clientX - rect.left, e.clientY - rect.top);
  };

  const hoveredNote = hovered ? byId.get(hovered) : undefined;
  const label = hoveredNote && state.kind === "ready" ? { note: hoveredNote, at: screen(state.points[state.notes.indexOf(hoveredNote)]) } : null;

  return (
    <div className="map landscape">
      <header className="pane-head">
        <span className="crumb current">
          Landscape
          {state.kind === "ready" && <span className="muted small"> · {state.notes.length} notes</span>}
        </span>
        <div className="actions">
          <button className="toggle" title="See the whole vault (0)" onClick={() => setView(WHOLE)}>
            Fit
          </button>
          <button className="toggle" title="Lay the notes out again, from scratch" onClick={() => (localStorage.removeItem(CACHE), setAttempt((a) => a + 1))}>
            Redraw
          </button>
          <button className={help ? "toggle on" : "toggle"} title="Keyboard shortcuts" onClick={() => setHelp((h) => !h)}>
            Shortcuts
          </button>
          <button className="toggle" title="Back to the editor (Esc)" onClick={onClose}>
            Done
          </button>
        </div>
      </header>
      {help && <Shortcuts where="landscape" onClose={() => setHelp(false)} />}
      <div className="map-body" style={{ "--preview-width": `${previewWidth}px` } as React.CSSProperties}>
        <div className="map-canvas landscape-canvas" ref={canvas} onMouseDown={onMouseDown} onMouseMove={onMouseMove} onMouseUp={onMouseUp} onMouseLeave={onMouseUp} onWheel={onWheel}>
          {state.kind === "loading" && <p className="muted small map-empty">Laying out the notes… {Math.round(state.progress * 100)}%</p>}
          {state.kind === "indexing" && (
            <p className="muted small map-empty">
              The notes are still being indexed. <button onClick={() => setAttempt((a) => a + 1)}>Try again</button>
            </p>
          )}
          {state.kind === "error" && <p className="error small map-empty">{state.message}</p>}
          {state.kind === "ready" && (
            <svg width={size.w} height={size.h} onClick={() => !dragged.current && setSelected(null)}>
              {state.notes.map((n, i) => {
                const { x, y } = screen(state.points[i]);
                if (x < -10 || y < -10 || x > size.w + 10 || y > size.h + 10) return null;
                const cls = ["dot", n.private ? "private" : "", n.id === here ? "here" : "", n.id === selected ? "selected" : "", shelf.has(n.id) ? "shelved" : ""].join(" ");
                return (
                  <g
                    key={n.id}
                    className={cls}
                    onMouseEnter={() => setHovered(n.id)}
                    onMouseLeave={() => setHovered((h) => (h === n.id ? null : h))}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelected(n.id);
                    }}
                    onDoubleClick={() => onOpen(n)}
                  >
                    {(n.id === here || n.id === selected) && <circle className="halo" cx={x} cy={y} r={9} />}
                    <circle cx={x} cy={y} r={n.id === here || n.id === selected ? 5 : 3.5} />
                  </g>
                );
              })}
              {label && (
                <text className="dot-label" x={label.at.x + 8} y={label.at.y - 8}>
                  {label.note.title}
                  {label.note.private ? " 🔒" : ""}
                </text>
              )}
            </svg>
          )}
        </div>
        <Preview
          resizer={<Resizer edge="left" width={previewWidth} min={240} max={900} reset={DEFAULT_PREVIEW} onChange={setPreviewWidth} onDone={storeWidth} />}
          note={selectedNote}
          isCentre={selectedNote?.id === here}
          shelf={shelf}
          onOpen={onOpen}
          onCentre={onMap}
          linked={selected ? linkedFromHere(selected) : false}
          linkHint={`Link it from “${hereName}” (⇧L)`}
          onLink={link}
          centreLabel="Map"
          centreHint="See it on the Map, with its links and similar notes (m)"
          emptyHint="Hover a dot for its title; scroll to zoom, drag to move"
        />
      </div>
    </div>
  );
}
