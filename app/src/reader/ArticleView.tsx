// An article in the Reader: its Markdown in a read-only editor, read with modal editing's keys.
// j and k step by paragraph, ⇧J and ⇧K by section (the Reader sends those here), / searches,
// gd follows a link. Nothing can change the text, and it never leaves normal mode.
import { useEffect, useRef } from "react";
import { Annotation, Compartment, EditorState, type TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { syntaxHighlighting } from "@codemirror/language";
import { openUrl } from "@tauri-apps/plugin-opener";
import { enterNormal, modal, modalState, modeOf, select, unitOf, unitsOf, type ModalHost } from "../editor/modal";
import { linkClicks, livePreview } from "../editor/livePreview";
import { tables } from "../editor/tables";
import { highlight } from "../editor/Editor";
import { highlights, setParts } from "./highlights";
import { imageBase, imagesAlways } from "../images";

/** Marks the Reader putting an article in: the only change to the text allowed. */
const loading = Annotation.define<boolean>();

const openLink = (href: string) => {
  if (/^https?:/.test(href)) openUrl(href).catch(() => {});
  return true;
};

const host: { current: ModalHost } = {
  current: { newNote: () => {}, pickNote: () => {}, pickHeading: () => {}, follow: openLink, shelve: () => {}, openMap: () => {} },
};

export type ArticleHandle = {
  section: (dir: 1 | -1) => void;
  /** The text of the paragraph or section selected, to mark it interesting. */
  selectedText: () => string | null;
  /** A key is half typed (g of gd), or a search is being typed: the next key is the article's. */
  midCommand: () => boolean;
};

/** `base`: the article's address, which its relative image paths start from. */
type Props = { text: string; base: string | null; parts: string[]; focused: boolean; handle: { current: ArticleHandle | null } };

export default function ArticleView({ text, base, parts, focused, handle }: Props) {
  const parent = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const baseSlot = useRef(new Compartment());

  useEffect(() => {
    view.current = new EditorView({
      parent: parent.current!,
      state: EditorState.create({
        extensions: [
          markdown({ base: markdownLanguage }),
          livePreview,
          imagesAlways.of(true),
          baseSlot.current.of(imageBase.of(null)),
          tables,
          highlights,
          linkClicks(openLink),
          syntaxHighlighting(highlight),
          EditorView.lineWrapping,
          modal(() => {}, host),
          // Read-only: only the Reader putting an article in changes the text.
          EditorState.transactionFilter.of((tr) => (tr.docChanged && !tr.annotation(loading) ? [] : tr)),
          // And always in normal mode: i, a or a click would otherwise start typing.
          EditorView.updateListener.of((u) => {
            if (modeOf(u.state) === "insert") queueMicrotask(() => view.current?.dispatch(enterNormal(view.current.state)));
          }),
        ],
      }),
    });
    return () => view.current?.destroy();
  }, []);

  // A new article: its text, with its first paragraph selected, from the top.
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    const spec: TransactionSpec = {
      changes: { from: 0, to: v.state.doc.length, insert: text },
      effects: baseSlot.current.reconfigure(imageBase.of(base)),
      annotations: loading.of(true),
    };
    v.dispatch(spec);
    v.dispatch(enterNormal(v.state));
    const first = unitsOf(v.state.doc).blocks[0];
    if (first) v.dispatch(select(first));
    v.scrollDOM.scrollTop = 0;
  }, [text, base]);

  // The parts marked interesting (after the text, so they're found in it).
  useEffect(() => {
    view.current?.dispatch({ effects: setParts.of(parts) });
  }, [parts, text]);

  useEffect(() => {
    if (focused) view.current?.focus();
    else view.current?.contentDOM.blur();
  }, [focused]);

  // ⇧J ⇧K: the first paragraph of the next or previous section.
  handle.current = {
    midCommand: () => {
      const s = view.current?.state.field(modalState, false);
      return !!s && (s.pending !== "" || s.searching !== null);
    },
    selectedText: () => {
      const v = view.current;
      const unit = v && unitOf(v.state);
      if (!v || !unit) return null;
      // A section comes with its subsections, as d and y take it.
      const whole = unitsOf(v.state.doc).full(unit);
      return v.state.sliceDoc(whole.from, whole.to);
    },
    section: (dir) => {
      const v = view.current;
      if (!v) return;
      const units = unitsOf(v.state.doc);
      const at = unitOf(v.state)?.from ?? v.state.selection.main.head;
      // Where each section starts, for reading: its first paragraph (or its heading, if it has none).
      const starts = units.sections.map((sec) => units.blocks.find((b) => b.from > sec.headingEnd && b.from < sec.to) ?? sec);
      const next = dir > 0 ? starts.find((u) => u.from > at) : [...starts].reverse().find((u) => u.from < at);
      if (next) v.dispatch(select(next));
    },
  };

  return <div className="cm-host reader-article-text" ref={parent} />;
}
