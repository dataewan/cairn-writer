import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import * as ipc from "./ipc";
import { setVaultRoot } from "./images";
import AskClaude from "./AskClaude";
import { useAsks, type AskJob } from "./asks";
import { useShelf } from "./shelf";
import ShelfView from "./views/ShelfView";
import NewNote from "./NewNote";
import { useCaptures } from "./captures";
import CaptureView from "./views/CaptureView";
import { formatNoteTime, noteTime } from "./dates";
import Shortcuts from "./Shortcuts";
import QuickOpen, { type Openable } from "./QuickOpen";
import Resizer from "./Resizer";
import Editor, { type EditorApi } from "./editor/Editor";
import type { Mode } from "./editor/modal";
import type { Unit } from "./editor/units";
import type { HeadingItem } from "./editor/actions";
import { canStep, emptyHistory, step, visit, type History, type Place } from "./history";
import { follow } from "./links";
import { linkedIds, sectionQuery, useRelated } from "./related";
import MapView from "./map/MapView";
import LandscapeView from "./landscape/LandscapeView";
import ReaderView from "./reader/ReaderView";
import { appendLink } from "./map/append";
import type { Centre } from "./map/trail";
import ActivityBar, { LANDSCAPE_KEY, MAP_KEY, READER_KEY, VIEWS, type View } from "./views/ActivityBar";
import DraftsView, { type Recent } from "./views/DraftsView";
import OutlineView from "./views/OutlineView";

const LAST_OPEN = "cairn.lastOpen";
const LAST_VIEW = "cairn.view";
const RECENT_SHOWN = 12;
const PANEL_WIDTH = "cairn.panelWidth";
const GRAMMAR = "cairn.grammar";
const MODAL = "cairn.modal";

function stored<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key);
    return value === null ? fallback : JSON.parse(value);
  } catch {
    return fallback;
  }
}

function store(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Remembering is only a convenience.
  }
}

/**
 * The remembered side-panel view. A view that no longer exists (e.g. from before a rename) falls
 * back to Drafts; `allowHidden` keeps a remembered "panel hidden".
 */
function storedView(allowHidden: boolean): View | null {
  const v = stored<View | null>(LAST_VIEW, "drafts");
  if (v === null) return allowHidden ? null : "drafts";
  return VIEWS.some((x) => x.id === v) ? v : "drafts";
}

const draftName = (path: string) => /(?:^|\/)cairn-(.+)\.md$/.exec(path)?.[1] ?? null;

/** `next`, unless it's the same as `before`, when `before` itself (so React skips the update). */
function unchanged<T>(before: T, next: T): T {
  return JSON.stringify(before) === JSON.stringify(next) ? before : next;
}

export default function App() {
  const [vault, setVault] = useState<ipc.VaultInfo | null | undefined>(undefined);
  const [notes, setNotes] = useState<ipc.NoteSummary[]>([]);
  const [drafts, setDrafts] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<ipc.Target | null>(stored(LAST_OPEN, null));
  const [view, setView] = useState<View | null>(() => storedView(true));
  const [quickOpen, setQuickOpen] = useState(false);
  const [goto, setGoto] = useState<{ pos?: number; heading?: string; unit?: Unit | null; n: number } | null>(null);
  const [history, setHistory] = useState<History>(emptyHistory);
  const historyRef = useRef(history);
  historyRef.current = history;
  const [diskVersion, setDiskVersion] = useState(0);
  const [context, setContext] = useState({ section: "", doc: "", line: 1 });
  const [help, setHelp] = useState(false);
  const [grammarCheck, setGrammarCheck] = useState<boolean>(stored(GRAMMAR, true));
  const [modalEditing, setModalEditing] = useState<boolean>(stored(MODAL, false));
  const [mode, setMode] = useState<Mode | null>(null);
  const [askTrigger, setAskTrigger] = useState(0);
  const editor = useRef<EditorApi | null>(null);
  const asks = useAsks();
  const shelf = useShelf();
  const captures = useCaptures();
  const [askSelected, setAskSelected] = useState<string | null>(null);
  /** The new-note prompt: ⌘N makes and opens a note, ⌘⇧N links it at the cursor (with the selection). */
  const [newNote, setNewNote] = useState<{
    mode: "link" | "open";
    selection: string;
    /** From modal editing's Space n: what to suggest, and what to do once the note exists. */
    from?: { title: string; body?: string; hint: string; done: (title: string, id: string) => void };
  } | null>(null);
  /** Modal editing's Space l: picking a note to link to. */
  const [pickNote, setPickNote] = useState<((note: ipc.NoteSummary) => void) | null>(null);
  const [pickHeading, setPickHeading] = useState<{ headings: HeadingItem[]; placeholder: string; done: (h: HeadingItem) => void } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [panelWidth, setPanelWidth] = useState<number>(stored(PANEL_WIDTH, 300));
  /** Where the Map started, while it's showing in place of the editor. */
  const [map, setMap] = useState<Centre | null>(null);
  const [landscape, setLandscape] = useState(false);
  /** The Landscape, once opened, stays loaded (hidden) so it comes back at once, as it was left. */
  const [landscapeLoaded, setLandscapeLoaded] = useState(false);
  useEffect(() => {
    if (landscape) setLandscapeLoaded(true);
  }, [landscape]);
  const [reader, setReader] = useState(false);
  /** The Reader, once opened, stays loaded (hidden), so you come back to where you were. */
  const [readerLoaded, setReaderLoaded] = useState(false);
  useEffect(() => {
    if (reader) setReaderLoaded(true);
  }, [reader]);
  /** The Map, the Landscape or the Reader has the editor area: the panel and editor hide meanwhile. */
  const away = !!map || landscape || reader;
  // The Reader's feeds are fetched every 30 minutes while the app runs (and on opening it).
  useEffect(() => {
    const timer = window.setInterval(() => ipc.readerRefresh().catch(() => {}), 30 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, []);

  const notesById = useMemo(() => new Map(notes.map((n) => [n.id, n])), [notes]);
  // The editor reads notes through a ref so new notes show up without rebuilding it.
  const notesRef = useRef(notesById);
  notesRef.current = notesById;
  const related = useRelated(context.section, context.doc, opened?.note);

  const refresh = useCallback(async () => {
    const info = await ipc.vaultInfo();
    if (info) setVaultRoot(info.root);
    setVault((v) => unchanged(v, info));
    if (!info) return;
    const [ns, ds] = await Promise.all([ipc.listNotes(), ipc.listDrafts()]);
    // A save changes nothing listed most of the time; keeping the same lists saves re-rendering everything.
    setNotes((n) => unchanged(n, ns));
    setDrafts((d) => unchanged(d, ds));
  }, []);

  useEffect(() => {
    refresh();
    const unlisten = ipc.onVaultChanged(() => {
      setDiskVersion((v) => v + 1);
      refresh();
    });
    return () => {
      unlisten.then((f) => f());
    };
  }, [refresh]);

  /** Where you are now: the open file and the cursor in it. */
  const here = (): Place | null => (opened ? { path: opened.path, note: opened.note, pos: editor.current?.cursor() ?? 0, unit: editor.current?.unit() } : null);

  /** Shows a place without touching the history (used by back and forward). */
  const go = (place: Place) => {
    setOpened({ path: place.path, note: place.note });
    setGoto({ pos: place.pos, unit: place.unit, n: Date.now() });
    store(LAST_OPEN, { path: place.path, note: place.note });
  };

  /** Opens a note or draft. `stay` keeps the Landscape showing, with the note open behind it. */
  const show = (target: ipc.Target, stay = false) => {
    // Opening anything (⌘P, a panel, a link) leaves the Map and the Landscape.
    if (!stay) {
      setMap(null);
      setLandscape(false);
      setReader(false);
    }
    if (opened?.path === target.path) return;
    const from = here();
    setHistory((h) => visit(h, from, { path: target.path, note: target.note, pos: 0 }));
    setOpened({ path: target.path, note: target.note });
    setGoto(null);
    store(LAST_OPEN, { path: target.path, note: target.note });
  };

  /** Opens an ask's document at the section it was about. */
  const gotoAsk = (job: AskJob) => {
    const note = notesByPath.get(job.path);
    show({ path: job.path, note: note?.id });
    setGoto({ heading: job.heading, n: Date.now() });
  };

  const navigate = (dir: -1 | 1) => {
    const result = step(historyRef.current, here(), dir);
    if (!result) return;
    setHistory(result.history);
    go(result.place);
  };

  /**
   * Clicking the open view's icon hides the panel; any other icon switches to it. From the Map,
   * any icon goes back to the editor with that view.
   */
  const chooseView = (v: View) => {
    if (away) return showView(v);
    setView((current) => {
      const next = current === v ? null : v;
      if (next) store(LAST_VIEW, next);
      return next;
    });
  };
  const togglePanel = () => setView((current) => (current ? null : storedView(false)));
  const showView = (v: View) => {
    setMap(null);
    setLandscape(false);
    setReader(false);
    setView(v);
    store(LAST_VIEW, v);
  };

  // The first file shown starts the history.
  useEffect(() => {
    if (opened && historyRef.current.index < 0) setHistory(visit(emptyHistory, null, { ...opened, pos: 0 }));
  }, [opened]);

  /** Brief confirmation at the bottom of the editor. */
  const say = (text: string) => {
    setToast(text);
    window.setTimeout(() => setToast((t) => (t === text ? null : t)), 2000);
  };

  /** ⌘⇧S: shelve the open note, or (in a draft) the note linked at the cursor. */
  const shelveHere = () => {
    const id = (opened?.note && !draftName(opened.path) ? opened.note : null) ?? editor.current?.linkAtCursor() ?? null;
    const note = id ? notesById.get(id) : undefined;
    if (!note) return say("Put the cursor on a link to a note to shelve it");
    shelf.add(note.id);
    say(`Shelved “${note.title}”`);
  };

  /** Shows the Map around the open note, or the open draft's section; or goes back to the editor. */
  const toggleMap = () => {
    if (map) return setMap(null);
    if (!opened) return say("Open a note or draft to see its map");
    setLandscape(false);
    setReader(false);
    const draft = draftName(opened.path);
    if (opened.note && !draft) setMap({ kind: "note", id: opened.note });
    else setMap({ kind: "draft", title: draft ?? opened.path, text: sectionQuery(context.section, context.doc), links: linkedIds(context.doc) });
  };

  /** Shows the Landscape of the whole vault, or goes back to the editor. */
  /** How the Landscape is left: it sets this, so leaving opens the note selected there. */
  const leaveLandscape = useRef(() => setLandscape(false));
  const toggleLandscape = () => {
    if (landscape) return leaveLandscape.current();
    setMap(null);
    setReader(false);
    setLandscape(true);
  };
  /** Shows the Reader, or goes back to the editor. */
  const toggleReader = () => {
    setMap(null);
    setLandscape(false);
    setReader((r) => !r);
  };

  const keys = useRef({ navigate, togglePanel, showView, shelveHere, toggleMap, toggleLandscape, toggleReader });
  keys.current = { navigate, togglePanel, showView, shelveHere, toggleMap, toggleLandscape, toggleReader };

  // App-wide shortcuts. The editor lets these through (it handles ⌘[ and ⌘] itself).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const k = keys.current;
      // ⌃⌥ and a number picks a view. Not ⌘ (⌘1–⌘6 are headings, ⌘⇧3–5 are screenshots) and not
      // plain ⌃ (macOS uses ⌃1… to switch desktops). Matched on the key's code, because ⌥
      // turns digits into symbols.
      const view = e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey ? VIEWS.find((v) => e.code === `Digit${v.key}`) : undefined;
      if (view) {
        k.showView(view.id);
        e.preventDefault();
        return;
      }
      if (e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey && e.code === `Digit${MAP_KEY}`) {
        k.toggleMap();
        e.preventDefault();
        return;
      }
      if (e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey && e.code === `Digit${READER_KEY}`) {
        k.toggleReader();
        e.preventDefault();
        return;
      }
      if (e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey && e.code === `Digit${LANDSCAPE_KEY}`) {
        k.toggleLandscape();
        e.preventDefault();
        return;
      }
      if (!e.metaKey) return;
      if (e.shiftKey && e.key.toLowerCase() === "k") {
        k.showView("ask");
        setAskTrigger(Date.now());
      } else if (e.shiftKey && e.key.toLowerCase() === "n") {
        if (editor.current) setNewNote({ mode: "link", selection: editor.current.selection() });
      } else if (e.shiftKey && e.key.toLowerCase() === "s") {
        k.shelveHere();
      } else if (!e.shiftKey && e.key.toLowerCase() === "n") {
        setNewNote({ mode: "open", selection: "" });
      } else if (!e.shiftKey && e.key.toLowerCase() === "p") {
        setQuickOpen(true);
      } else if (e.key === "\\") {
        k.togglePanel();
      } else if ((e.key === "[" || e.key === "]") && !(e.target as HTMLElement).closest?.(".cm-editor")) {
        k.navigate(e.key === "[" ? -1 : 1);
      } else {
        return;
      }
      e.preventDefault();
    };
    const onMouse = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      keys.current.navigate(e.button === 3 ? -1 : 1);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mouseup", onMouse);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mouseup", onMouse);
    };
  }, []);

  const root = vault ? vault.root.replace(/\/$/, "") : "";
  const draftPath = (name: string) => `${root}/cairn-${name}.md`;
  const openDraft = (name: string) => show({ path: draftPath(name) });
  const openNote = (note: ipc.NoteSummary) => show({ path: note.path, note: note.id });
  const openNoteById = (id: string) => {
    const note = notesById.get(id);
    if (note) openNote(note);
  };
  /** Which notes there are: the Landscape lays itself out again when this changes, not on every save. */
  const noteIds = useMemo(() => notes.map((n) => n.id).sort().join("\n"), [notes]);
  const notesByPath = useMemo(() => new Map(notes.map((n) => [n.path, n])), [notes]);
  const openPath = (path: string) => show({ path, note: notesByPath.get(path)?.id });
  const linkNote = (note: ipc.NoteSummary) => editor.current?.insertLink(note.id, note.title);

  const followRef = useRef((href: string) => follow(href, openNoteById));
  followRef.current = (href: string) => follow(href, openNoteById);

  // Links in rendered Markdown (panels, tables) never navigate the app's window:
  // notes open in the editor, web links in the browser, anything else does nothing.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement).closest?.("a[href]");
      if (!a) return;
      e.preventDefault();
      followRef.current(a.getAttribute("href") ?? "");
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  /** ⌘⇧N: makes a note and links it where the cursor is, replacing any selection. */
  const createLinkedNote = async (title: string, body?: string) => {
    const note = await ipc.createNote(title, body);
    setNotes(await ipc.listNotes());
    editor.current?.insert(`[${title.trim()}](./${note.id}.md)`);
    say(`Made “${title}”`);
  };

  /** Space n in modal editing: makes the note, then the editor links it in place. */
  const createNoteFrom = async (title: string, body?: string) => {
    const note = await ipc.createNote(title, body);
    setNotes(await ipc.listNotes());
    newNote?.from?.done(title, note.id);
    say(`Made “${title}”`);
  };

  /** n in the Reader: a note for an article (its title, a link to it, its highlights as quotes, and TODO), unless one has the link already. */
  const noteForArticle = async ({ title, link, quotes }: { title: string; link: string; quotes: string }) => {
    try {
      const have = await ipc.noteWithUrl(link);
      // The note is opened behind the Reader, so it's there when you leave; you stay reading.
      if (have) {
        show({ path: have.path, note: have.id }, true);
        return say(`Already a note: “${have.title}” (open behind the Reader)`);
      }
      // Brackets in the title, or spaces and brackets in the address, mustn't break the link.
      const text = title.replace(/[[\]]/g, "\\$&");
      const href = /[\s()]/.test(link) ? `<${link}>` : link;
      const note = await ipc.createNote(title, `# ${title}\n\n[${text}](${href})\n\n${quotes ? `${quotes}\n\n` : ""}TODO\n`);
      setNotes(await ipc.listNotes());
      show({ path: note.path, note: note.id }, true);
      say(`Made “${title}” (open behind the Reader)`);
    } catch (e) {
      say(`Couldn't make the note: ${e}`);
    }
  };

  const createNote = async (title: string) => {
    const note = await ipc.createNote(title);
    setNotes(await ipc.listNotes());
    openNote(note);
  };

  const createDraft = async (title: string) => {
    const name = await ipc.createDraft(title);
    setDrafts(await ipc.listDrafts());
    openDraft(name);
  };

  const chooseVault = async () => {
    const dir = await open({ directory: true, title: "Choose your notes folder" });
    if (typeof dir !== "string") return;
    try {
      await ipc.setVault(dir);
      setError(null);
      setOpened(null);
      await refresh();
    } catch (e) {
      setError(String(e));
    }
  };

  const titleOf = (path: string) => draftName(path) ?? notesByPath.get(path)?.title ?? path.split("/").pop() ?? path;
  const recent: Recent[] = [];
  for (const e of [...history.entries].reverse()) {
    if (recent.length >= RECENT_SHOWN) break;
    if (e.path !== opened?.path && !recent.some((r) => r.path === e.path)) recent.push({ path: e.path, title: titleOf(e.path), draft: !!draftName(e.path) });
  }
  const openables: Openable[] = useMemo(
    () => [...drafts.map((d) => ({ path: `${root}/cairn-${d}.md`, title: d, draft: d })), ...[...notes].reverse().map((n) => ({ path: n.path, title: n.title, note: n }))],
    [drafts, notes, root],
  );

  if (vault === undefined) return null;
  if (vault === null) {
    return (
      <div className="welcome">
        <h1>Cairn Writer</h1>
        <p>Choose the folder that holds your notes.</p>
        <button onClick={chooseVault}>Choose folder…</button>
        {error && <p className="error">{error}</p>}
      </div>
    );
  }

  const currentDraft = opened ? draftName(opened.path) : null;
  const currentNote = opened?.note ? notesById.get(opened.note) : undefined;
  const created = currentNote && !currentDraft ? noteTime(currentNote.id) : null;
  const viewLabel = VIEWS.find((v) => v.id === view)?.label;

  return (
    <div className={view && !away ? "app with-panel" : "app"} style={{ "--panel-width": `${panelWidth}px` } as React.CSSProperties}>
      <ActivityBar
        active={away ? null : view}
        busy={[
          ...(asks.jobs.some((j) => j.status === "running") ? (["ask"] as View[]) : []),
          ...(captures.captures.some((c) => c.status === "running" || c.status === "ready") ? (["capture"] as View[]) : []),
        ]}
        onChoose={chooseView}
        map={!!map}
        onMap={toggleMap}
        landscape={landscape}
        onLandscape={toggleLandscape}
        reader={reader}
        onReader={toggleReader}
        onQuickOpen={() => setQuickOpen(true)}
      />
      {/* The Map is a mode of its own: the panel hides while it shows, and comes back after. */}
      {view && !away && (
        <aside className="panel">
          <Resizer edge="right" width={panelWidth} reset={300} onChange={setPanelWidth} onDone={(w) => store(PANEL_WIDTH, w)} />
          <header className="panel-head">
            <h2>{viewLabel}</h2>
            <button className="close" title="Hide panel (⌘\)" aria-label="Hide panel" onClick={() => chooseView(view)}>
              ×
            </button>
          </header>
          {view === "drafts" && (
            <DraftsView
              vault={vault}
              drafts={drafts}
              current={currentDraft}
              recent={recent}
              onOpenDraft={openDraft}
              onOpenPath={openPath}
              onCreateDraft={createDraft}
              onCreateNote={createNote}
              onChooseVault={chooseVault}
            />
          )}
          {view === "outline" && (
            <OutlineView doc={context.doc} line={context.line} onGoto={(line) => editor.current?.gotoLine(line)} onMove={(line, steps) => editor.current?.moveSection(line, steps)} />
          )}
          {view === "capture" && <CaptureView captures={captures} notes={notesById} onOpen={openNote} />}
          {view === "shelf" && (
            <ShelfView
              shelf={shelf}
              notes={notesById}
              asks={asks}
              editor={editor}
              path={opened?.path ?? null}
              docTitle={opened ? titleOf(opened.path) : ""}
              onOpen={openNote}
              onLink={linkNote}
            />
          )}
          {view === "ask" && (
            <div className="view">
              <AskClaude
                section={context.section}
                doc={context.doc}
                path={opened?.path ?? null}
                docTitle={opened ? titleOf(opened.path) : ""}
                asks={asks}
                shelf={shelf}
                selected={askSelected}
                onSelect={setAskSelected}
                onGoto={gotoAsk}
                related={related.kind === "ready" ? related.items.map((s) => s.id) : []}
                notes={notesById}
                editor={editor}
                trigger={askTrigger}
                onOpen={openNote}
              />
            </div>
          )}
        </aside>
      )}
      {map && (
        <main className="writing">
          <MapView
            start={map}
            notes={notesById}
            shelf={shelf}
            onOpen={(note) => {
              setMap(null);
              openNote(note);
            }}
            onClose={() => setMap(null)}
            onLinkInEditor={linkNote}
            onRewriteEditor={(f) => editor.current?.rewriteEnd(f)}
            onSay={say}
          />
        </main>
      )}
      {/* Hidden rather than closed while the Map shows, so the editor comes back as it was. */}
      {readerLoaded && (
        <main className="writing" style={reader ? undefined : { display: "none" }}>
          <ReaderView visible={reader} onClose={() => setReader(false)} onSay={say} onNewNote={noteForArticle} onCapture={captures.capture} />
        </main>
      )}
      {landscapeLoaded && (
        <main className="writing" style={landscape ? undefined : { display: "none" }}>
          <LandscapeView
            visible={landscape}
            noteIds={noteIds}
            here={opened && !draftName(opened.path) ? (opened.note ?? null) : null}
            shelf={shelf}
            onOpen={(note) => {
              setLandscape(false);
              openNote(note);
            }}
            onMap={(id) => {
              setLandscape(false);
              setMap({ kind: "note", id });
            }}
            onLinkNotes={async (from, to) => {
              // The note open in the editor is changed there, so nothing it holds is lost.
              if (opened?.note === from.id && !draftName(opened.path)) editor.current?.rewriteEnd((doc) => appendLink(doc, to.id, to.title));
              else {
                try {
                  const text = await ipc.readFile(from.path);
                  await ipc.writeFile(from.path, appendLink(text, to.id, to.title), text);
                } catch (e) {
                  return say(`Couldn't link: ${e}`);
                }
              }
              say(`Added a link to “${to.title}” at the end of “${from.title}”`);
            }}
            onClose={() => setLandscape(false)}
            leaveRef={leaveLandscape}
            onSelect={(note) => show({ path: note.path, note: note.id }, true)}
            onSay={say}
          />
        </main>
      )}
      <main className="writing" style={away ? { display: "none" } : undefined}>
        {error && (
          <div className="error banner" onClick={() => setError(null)}>
            {error}
          </div>
        )}
        {opened ? (
          <>
            <header className="pane-head">
              <div className="nav">
                <button className="toggle" title="Back (⌘[)" aria-label="Back" disabled={!canStep(history, -1)} onClick={() => navigate(-1)}>
                  ←
                </button>
                <button className="toggle" title="Forward (⌘])" aria-label="Forward" disabled={!canStep(history, 1)} onClick={() => navigate(1)}>
                  →
                </button>
              </div>
              <span className="crumb current">
                {currentDraft ? "Draft · " : ""}
                {titleOf(opened.path)}
                {currentNote?.private && " 🔒"}
                {created && <span className="created">{formatNoteTime(created)}</span>}
                <span className="filename" title="Filename">
                  {opened.path.split("/").pop()}
                </span>
              </span>
              <div className="actions">
                {currentNote && !currentDraft && (
                  <button className={shelf.has(currentNote.id) ? "toggle on" : "toggle"} title="Shelve this note (⌘⇧S)" onClick={() => shelf.toggle(currentNote.id)}>
                    {shelf.has(currentNote.id) ? "On the shelf" : "Shelve"}
                  </button>
                )}
                <button
                  className={modalEditing ? "toggle on" : "toggle"}
                  title={modalEditing ? "Modal editing is on (its mode shows beside Saved): normal mode selects and acts, i types, Esc comes back. Click to turn it off" : "Modal editing, Helix-style: select blocks and sections, then act"}
                  aria-pressed={modalEditing}
                  onClick={() =>
                    setModalEditing((m) => {
                      store(MODAL, !m);
                      return !m;
                    })
                  }
                >
                  Modal
                </button>
                <button
                  className={grammarCheck ? "toggle on" : "toggle"}
                  title="Check grammar and style with Harper, on this machine (spelling is always checked)"
                  aria-pressed={grammarCheck}
                  onClick={() =>
                    setGrammarCheck((g) => {
                      store(GRAMMAR, !g);
                      return !g;
                    })
                  }
                >
                  Grammar
                </button>
                <button className={help ? "toggle on" : "toggle"} title="Keyboard shortcuts" onClick={() => setHelp((h) => !h)}>
                  Shortcuts
                </button>
              </div>
            </header>
            {help && (
              <Shortcuts where={!modalEditing ? "writing" : mode === "insert" ? "insert" : "normal"} onClose={() => setHelp(false)} />
            )}
            <Editor
              key={opened.path}
              path={opened.path}
              notes={notesRef}
              diskVersion={diskVersion}
              goto={goto}
              grammarCheck={grammarCheck}
              modalEditing={modalEditing}
              onMode={setMode}
              mode={mode}
              modalHost={{
                newNote: (from) => setNewNote({ mode: "link", selection: "", from }),
                pickNote: (done) => setPickNote(() => done),
                pickHeading: (headings, placeholder, done) => setPickHeading({ headings, placeholder, done }),
                openMap: () => keys.current.toggleMap(),
              }}
              onFollow={(url) => followRef.current(url)}
              onShelve={(id) => {
                shelf.add(id);
                say(`Shelved “${notesById.get(id)?.title ?? id}”`);
              }}
              onContext={(section, doc, line) => setContext({ section, doc, line })}
              onJump={(from, to, fromUnit, toUnit) => opened && setHistory((h) => visit(h, { ...opened, pos: from, unit: fromUnit }, { ...opened, pos: to, unit: toUnit }))}
              onBack={() => navigate(-1)}
              onForward={() => navigate(1)}
              api={editor}
            />
          </>
        ) : (
          <div className="empty">
            <p>Press ⌘P to open a note or draft, or make a new draft in the Drafts panel (⌃⌥1).</p>
          </div>
        )}
      </main>
      {toast && <div className="toast">{toast}</div>}
      {newNote !== null && (
        <NewNote
          mode={newNote.mode}
          selection={newNote.selection}
          suggested={newNote.from}
          onCreate={newNote.from ? createNoteFrom : newNote.mode === "link" ? createLinkedNote : createNote}
          onClose={() => {
            setNewNote(null);
            editor.current?.focus();
          }}
        />
      )}
      {pickNote && (
        <QuickOpen
          items={openables.filter((o) => o.note)}
          placeholder="Link to a note"
          onOpen={(item) => item.note && pickNote(item.note)}
          onClose={() => {
            setPickNote(null);
            editor.current?.focus();
          }}
        />
      )}
      {pickHeading && (
        <QuickOpen
          items={pickHeading.headings.map((h) => ({ path: String(h.from), title: h.title || "(untitled)", depth: h.depth }))}
          placeholder={pickHeading.placeholder}
          textSearch={false}
          onOpen={(item) => {
            const h = pickHeading.headings.find((x) => String(x.from) === item.path);
            // Close first, so the editor has focus back when the move or jump happens.
            setPickHeading(null);
            editor.current?.focus();
            if (h) pickHeading.done(h);
          }}
          onClose={() => {
            setPickHeading(null);
            editor.current?.focus();
          }}
        />
      )}
      {quickOpen && <QuickOpen items={openables} onOpen={(item) => (item.note ? openNote(item.note) : show({ path: item.path }))} onClose={() => setQuickOpen(false)} />}
    </div>
  );
}
