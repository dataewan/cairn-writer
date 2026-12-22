import { useEffect, useRef, useState } from "react";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { foldGutter, foldKeymap, HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap, placeholder } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import * as ipc from "../ipc";
import { moveSectionSteps, writingKeymap } from "./commands";
import { linkCompletion, type NotesRef } from "./extensions";
import { linkClicks, livePreview } from "./livePreview";
import { tables } from "./tables";
import { csvPaste } from "./csvPaste";
import { listNumbers } from "./listNumbers";
import { grammar } from "./grammar";
import { noteLinkAtCursor, peeks, togglePeekAtCursor } from "./peek";
import { ownSectionText } from "./structure";
import { modal, modalState, modeOf, selectRange, unitOf, type Mode, type ModalHost } from "./modal";
import type { Unit } from "./units";

/** What the suggestions panel can do to the open document. */
export type EditorApi = {
  /** Where the cursor is, for the back/forward history. */
  cursor: () => number | null;
  /** The unit selected in modal editing, for the back/forward history. */
  unit: () => Unit | null;
  /** The selected text, or "" if nothing is selected. */
  selection: () => string;
  /** The note linked where the cursor is, if any. */
  linkAtCursor: () => string | null;
  insertLink: (id: string, title: string) => void;
  insert: (text: string) => void;
  /** Rewrites the document with `f`, changing only the part that differs at the end (the cursor stays put). */
  rewriteEnd: (f: (doc: string) => string) => void;
  /** Puts the cursor at the start of a 1-based line and scrolls to it. */
  gotoLine: (line: number) => void;
  focus: () => void;
  /** Moves the section headed at a 1-based line past `steps` sibling sections. */
  moveSection: (line: number, steps: number) => void;
};

const SAVE_AFTER_MS = 500;
/** How long after a key or cursor move the app hears the document and section. */
const CONTEXT_AFTER_MS = 150;

export const highlight = HighlightStyle.define([
  { tag: [tags.heading1, tags.heading2, tags.heading3, tags.heading4, tags.heading5, tags.heading6], fontWeight: "700" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strong, fontWeight: "700" },
  { tag: tags.link, color: "var(--accent)" },
  { tag: tags.url, color: "var(--muted)" },
  { tag: [tags.processingInstruction, tags.meta, tags.comment], color: "var(--muted)" },
  { tag: tags.monospace, fontFamily: "ui-monospace, Menlo, monospace", fontSize: "0.9em" },
]);

type Status = "saved" | "unsaved" | "conflict";

type Props = {
  path: string;
  notes: NotesRef;
  /** Bumped whenever files change on disk. */
  diskVersion: number;
  /** Move the cursor to a position, or to the heading with this text; `n` changes to repeat a jump. */
  goto: { pos?: number; heading?: string; unit?: Unit | null; n: number } | null;
  /** The cursor jumped a long way (10+ lines) in one move, e.g. a click or a search. */
  onJump: (from: number, to: number, fromUnit: Unit | null, toUnit: Unit | null) => void;
  onBack: () => void;
  onForward: () => void;
  /** Check grammar and style with Harper (spelling is always checked by macOS). */
  grammarCheck: boolean;
  /** Helix-style modal editing: normal mode to select and act, insert mode to type. */
  modalEditing: boolean;
  /** The current mode, or null when modal editing is off. */
  onMode: (mode: Mode | null) => void;
  /** The mode to show beside "Saved", while modal editing is on. */
  mode?: Mode | null;
  /** What modal editing's Space commands ask of the app: new notes, picking a note, the Map. */
  modalHost: Pick<ModalHost, "newNote" | "pickNote" | "pickHeading" | "openMap">;
  /** Put a note on the shelf. */
  onShelve: (id: string) => void;
  /** Follow a link's destination; returns false if it isn't one the app can open. */
  onFollow: (url: string) => boolean;
  /** The text of the section around the cursor, the whole document, and the cursor's 1-based line. */
  onContext: (section: string, doc: string, line: number) => void;
  api: React.RefObject<EditorApi | null>;
};

export default function Editor({ path, notes, diskVersion, goto, grammarCheck, modalEditing, onMode, mode, modalHost, onFollow, onShelve, onContext, onJump, onBack, onForward, api }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  // What the file held when we last read or saved it; saving checks the disk still matches.
  const base = useRef<string | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const [status, setStatus] = useState<Status>("saved");
  const [error, setError] = useState<string | null>(null);
  // Grammar checking can be switched on and off without rebuilding the editor.
  const grammarSlot = useRef(new Compartment());
  const grammarOn = useRef(grammarCheck);
  grammarOn.current = grammarCheck;
  const modalSlot = useRef(new Compartment());
  const modalOn = useRef(modalEditing);
  modalOn.current = modalEditing;
  const modeRef = useRef(onMode);
  modeRef.current = onMode;
  const modalHostRef = useRef<ModalHost>(null!);
  modalHostRef.current = { ...modalHost, follow: (href) => followRef.current(href), shelve: (id) => shelveRef.current(id) };
  const modalExtension = useRef(modal((m) => modeRef.current(m), modalHostRef));
  const followRef = useRef(onFollow);
  followRef.current = onFollow;
  const shelveRef = useRef(onShelve);
  shelveRef.current = onShelve;
  const context = useRef(onContext);
  context.current = onContext;
  const reportContext = (state: EditorState) => {
    const doc = state.doc.toString();
    const line = state.doc.lineAt(state.selection.main.head).number;
    const section = ownSectionText(doc.split("\n"), line - 1);
    // Unchanged (a cursor move within the same line, say): nothing to tell the app.
    const last = reported.current;
    if (last && last.line === line && last.section === section && last.doc === doc) return;
    reported.current = { section, doc, line };
    context.current(section, doc, line);
  };
  /**
   * The app hears about the document and section a moment after typing, not on every key: telling
   * it re-renders the whole app (panels, Outline), which is felt as lag between key and letter.
   */
  const reported = useRef<{ section: string; doc: string; line: number } | null>(null);
  const contextTimer = useRef<number | undefined>(undefined);
  const reportSoon = () => {
    window.clearTimeout(contextTimer.current);
    contextTimer.current = window.setTimeout(() => view.current && reportContext(view.current.state), CONTEXT_AFTER_MS);
  };
  const pendingGoto = useRef(goto);
  pendingGoto.current = goto;
  const nav = useRef({ onJump, onBack, onForward });
  nav.current = { onJump, onBack, onForward };

  /** Jumps to a position, or to a heading found by its text (so it works after the section moves). */
  const jumpTo = (target: { pos?: number; heading?: string; unit?: Unit | null }) => {
    const v = view.current;
    if (!v) return;
    // Back and forward in modal editing select the same unit again, at the same level.
    const unit = target.unit;
    if (unit && v.state.field(modalState, false) && unit.to <= v.state.doc.length) {
      v.dispatch({ ...selectRange(v.state.doc.toString(), unit), userEvent: "select.history" });
      v.focus();
      return;
    }
    if (target.heading !== undefined) {
      const text = v.state.doc.toString();
      const wanted = target.heading.trim();
      const lines = text.split("\n");
      const index = lines.findIndex((l) => /^#{1,6}\s/.test(l) && l.replace(/^#+\s*/, "").replace(/\s#+\s*$/, "").trim() === wanted);
      if (index >= 0) return jump(v.state.doc.line(index + 1).from);
    }
    jump(target.pos ?? 0);
  };

  const jump = (pos: number) => {
    const v = view.current;
    if (!v) return;
    const anchor = Math.min(Math.max(pos, 0), v.state.doc.length);
    // Marked so the history doesn't record its own jumps.
    v.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: "center" }), userEvent: "select.history" });
    v.focus();
  };

  const save = async () => {
    window.clearTimeout(timer.current);
    const v = view.current;
    if (!v || base.current === null) return;
    const text = v.state.doc.toString();
    if (text === base.current) return setStatus("saved");
    try {
      await ipc.writeFile(path, text, base.current);
      base.current = text;
      setStatus(v.state.doc.toString() === text ? "saved" : "unsaved");
    } catch (e) {
      if (String(e) === "conflict") setStatus("conflict");
      else setError(String(e));
    }
  };
  const saveRef = useRef(save);
  saveRef.current = save;

  // Load the file into a fresh editor whenever the path changes.
  useEffect(() => {
    let cancelled = false;
    ipc.readFile(path).then(
      (text) => {
        if (cancelled || !host.current) return;
        base.current = text;
        setStatus("saved");
        setError(null);
        view.current = new EditorView({
          parent: host.current,
          state: EditorState.create({
            doc: text,
            extensions: [
              history(),
              Prec.highest(
                keymap.of([
                  { key: "Mod-[", run: () => (nav.current.onBack(), true) },
                  // ⌘⇧K is Ask Claude (handled by the app); stop CodeMirror deleting the line.
                  { key: "Mod-Shift-k", run: () => true },
                  { key: "Mod-Shift-e", run: togglePeekAtCursor },
                  { key: "Mod-]", run: () => (nav.current.onForward(), true) },
                ]),
              ),
              Prec.high(keymap.of(writingKeymap)),
              keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap, ...foldKeymap, indentWithTab, { key: "Mod-s", run: () => (saveRef.current(), true) }]),
              markdown({ base: markdownLanguage }),
              foldGutter({ openText: "▾", closedText: "▸" }),
              livePreview,
              tables,
              csvPaste,
              listNumbers,
              peeks({
                title: (id) => notes.current.get(id)?.title,
                body: (id) => ipc.noteBody(id),
                open: (id) => followRef.current(`./${id}.md`),
                shelve: (id) => shelveRef.current(id),
              }),
              linkClicks((url) => followRef.current(url)),
              syntaxHighlighting(highlight),
              highlightSelectionMatches(),
              EditorView.lineWrapping,
              placeholder("Start writing. Type [[ to link a note."),
              // macOS's own spell check: red underlines, suggestions on right-click, your dictionary.
              EditorView.contentAttributes.of({ spellcheck: "true", autocorrect: "off", autocapitalize: "off" }),
              grammarSlot.current.of(grammarOn.current ? grammar : []),
              modalSlot.current.of(modalOn.current ? modalExtension.current : []),
              linkCompletion(notes),
              EditorView.updateListener.of((u) => {
                if (u.docChanged || u.selectionSet) reportSoon();
                if (u.selectionSet && !u.docChanged && !u.transactions.some((t) => t.isUserEvent("select.history"))) {
                  const from = u.startState.selection.main.head;
                  const to = u.state.selection.main.head;
                  const lines = Math.abs(u.state.doc.lineAt(to).number - u.startState.doc.lineAt(from).number);
                  if (lines >= 10) nav.current.onJump(from, to, unitOf(u.startState), unitOf(u.state));
                }
                if (!u.docChanged) return;
                setStatus((s) => (s === "conflict" ? s : "unsaved"));
                window.clearTimeout(timer.current);
                timer.current = window.setTimeout(() => saveRef.current(), SAVE_AFTER_MS);
              }),
            ],
          }),
        });
        reportContext(view.current.state);
        modeRef.current(modeOf(view.current.state));
        // A jump asked for while the file was loading.
        if (pendingGoto.current) jumpTo(pendingGoto.current);
        else view.current.focus();
      },
      (e) => setError(String(e)),
    );
    return () => {
      cancelled = true;
      // Save anything pending before switching files.
      if (view.current && base.current !== null && view.current.state.doc.toString() !== base.current) {
        ipc.writeFile(path, view.current.state.doc.toString(), base.current).catch(() => {});
      }
      window.clearTimeout(timer.current);
      view.current?.destroy();
      view.current = null;
      base.current = null;
    };
  }, [path, notes]);

  // Pick up changes made elsewhere (another editor, an agent) when there's nothing unsaved here.
  useEffect(() => {
    const v = view.current;
    if (!v || base.current === null || diskVersion === 0) return;
    ipc.readFile(path).then((disk) => {
      if (disk === base.current || !view.current) return;
      if (view.current.state.doc.toString() === base.current) {
        const v = view.current;
        const head = Math.min(v.state.selection.main.head, disk.length);
        v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: disk }, selection: { anchor: head } });
        base.current = disk;
        setStatus("saved");
      } else {
        setStatus("conflict");
      }
    });
  }, [diskVersion, path]);

  useEffect(() => {
    if (goto) jumpTo(goto);
  }, [goto]);

  useEffect(() => {
    view.current?.dispatch({ effects: grammarSlot.current.reconfigure(grammarCheck ? grammar : []) });
  }, [grammarCheck]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    v.dispatch({ effects: modalSlot.current.reconfigure(modalEditing ? modalExtension.current : []) });
    modeRef.current(modeOf(v.state));
    v.focus();
  }, [modalEditing]);

  api.current = {
    cursor: () => view.current?.state.selection.main.head ?? null,
    unit: () => (view.current ? unitOf(view.current.state) : null),
    selection: () => {
      const s = view.current?.state;
      return s ? s.sliceDoc(s.selection.main.from, s.selection.main.to) : "";
    },
    linkAtCursor: () => (view.current ? noteLinkAtCursor(view.current.state) : null),
    insertLink: (id, title) => api.current?.insert(`[${title}](./${id}.md)`),
    rewriteEnd: (f) => {
      const v = view.current;
      if (!v) return;
      const doc = v.state.doc.toString();
      const next = f(doc);
      let from = 0;
      while (from < doc.length && from < next.length && doc[from] === next[from]) from++;
      if (from === doc.length && from === next.length) return;
      v.dispatch({ changes: { from, to: doc.length, insert: next.slice(from) } });
    },
    // An ordinary selection change, so a long jump is recorded in the back/forward history.
    gotoLine: (line) => {
      const v = view.current;
      if (!v) return;
      const anchor = v.state.doc.line(Math.min(Math.max(line, 1), v.state.doc.lines)).from;
      v.dispatch({ selection: { anchor }, effects: EditorView.scrollIntoView(anchor, { y: "start", yMargin: 40 }), userEvent: "select" });
      v.focus();
    },
    focus: () => view.current?.focus(),
    moveSection: (line, steps) => {
      if (view.current) moveSectionSteps(view.current, line - 1, steps);
    },
    insert: (text) => {
      const v = view.current;
      if (!v || !text) return;
      const { from, to } = v.state.selection.main;
      v.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: "input" });
      v.focus();
    },
  };

  const resolve = async (keep: "mine" | "disk") => {
    const disk = await ipc.readFile(path);
    const v = view.current;
    if (!v) return;
    if (keep === "disk") {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: disk } });
      base.current = disk;
      window.clearTimeout(timer.current);
      setStatus("saved");
    } else {
      base.current = disk;
      setStatus("unsaved");
      await save();
    }
  };

  return (
    <div className="editor">
      {status === "conflict" && (
        <div className="conflict">
          This file changed on disk while you were editing.
          <button onClick={() => resolve("disk")}>Use the disk version</button>
          <button onClick={() => resolve("mine")}>Keep mine</button>
        </div>
      )}
      {error && <div className="error banner">{error}</div>}
      <div className="cm-host" ref={host} />
      <div className="status">
        {modalEditing && mode && (
          <span className={`mode ${mode}`} title="Modal editing: normal mode selects and acts, i types, Esc comes back">
            {mode === "normal" ? "NORMAL" : mode === "select" ? "SELECT" : "INSERT"}
          </span>
        )}
        <span>{status === "unsaved" ? "Saving…" : status === "saved" ? "Saved" : "Not saved"}</span>
      </div>
    </div>
  );
}
