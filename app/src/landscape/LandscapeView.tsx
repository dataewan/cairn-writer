import { memo, useEffect, useMemo, useRef, useState } from "react";
import * as ipc from "../ipc";
import type { Shelf } from "../shelf";
import Resizer from "../Resizer";
import Shortcuts from "../Shortcuts";
import { Preview } from "../map/MapView";
import { CACHE, cacheLayout, cachedLayout, centred, project, savedLayout, type Laid, type Point } from "./project";
import Timeline from "./Timeline";
import { parseCreated } from "./dates";
import { extendLayout, nearestInDirection, newShare, placeTitles, placeTopicNames, type Direction } from "./place";

/** Past this share of new notes, the landscape is laid out afresh rather than added to. */
const REDRAW_AT = 0.2;
/** Zoomed in this far, dots get their titles where there's room. */
const TITLES_AT = 2;
/** Titles beside dots are cut to this many characters. */
const TITLE_CHARS = 28;
const short = (title: string) => (title.length > TITLE_CHARS ? `${title.slice(0, TITLE_CHARS - 1).trimEnd()}…` : title);

/** How long a selection must stay put before it becomes the open note. */
const SETTLE_MS = 300;
/** How near the pointer must be to a dot, in pixels, to hover or click it. */
const HIT_RADIUS = 12;
import { findTopics } from "./topics";
import { bridges, islands, loners, strangers } from "./discover";

/** The kinds of discovery, in the order the header offers them. */
const KINDS = [
  { id: "loners", label: "Loners", hint: "Notes that belong to no topic, the least linked first" },
  { id: "bridges", label: "Bridges", hint: "Notes nearly as close to another topic as to their own" },
  { id: "strangers", label: "Strangers", hint: "Pairs of notes very close in meaning, with no link between them" },
  { id: "islands", label: "Islands", hint: "The smallest topics" },
] as const;
type Kind = (typeof KINDS)[number]["id"];

/** One discovery, as shown: the notes and topics it's about, and a line saying why. */
type Found = { notes: number[]; topics: number[]; why: string; pair?: [number, number] };

/** Topics with a colour of their own: the biggest, as many as there are distinct colours. */
const COLOURS = 8;
/** Words in a topic's name. */
const NAME_WORDS = 3;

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
  /** Whether it's showing: it stays loaded while hidden, ignoring keys. */
  visible: boolean;
  /** Which notes there are; when it changes, the Landscape reloads the next time it's shown. */
  noteIds: string;
  /** The note open in the editor, highlighted. */
  here: string | null;
  shelf: Shelf;
  /** Leaves the Landscape and opens the note in the editor. */
  onOpen: (note: ipc.NoteSummary) => void;
  /** Leaves the Landscape for the Map, centred on the note. */
  onMap: (id: string) => void;
  /** Adds a link to `to` at the end of `from` (for strangers). */
  onLinkNotes: (from: ipc.NoteSummary, to: ipc.NoteSummary) => void;
  onClose: () => void;
  /** The selected note becomes the open one, behind the Landscape. */
  onSelect: (note: ipc.NoteSummary) => void;
  /** Set to how the Landscape is left, so ⌃⌥5 leaves the same way as Esc. */
  leaveRef?: React.MutableRefObject<() => void>;
  onSay: (text: string) => void;
};

type State =
  | { kind: "loading"; stage: string; progress: number }
  | { kind: "indexing" }
  | { kind: "error"; message: string }
  | { kind: "ready"; notes: ipc.LandscapeNote[]; laid: Laid; names: string[][] };

/** Where the view is: zoom `k`, and the shift `x`, `y` in pixels. */
type View = { k: number; x: number; y: number };
const WHOLE: View = { k: 1, x: 0, y: 0 };

/**
 * The Landscape: every note as a dot, placed so that notes close in meaning sit together.
 * Hover a dot for its title, click it to read it alongside; scroll to zoom, drag to move.
 */
function LandscapeView({ visible, noteIds, here, shelf, onOpen, onMap, onLinkNotes, onClose, leaveRef, onSelect, onSay }: Props) {
  const [state, setState] = useState<State>({ kind: "loading", stage: "Laying out the notes", progress: 0 });
  const [lit, setLit] = useState<number | null>(null);
  const [kind, setKind] = useState<Kind | null>(null);
  /** The topic Tab has moved to, lit up. */
  const [tabbed, setTabbed] = useState<number | null>(null);
  const [step, setStep] = useState(0);
  /** Stranger pairs linked while here, so they show as linked without reloading. */
  const [joined, setJoined] = useState<Set<string>>(new Set());
  /** Links made by dragging while here, as "from>to", so they show and aren't made twice. */
  const [added, setAdded] = useState<Set<string>>(new Set());
  /** The dates the landscape is filtered to, and the notes of the timeline's bar under the pointer. */
  const [dates, setDates] = useState<[number, number] | null>(null);
  const [timeLit, setTimeLit] = useState<Set<number> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<string | null>(here);

  // Coming back: the open note is the selected one (it may have changed while away), and if notes
  // were added or removed meanwhile, everything is loaded again.
  const loadedFor = useRef(noteIds);
  useEffect(() => {
    if (!visible) return;
    setSelected(here);
    if (loadedFor.current !== noteIds) {
      loadedFor.current = noteIds;
      setAttempt((a) => a + 1);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);
  const [hovered, setHovered] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const [previewWidth, setPreviewWidth] = useState(storedWidth);
  const [view, setView] = useState<View>(WHOLE);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const canvas = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading", stage: "Laying out the notes", progress: 0 });
    ipc.landscape().then(
      async (data) => {
        if (cancelled) return;
        if (data.indexing) return setState({ kind: "indexing" });
        const ids = data.notes.map((n) => n.id);
        const vectors = data.notes.map((n) => n.vector);
        let laid = cachedLayout(ids);
        // A few notes added or removed since: place them among the saved layout, keeping its shape.
        const saved = laid ? null : savedLayout();
        if (!laid && saved && saved.ids.length && newShare(saved.ids, ids) <= REDRAW_AT) {
          laid = extendLayout(saved, ids, centred(vectors));
          cacheLayout(ids, laid);
        }
        if (!laid) {
          const points = await project(vectors, (progress) => !cancelled && setState({ kind: "loading", stage: "Laying out the notes", progress }));
          const topics = await findTopics(vectors, undefined, (progress) => !cancelled && setState({ kind: "loading", stage: "Finding topics", progress }));
          laid = { points, ...topics };
          cacheLayout(ids, laid);
        }
        const names = await ipc.topicWords(laid.topics.map((t) => t.members.map((i) => ids[i])), NAME_WORDS + 1).catch(() => laid!.topics.map(() => []));
        if (!cancelled) setState({ kind: "ready", notes: data.notes, laid, names });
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
    // Hidden, it measures nothing; keep the last size until it's shown again.
    const observer = new ResizeObserver(() => el.clientWidth > 0 && setSize({ w: el.clientWidth, h: el.clientHeight }));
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

  // Discoveries, worked out once the notes are laid out. Strangers compare every pair of notes
  // (a second or so), so only when asked for.
  const ready = state.kind === "ready" ? state : null;
  const vectors = useMemo(() => (ready ? centred(ready.notes.map((n) => n.vector)) : []), [ready]);
  const index = useMemo(() => new Map(ready?.notes.map((n, i) => [n.id, i]) ?? []), [ready]);
  const links = useMemo(() => {
    const set = new Set<string>();
    ready?.notes.forEach((n, i) =>
      n.links.forEach((id) => {
        const j = index.get(id);
        if (j !== undefined) set.add(`${Math.min(i, j)}-${Math.max(i, j)}`);
      }),
    );
    return set;
  }, [ready, index]);
  const times = useMemo(() => (ready ? ready.notes.map((n) => parseCreated(n.created)) : []), [ready]);
  /** Whether a note is in the dates chosen on the timeline (every note is, with none chosen). */
  const inDates = (i: number) => !dates || (times[i] !== null && times[i]! >= dates[0] && times[i]! < dates[1]);
  const linked = (a: number, b: number) => links.has(`${Math.min(a, b)}-${Math.max(a, b)}`);
  /** Each note's linked notes, either way. */
  const neighbours = useMemo(() => {
    const out: number[][] = (ready?.notes ?? []).map(() => []);
    for (const key of links) {
      const [a, b] = key.split("-").map(Number);
      out[a].push(b);
      out[b].push(a);
    }
    // Links made by dragging, here.
    for (const key of added) {
      const [a, b] = key.split(">").map((id) => index.get(id));
      if (a === undefined || b === undefined || out[a].includes(b)) continue;
      out[a].push(b);
      out[b].push(a);
    }
    return out;
  }, [ready, links, added, index]);
  const found = useMemo((): Found[] => {
    if (!ready || !kind) return [];
    const { notes, laid, names } = ready;
    const name = (t: number) => `“${(names[t] ?? []).slice(0, NAME_WORDS).join(" · ") || `topic ${t + 1}`}”`;
    const linkCount = notes.map((_, i) => notes[i].links.filter((id) => index.has(id)).length + notes.filter((m) => m.links.includes(notes[i].id)).length);
    switch (kind) {
      case "loners":
        return loners(laid.of, notes.map((n) => n.id), linkCount).map((i) => ({ notes: [i], topics: [], why: `In no topic, with ${linkCount[i] || "no"} link${linkCount[i] === 1 ? "" : "s"}` }));
      case "bridges":
        return bridges(vectors, laid.topics).map((b) => ({ notes: [b.note], topics: b.topics, why: `Between ${name(b.topics[0])} and ${name(b.topics[1])}` }));
      case "strangers":
        return strangers(vectors, linked).map((s) => ({
          notes: [s.a, s.b],
          topics: [],
          pair: [s.a, s.b],
          why: notes[s.a].title.trim().toLowerCase() === notes[s.b].title.trim().toLowerCase() ? "Same title, not linked: maybe the same note twice" : "Close in meaning, not linked",
        }));
      case "islands":
        return islands(laid.topics).map((t) => ({ notes: laid.topics[t].members, topics: [t], why: `${name(t)}: a small topic of ${laid.topics[t].members.length} notes` }));
    }
  }, [ready, kind, vectors, index, links]);
  const current = kind && found.length ? found[Math.min(step, found.length - 1)] : null;

  /** Moves the view to show `points` in the middle, zooming in to a single note. */
  const focusOn = (points: Point[]) => {
    const xs = points.map((p) => left + p.x * side);
    const ys = points.map((p) => top + p.y * side);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const k = Math.min(points.length === 1 ? Math.max(view.k, 3) : 6, (size.w * 0.6) / Math.max(x1 - x0, 1), (size.h * 0.6) / Math.max(y1 - y0, 1));
    setView({ k, x: size.w / 2 - ((x0 + x1) / 2) * k, y: size.h / 2 - ((y0 + y1) / 2) * k });
  };

  /** Shows discovery `i` of the current kind: selects its note and moves the view to it. */
  const show = (i: number, list = found) => {
    if (!ready || !list.length) return;
    const n = (i + list.length) % list.length;
    setStep(n);
    const f = list[n];
    // An island selects its most typical note; anything else, its first.
    setSelected(ready.notes[f.topics.length === 1 && !f.pair && f.notes.length > 1 ? ready.laid.topics[f.topics[0]].central : f.notes[0]].id);
    focusOn(f.notes.map((m) => ready.laid.points[m]));
  };
  // Choosing a kind shows its first discovery.
  useEffect(() => {
    if (kind && found.length) show(0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, found]);

  const choose = (k: Kind) => {
    setStep(0);
    setTabbed(null);
    setKind((current) => (current === k ? null : k));
  };

  const linkPair = () => {
    if (!ready || !current?.pair) return;
    const [a, b] = current.pair.map((i) => ready.notes[i]);
    onLinkNotes(a, b);
    setJoined((j) => new Set(j).add(`${a.id}-${b.id}`));
  };

  const shelve = () => {
    if (!selectedNote) return;
    const on = shelf.has(selectedNote.id);
    shelf.toggle(selectedNote.id);
    onSay(on ? `Took “${selectedNote.title}” off the shelf` : `Shelved “${selectedNote.title}”`);
  };


  const next = (dir: 1 | -1) => (kind ? show(step + dir) : setKind("loners"));

  /** Arrows and h j k l: the nearest note that way, moving the view if it would go off the edge. */
  const go = (dir: Direction) => {
    if (!ready) return;
    const points = ready.laid.points;
    const from = (selected ? index.get(selected) : undefined) ?? (here ? index.get(here) : undefined) ?? null;
    // With nothing selected, start from the open note, or the biggest topic's most typical note.
    const to = from === null ? (ready.laid.topics[0]?.central ?? 0) : nearestInDirection(points, from, dir, inDates);
    if (to === null || to < 0) return;
    setSelected(ready.notes[to].id);
    const at = screen(points[to]);
    const edge = 0.12;
    if (at.x < size.w * edge || at.x > size.w * (1 - edge) || at.y < size.h * edge || at.y > size.h * (1 - edge)) setView((v) => ({ ...v, x: v.x + size.w / 2 - at.x, y: v.y + size.h / 2 - at.y }));
  };

  /** Tab and ⇧Tab: the next or previous topic, biggest first, lit up and fitted in view. */
  const tab = (dir: 1 | -1) => {
    if (!ready || !ready.laid.topics.length) return;
    const count = ready.laid.topics.length;
    const t = tabbed === null ? (dir === 1 ? 0 : count - 1) : (tabbed + dir + count) % count;
    setTabbed(t);
    setKind(null);
    const topic = ready.laid.topics[t];
    setSelected(ready.notes[topic.central].id);
    focusOn(topic.members.map((m) => ready.laid.points[m]));
  };
  // The selected note becomes the open one, so the whole app follows it: the open-note dot, the
  // Map, Link, and back and forward. Once the selection settles, so arrowing past notes doesn't
  // open each one.
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;
  useEffect(() => {
    if (!visible || !selected || selected === here) return;
    const note = byId.get(selected);
    if (!note) return;
    const timer = window.setTimeout(() => selectRef.current(note), SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [visible, selected, here, byId]);

  /** Back to the editor, with the selected note open (or as it was, if none is selected or it's already open). */
  const leave = () => (selectedNote && selectedNote.id !== here ? onOpen(selectedNote) : onClose());
  if (leaveRef) leaveRef.current = leave;

  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const keys = useRef({ leave, zoom, shelve, next, go, tab, open: () => selectedNote && onOpen(selectedNote), map: () => selected && onMap(selected) });
  keys.current = { leave, zoom, shelve, next, go, tab, open: () => selectedNote && onOpen(selectedNote), map: () => selected && onMap(selected) };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Hidden, it takes no keys. Keys typed into a search box (⌘P) or an overlay are theirs, as on the Map.
      if (!visibleRef.current || (e.target as HTMLElement).closest?.("input, textarea, .overlay")) return;
      const k = keys.current;
      const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
      if (e.key === "Escape") k.leave();
      else if (plain && (e.key === "+" || e.key === "=")) k.zoom(1.5);
      else if (plain && e.key === "-") k.zoom(1 / 1.5);
      else if (plain && e.key === "0") setView(WHOLE);
      else if (plain && e.key === "Enter") k.open();
      else if (plain && e.key === "m") k.map();
      else if (plain && e.key === "S") k.shelve();
      else if (plain && (e.key === "ArrowLeft" || e.key === "h")) k.go("left");
      else if (plain && (e.key === "ArrowRight" || e.key === "l")) k.go("right");
      else if (plain && (e.key === "ArrowUp" || e.key === "k")) k.go("up");
      else if (plain && (e.key === "ArrowDown" || e.key === "j")) k.go("down");
      else if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key === "Tab") k.tab(e.shiftKey ? -1 : 1);
      else if (plain && e.key === "d") k.next(1);
      else if (plain && e.key === "D") k.next(-1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Dragging the background moves the view; a click without moving clears the selection.
  // Dragging from a dot draws a link to another dot instead (`from` is the note it started on).
  const drag = useRef<{ x: number; y: number; moved: boolean; from?: number } | null>(null);
  const dragged = useRef(false);
  /** The link being drawn: from a note to the pointer. */
  const [drawing, setDrawing] = useState<{ from: number; x: number; y: number } | null>(null);
  const pointer = (e: React.MouseEvent) => {
    const rect = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const onMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const id = nearestDot(e);
    drag.current = { x: e.clientX, y: e.clientY, moved: false, from: id ? index.get(id) : undefined };
  };
  const onMouseMove = (e: React.MouseEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    d.moved = true;
    if (d.from !== undefined) {
      setHovered(nearestDot(e));
      return setDrawing({ from: d.from, ...pointer(e) });
    }
    d.x = e.clientX;
    d.y = e.clientY;
    setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
  };
  const onMouseUp = (e: React.MouseEvent) => {
    const d = drag.current;
    if (d?.moved && d.from !== undefined && ready) {
      const id = nearestDot(e);
      const to = id ? index.get(id) : undefined;
      if (to !== undefined && to !== d.from) linkByDrag(ready.notes[d.from], ready.notes[to]);
    }
    // The click that ends a drag comes after this, and shouldn't clear the selection.
    dragged.current = !!d?.moved;
    drag.current = null;
    setDrawing(null);
  };
  const onMouseLeave = () => {
    drag.current = null;
    setDrawing(null);
  };

  const linkByDrag = (from: ipc.LandscapeNote, to: ipc.LandscapeNote) => {
    if (from.links.includes(to.id) || added.has(`${from.id}>${to.id}`)) return onSay(`“${from.title}” already links to “${to.title}”`);
    onLinkNotes(from, to);
    setAdded((a) => new Set(a).add(`${from.id}>${to.id}`));
  };
  const onWheel = (e: React.WheelEvent) => {
    const rect = canvas.current!.getBoundingClientRect();
    zoom(Math.exp(-e.deltaY * 0.002), e.clientX - rect.left, e.clientY - rect.top);
  };

  /**
   * The dot nearest the pointer, if one is within reach. Every dot gets a generous target this
   * way, and where dots crowd together the nearest one wins rather than whichever is on top.
   */
  const nearestDot = (e: React.MouseEvent): string | null => {
    if (state.kind !== "ready" || !canvas.current) return null;
    const rect = canvas.current.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    let best: string | null = null;
    let bestDistance = HIT_RADIUS;
    state.laid.points.forEach((p, i) => {
      if (!inDates(i)) return;
      const at = screen(p);
      const d = Math.hypot(at.x - px, at.y - py);
      if (d <= bestDistance) [bestDistance, best] = [d, state.notes[i].id];
    });
    return best;
  };

  const hoveredNote = hovered ? byId.get(hovered) : undefined;
  const label = hoveredNote && state.kind === "ready" ? { note: hoveredNote, at: screen(state.laid.points[state.notes.indexOf(hoveredNote)]) } : null;

  /** A topic's name, and where it goes: in the middle of its notes (the median, so strays don't pull it off). */
  const topicLabels =
    state.kind === "ready"
      ? state.laid.topics.map((t, i) => {
          const xs = t.members.map((m) => state.laid.points[m].x).sort((a, b) => a - b);
          const ys = t.members.map((m) => state.laid.points[m].y).sort((a, b) => a - b);
          const mid = (v: number[]) => v[Math.floor(v.length / 2)];
          const words = state.names[i] ?? [];
          return { i, at: screen({ x: mid(xs), y: mid(ys) }), name: words.slice(0, NAME_WORDS).join(" · ") || `topic ${i + 1}`, more: words.slice(NAME_WORDS), size: t.members.length, central: state.notes[t.central] };
        })
      : [];
  // Big topics are always named; smaller ones as you zoom in, and where they don't overlap a bigger one's name.
  const shown = placeTopicNames(
    topicLabels.filter((l) => l.size * view.k >= 14).map((l) => ({ ...l, w: l.name.length * 7 + 6 })),
    size.w,
  );

  // Zoomed in, dots get their titles where they fit: the selected and open notes first, then
  // the most linked. Topic names and the hovered note's own label come before any of them.
  const titles = (() => {
    if (state.kind !== "ready" || view.k < TITLES_AT) return [];
    const dots = state.laid.points
      .map((p, i) => ({ i, ...screen(p) }))
      .filter((d) => d.x > -150 && d.y > -10 && d.x < size.w && d.y < size.h + 10 && state.notes[d.i].id !== hovered && !current?.pair?.includes(d.i) && inDates(d.i));
    const rank = (i: number) => (state.notes[i].id === selected ? 2 : state.notes[i].id === here ? 1 : 0);
    dots.sort((a, b) => rank(b.i) - rank(a.i) || neighbours[b.i].length - neighbours[a.i].length);
    const taken = shown.map((l) => ({ x: l.at.x - 14, y: l.at.y - 14, w: l.name.length * 7 + 20, h: 18 }));
    return placeTitles(dots, (i) => short(state.notes[i].title).length * 6 + 4, taken);
  })();

  return (
    <div className="map landscape">
      <header className="pane-head">
        <span className="crumb current">
          Landscape
          {state.kind === "ready" && <span className="muted small"> · {state.notes.length} notes</span>}
        </span>
        {state.kind === "ready" && (
          <div className="discover seg" role="group" aria-label="Discoveries" title="Things worth a second look (d and ⇧D step through them)">
            {KINDS.map((k) => (
              <button key={k.id} className={kind === k.id ? "toggle on" : "toggle"} title={k.hint} aria-pressed={kind === k.id} onClick={() => choose(k.id)}>
                {k.label}
              </button>
            ))}
          </div>
        )}
        <div className="actions">
          <button className="toggle" title="See the whole vault (0)" onClick={() => setView(WHOLE)}>
            Fit
          </button>
          <button className="toggle" title="Lay the notes out again, from scratch" onClick={() => (localStorage.removeItem(CACHE), setAttempt((a) => a + 1))}>
            Redraw
          </button>
          <span className="sep" />
          <button className={help ? "toggle on" : "toggle"} title="Keyboard shortcuts" onClick={() => setHelp((h) => !h)}>
            Shortcuts
          </button>
          <button className="toggle" title="Back to the editor, with the selected note (Esc)" onClick={leave}>
            Done
          </button>
        </div>
      </header>
      {help && <Shortcuts where="landscape" onClose={() => setHelp(false)} />}
      <div className="map-body" style={{ "--preview-width": `${previewWidth}px` } as React.CSSProperties}>
        <div className="map-canvas landscape-canvas" ref={canvas} onMouseDown={onMouseDown} onMouseMove={onMouseMove} onMouseUp={onMouseUp} onMouseLeave={onMouseLeave} onWheel={onWheel}>
          {state.kind === "loading" && (
            <p className="muted small map-empty">
              {state.stage}… {Math.round(state.progress * 100)}%
            </p>
          )}
          {state.kind === "indexing" && (
            <p className="muted small map-empty">
              The notes are still being indexed. <button onClick={() => setAttempt((a) => a + 1)}>Try again</button>
            </p>
          )}
          {state.kind === "error" && <p className="error small map-empty">{state.message}</p>}
          {state.kind === "ready" && (
            <svg
              width={size.w}
              height={size.h}
              className={[lit !== null || tabbed !== null || timeLit || current?.topics.length ? "lit" : "", dates ? "dated" : "", hovered ? "pointing" : ""].join(" ")}
              onMouseMove={(e) => !drag.current?.moved && setHovered(nearestDot(e))}
              onMouseLeave={() => setHovered(null)}
              onClick={(e) => {
                if (dragged.current) return;
                // A click picks the nearest dot within reach; on empty space, it clears the selection.
                const id = nearestDot(e);
                setSelected(id);
                if (!id) setTabbed(null);
              }}
              onDoubleClick={(e) => {
                const id = nearestDot(e);
                const note = id ? byId.get(id) : undefined;
                if (note) onOpen(note);
              }}
            >
              {(() => {
                // The hovered note's links (or the selected one's), as faint lines under the dots.
                const focus = hovered ?? selected;
                const i = focus ? index.get(focus) : undefined;
                if (i === undefined) return null;
                const from = screen(state.laid.points[i]);
                return neighbours[i].map((j) => {
                  const to = screen(state.laid.points[j]);
                  return <line key={`l${j}`} className="link-line" x1={from.x} y1={from.y} x2={to.x} y2={to.y} />;
                });
              })()}
              {current?.pair &&
                (() => {
                  const [a, b] = current.pair.map((i) => screen(state.laid.points[i]));
                  const [from, to] = current.pair.map((i) => state.notes[i]);
                  const done = joined.has(`${from.id}-${to.id}`);
                  // A wide invisible line under the dashed one, so it's easy to click.
                  return (
                    <g
                      className={done ? "pair linked" : "pair"}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!done) linkPair();
                      }}
                    >
                      <title>{done ? "Linked" : `Click to link them: adds a link to “${to.title}” at the end of “${from.title}”`}</title>
                      <line className="pair-hit" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
                      <line className="pair-line" x1={a.x} y1={a.y} x2={b.x} y2={b.y} />
                    </g>
                  );
                })()}
              {state.notes.map((n, i) => {
                const { x, y } = screen(state.laid.points[i]);
                if (x < -10 || y < -10 || x > size.w + 10 || y > size.h + 10) return null;
                const topic = state.laid.of[i];
                // The biggest topics have colours of their own; the rest share a neutral ink, and loners are hollow.
                const colour = topic < 0 ? "loner" : topic < COLOURS ? `t${topic + 1}` : "other";
                const inLit = timeLit ? timeLit.has(i) : topic === lit || (lit === null && (topic === tabbed || !!current?.topics.includes(topic)));
                const inFound = !!current && current.notes.length <= 2 && current.notes.includes(i);
                const cls = ["dot", colour, inLit ? "in-lit" : "", inFound ? "found" : "", n.private ? "private" : "", n.id === here ? "here" : "", n.id === selected ? "selected" : "", n.id === hovered ? "hovered" : "", inDates(i) ? "" : "undated", shelf.has(n.id) ? "shelved" : ""].join(" ");
                return (
                  <g
                    key={n.id}
                    className={cls}
                  >
                    {(n.id === here || n.id === selected || inFound) && <circle className="halo" cx={x} cy={y} r={9} />}
                    <circle cx={x} cy={y} r={n.id === here || n.id === selected || inFound ? 5 : n.id === hovered ? 4.5 : 3.5} />
                  </g>
                );
              })}
              {titles.map((t) => (
                <text key={`n${t.i}`} className="dot-title" x={t.x} y={t.y + 11}>
                  {short(state.notes[t.i].title)}
                </text>
              ))}
              {shown.map((l) => (
                <g key={`t${l.i}`} className={`topic-label ${l.i < COLOURS ? `t${l.i + 1}` : "other"}`} onMouseEnter={() => setLit(l.i)} onMouseLeave={() => setLit((x) => (x === l.i ? null : x))}>
                  <title>{`${l.size} notes${l.more.length ? `; also ${l.more.join(", ")}` : ""}. Most typical: “${l.central?.title ?? ""}”`}</title>
                  {l.i < COLOURS && <circle cx={l.at.x - 8} cy={l.at.y - 4} r={4} />}
                  <text x={l.at.x} y={l.at.y}>
                    {l.name}
                  </text>
                </g>
              ))}
              {current?.pair &&
                current.pair.map((i) => {
                  const at = screen(state.laid.points[i]);
                  return (
                    <text key={`p${i}`} className="dot-label" x={at.x + 8} y={at.y - 8}>
                      {state.notes[i].title}
                    </text>
                  );
                })}
              {drawing &&
                (() => {
                  const from = screen(state.laid.points[drawing.from]);
                  // The end snaps to the dot it would link to.
                  const target = hovered ? index.get(hovered) : undefined;
                  const to = target !== undefined && target !== drawing.from ? screen(state.laid.points[target]) : drawing;
                  return <line className="drag-line" x1={from.x} y1={from.y} x2={to.x} y2={to.y} />;
                })()}
              {label && (
                <text className="dot-label" x={label.at.x + 8} y={label.at.y - 8}>
                  {label.note.title}
                  {label.note.private ? " 🔒" : ""}
                </text>
              )}
            </svg>
          )}
          {state.kind === "ready" && kind && (
            <div className="discovery" onMouseDown={(e) => e.stopPropagation()}>
              <button className="toggle" title="Previous (⇧D)" onClick={() => show(step - 1)} disabled={found.length < 2}>
                ‹
              </button>
              <span className="count muted small">{found.length ? `${Math.min(step, found.length - 1) + 1} of ${found.length}` : "none"}</span>
              <button className="toggle" title="Next (d)" onClick={() => show(step + 1)} disabled={found.length < 2}>
                ›
              </button>
              <span className="why">{current ? current.why : `No ${KINDS.find((k) => k.id === kind)!.label.toLowerCase()} just now`}</span>
              {current?.pair &&
                (() => {
                  const [a, b] = current.pair.map((i) => state.notes[i]);
                  const done = joined.has(`${a.id}-${b.id}`);
                  return (
                    <button className="toggle" disabled={done} title={`Add a link to “${b.title}” at the end of “${a.title}”`} onClick={linkPair}>
                      {done ? "Linked" : "Link them"}
                    </button>
                  );
                })()}
            </div>
          )}
        </div>
        <Preview
          resizer={<Resizer edge="left" width={previewWidth} min={240} max={900} reset={DEFAULT_PREVIEW} onChange={setPreviewWidth} onDone={storeWidth} />}
          note={selectedNote}
          isCentre={selectedNote?.id === here}
          shelf={shelf}
          onOpen={onOpen}
          onCentre={onMap}
          alwaysCentre
          centreLabel="Map"
          centreHint="See it on the Map, with its links and similar notes (m)"
          emptyHint="Hover a dot for its title; scroll to zoom, drag to move"
        />
      </div>
      {state.kind === "ready" && <Timeline times={times} filter={dates} onFilter={setDates} onHover={(notes) => setTimeLit(notes ? new Set(notes) : null)} />}
    </div>
  );
}

/**
 * Hidden, the Landscape doesn't re-render at all (redrawing every dot on each key in the editor
 * was felt as lag); it catches up with the latest props when it's shown again.
 */
export default memo(LandscapeView, (before, after) => !before.visible && !after.visible);
