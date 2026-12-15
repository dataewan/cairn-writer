import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import * as ipc from "./ipc";
import Sidebar from "./Sidebar";
import Suggestions from "./Suggestions";
import Editor, { type EditorApi } from "./editor/Editor";
import { canStep, emptyHistory, step, visit, type History, type Place } from "./history";
import { follow } from "./links";

const LAST_OPEN = "cairn.lastOpen";

function remembered(): ipc.Target | null {
  try {
    return JSON.parse(localStorage.getItem(LAST_OPEN) ?? "null");
  } catch {
    return null;
  }
}

export default function App() {
  const [vault, setVault] = useState<ipc.VaultInfo | null | undefined>(undefined);
  const [notes, setNotes] = useState<ipc.NoteSummary[]>([]);
  const [desks, setDesks] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [opened, setOpened] = useState<ipc.Target | null>(remembered());
  const [goto, setGoto] = useState<{ pos: number; n: number } | null>(null);
  const [history, setHistory] = useState<History>(emptyHistory);
  const historyRef = useRef(history);
  historyRef.current = history;
  const [diskVersion, setDiskVersion] = useState(0);
  const [context, setContext] = useState({ section: "", doc: "" });
  const [help, setHelp] = useState(false);
  const editor = useRef<EditorApi | null>(null);

  const notesById = useMemo(() => new Map(notes.map((n) => [n.id, n])), [notes]);
  // The editor reads notes through a ref so new notes show up without rebuilding it.
  const notesRef = useRef(notesById);
  notesRef.current = notesById;

  const refresh = useCallback(async () => {
    const info = await ipc.vaultInfo();
    setVault(info);
    if (!info) return;
    const [ns, ds] = await Promise.all([ipc.listNotes(), ipc.listDesks()]);
    setNotes(ns);
    setDesks(ds);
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
  const here = (): Place | null => (opened ? { path: opened.path, note: opened.note, pos: editor.current?.cursor() ?? 0 } : null);

  /** Shows a place without touching the history (used by back and forward). */
  const go = (place: Place) => {
    setOpened({ path: place.path, note: place.note });
    setGoto({ pos: place.pos, n: Date.now() });
    remember(place);
  };

  const show = (target: ipc.Target) => {
    if (opened?.path === target.path) return;
    const from = here();
    setHistory((h) => visit(h, from, { path: target.path, note: target.note, pos: 0 }));
    setOpened({ path: target.path, note: target.note });
    setGoto(null);
    remember(target);
  };

  const remember = (target: ipc.Target) => {
    try {
      localStorage.setItem(LAST_OPEN, JSON.stringify({ path: target.path, note: target.note }));
    } catch {
      // Remembering the open file is only a convenience.
    }
  };

  const navigate = (dir: -1 | 1) => {
    const result = step(historyRef.current, here(), dir);
    if (!result) return;
    setHistory(result.history);
    go(result.place);
  };
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  // The first file shown starts the history.
  useEffect(() => {
    if (opened && historyRef.current.index < 0) setHistory(visit(emptyHistory, null, { ...opened, pos: 0 }));
  }, [opened]);

  // ⌘[ and ⌘] outside the editor, and the mouse's back and forward buttons.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey || (e.key !== "[" && e.key !== "]")) return;
      if ((e.target as HTMLElement).closest?.(".cm-editor")) return;
      e.preventDefault();
      navigateRef.current(e.key === "[" ? -1 : 1);
    };
    const onMouse = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      navigateRef.current(e.button === 3 ? -1 : 1);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mouseup", onMouse);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mouseup", onMouse);
    };
  }, []);

  const deskPath = (name: string) => `${vault!.root.replace(/\/$/, "")}/cairn-${name}.md`;
  const openDesk = (name: string) => show({ path: deskPath(name) });
  const openNote = (note: ipc.NoteSummary) => show({ path: note.path, note: note.id });
  const openNoteById = (id: string) => {
    const note = notesById.get(id);
    if (note) openNote(note);
  };

  const createDesk = async (title: string) => {
    const name = await ipc.createDesk(title);
    setDesks(await ipc.listDesks());
    openDesk(name);
  };

  const followRef = useRef((href: string) => follow(href, openNoteById));
  followRef.current = (href: string) => follow(href, openNoteById);

  // Links in rendered Markdown (suggestions, tables) never navigate the app's window:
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

  const createNote = async (title: string) => {
    const note = await ipc.createNote(title);
    setNotes(await ipc.listNotes());
    openNote(note);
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

  if (vault === undefined) return null;
  if (vault === null) {
    return (
      <div className="welcome">
        <h1>Cairn Desk</h1>
        <p>Choose the folder that holds your notes.</p>
        <button onClick={chooseVault}>Choose folder…</button>
        {error && <p className="error">{error}</p>}
      </div>
    );
  }

  const fileName = opened?.path.split("/").pop() ?? "";
  const currentDesk = /^cairn-(.+)\.md$/.exec(fileName)?.[1] ?? null;
  const currentNote = opened?.note ? notesById.get(opened.note) : undefined;
  const title = currentDesk ?? (currentNote ? currentNote.title : fileName);

  return (
    <div className="app">
      <Sidebar
        vault={vault}
        notes={notes}
        desks={desks}
        current={currentDesk}
        onChooseDesk={openDesk}
        onCreateDesk={createDesk}
        onCreateNote={createNote}
        onChooseVault={chooseVault}
        onOpenNote={openNote}
      />
      <main className="writing">
        {error && (
          <div className="error banner" onClick={() => setError(null)}>
            {error}
          </div>
        )}
        {opened ? (
          <>
            <header className="pane-head">
              <div className="nav">
                <button className="toggle" title="Back (⌘[)" disabled={!canStep(history, -1)} onClick={() => navigate(-1)}>
                  ←
                </button>
                <button className="toggle" title="Forward (⌘])" disabled={!canStep(history, 1)} onClick={() => navigate(1)}>
                  →
                </button>
              </div>
              <span className="crumb current">
                {currentDesk ? "Desk · " : ""}
                {title}
                {currentNote?.private && " 🔒"}
              </span>
              <div className="actions">
                <button className={help ? "toggle on" : "toggle"} title="Keyboard shortcuts" onClick={() => setHelp((h) => !h)}>
                  Shortcuts
                </button>
              </div>
            </header>
            {help && (
              <dl className="help" onClick={() => setHelp(false)}>
                {SHORTCUTS.map(([keys, what]) => (
                  <div key={keys}>
                    <dt>{keys}</dt>
                    <dd>{what}</dd>
                  </div>
                ))}
              </dl>
            )}
            <Editor
              key={opened.path}
              path={opened.path}
              notes={notesRef}
              diskVersion={diskVersion}
              goto={goto}
              onFollow={(url) => followRef.current(url)}
              onContext={(section, doc) => setContext({ section, doc })}
              onJump={(from, to) => opened && setHistory((h) => visit(h, { ...opened, pos: from }, { ...opened, pos: to }))}
              onBack={() => navigate(-1)}
              onForward={() => navigate(1)}
              api={editor}
            />
          </>
        ) : (
          <div className="empty">
            <p>Open a desk or a note on the left, or make a new desk with +.</p>
          </div>
        )}
      </main>
      {opened && <Suggestions section={context.section} doc={context.doc} current={opened.note} editor={editor} onOpen={openNote} />}
    </div>
  );
}

const SHORTCUTS: [string, string][] = [
  ["⌘B  ⌘I  ⌘E", "bold, italic, code"],
  ["⌘1 … ⌘6  ⌘0", "heading level 1–6, or plain text"],
  ["⌘K  or  [[", "link a note"],
  ["click a link", "open it: notes here, web links in your browser"],
  ["arrow into a link", "edit it (⌘-click always opens)"],
  ["⌥↑  ⌥↓", "move paragraph or list item; on a heading, its whole section"],
  ["⌥⇧↑  ⌥⇧↓", "move section, with its subsections"],
  ["⌘.", "collapse or expand this section"],
  ["⌘⇧.", "collapse everything to headings, or expand all"],
  ["⌘[  ⌘]", "back and forward to where you were"],
  ["⌘S", "save (it also saves as you type)"],
];
