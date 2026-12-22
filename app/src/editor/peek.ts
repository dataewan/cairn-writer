// Peeking at linked notes inline: a ⌄ after each link to a note opens the note's text in a box
// below the paragraph, so you can read it (and copy it in to rewrite) without leaving the draft.
import { syntaxTree } from "@codemirror/language";
import { type EditorState, RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import MarkdownIt from "markdown-it";
import { withImages } from "../images";
import { noteIdFromUrl } from "../links";
import { blockAt } from "./structure";

const md = withImages(new MarkdownIt({ linkify: true }));

export type PeekActions = {
  title: (id: string) => string | undefined;
  body: (id: string) => Promise<string>;
  open: (id: string) => void;
  shelve: (id: string) => void;
};

/**
 * Opens a peek for note `id` at `pos` (the end of the paragraph holding the link), or closes it
 * if that note is already open. Peeks are matched by note, not position, because a peek moves
 * as the text around it changes.
 */
export const togglePeek = StateEffect.define<{ pos: number; id: string }>({ map: (v, m) => ({ ...v, pos: m.mapPos(v.pos) }) });
/** Closes the peek for note `id`, wherever it now is. */
export const closePeek = StateEffect.define<string>();

class PeekWidget extends WidgetType {
  constructor(
    readonly id: string,
    readonly actions: PeekActions,
  ) {
    super();
  }
  eq(other: PeekWidget) {
    return other.id === this.id;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("div");
    box.className = "cm-peek";
    const head = document.createElement("div");
    head.className = "cm-peek-head";
    const title = document.createElement("strong");
    title.textContent = this.actions.title(this.id) ?? this.id;
    const buttons = document.createElement("span");
    const button = (label: string, hint: string, run: () => void) => {
      const b = document.createElement("button");
      b.textContent = label;
      b.title = hint;
      b.onmousedown = (e) => {
        e.preventDefault();
        run();
      };
      buttons.append(b);
    };
    const content = document.createElement("div");
    content.className = "cm-peek-body";
    content.textContent = "…";
    let text = "";
    this.actions.body(this.id).then(
      (body) => {
        text = body.replace(/^#\s+.*\n+/, "").trim();
        content.innerHTML = md.render(text);
        view.requestMeasure();
      },
      () => (content.textContent = "Couldn't read this note."),
    );
    button("Copy in", "Paste this note's text below the paragraph, to rewrite", () => {
      if (!text) return;
      // Where this box is now: the end of the paragraph it hangs under.
      const at = view.state.doc.lineAt(Math.min(view.posAtDOM(box), view.state.doc.length)).to;
      view.dispatch({ changes: { from: at, insert: `\n\n${text}` }, effects: closePeek.of(this.id), selection: { anchor: at + 2 }, scrollIntoView: true });
      view.focus();
    });
    button("Shelve", "Put this note on the shelf (⌘⇧S)", () => this.actions.shelve(this.id));
    button("Open", "Open this note", () => this.actions.open(this.id));
    button("Close", "Close (⌘⇧E)", () => view.dispatch({ effects: closePeek.of(this.id) }));
    head.append(title, buttons);
    box.append(head, content);
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

/** The open peeks, as block widgets after their paragraphs. */
export function peekField(actions: PeekActions) {
  return StateField.define<DecorationSet>({
    create: () => Decoration.none,
    update(peeks, tr) {
      peeks = peeks.map(tr.changes);
      const idOf = (d: Decoration) => (d.spec.widget as PeekWidget).id;
      for (const e of tr.effects) {
        if (e.is(closePeek)) {
          peeks = peeks.update({ filter: (_f, _t, d) => idOf(d) !== e.value });
        } else if (e.is(togglePeek)) {
          let open = false;
          peeks.between(0, tr.state.doc.length, (_f, _t, d) => {
            if (idOf(d) === e.value.id) open = true;
          });
          peeks = open
            ? peeks.update({ filter: (_f, _t, d) => idOf(d) !== e.value.id })
            : peeks.update({ add: [Decoration.widget({ widget: new PeekWidget(e.value.id, actions), block: true, side: 1 }).range(e.value.pos)], sort: true });
        }
      }
      return peeks;
    },
    provide: (f) => EditorView.decorations.from(f),
  });
}

/** The end of the paragraph (or list item) holding `pos`: where a peek goes. */
function blockEnd(state: EditorState, pos: number): number {
  const lines = state.doc.toString().split("\n");
  const line = state.doc.lineAt(pos).number - 1;
  const block = blockAt(lines, line);
  return state.doc.line((block ? block.end : line + 1)).to;
}

/** Links to notes in the document, with the note id. */
function noteLinks(state: EditorState, from: number, to: number) {
  const found: { id: string; from: number; to: number }[] = [];
  syntaxTree(state).iterate({
    from,
    to,
    enter: (node) => {
      if (node.name !== "Link") return;
      const url = node.node.getChild("URL");
      const id = url ? noteIdFromUrl(state.sliceDoc(url.from, url.to)) : null;
      if (id) found.push({ id, from: node.from, to: node.to });
      return false;
    },
  });
  return found;
}

class Toggle extends WidgetType {
  constructor(readonly id: string, readonly at: number) {
    super();
  }
  eq(other: Toggle) {
    return other.id === this.id && other.at === this.at;
  }
  toDOM(view: EditorView) {
    const b = document.createElement("span");
    b.className = "cm-peek-toggle";
    b.textContent = "⌄";
    b.title = "Show this note here (⌘⇧E)";
    b.onmousedown = (e) => {
      e.preventDefault();
      view.dispatch({ effects: togglePeek.of({ pos: blockEnd(view.state, this.at), id: this.id }) });
    };
    return b;
  }
  ignoreEvent() {
    return true;
  }
}

/** A ⌄ after each link to a note, which opens a peek. */
const toggles = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.decorations = this.build(u.view);
    }
    build(view: EditorView) {
      const builder = new RangeSetBuilder<Decoration>();
      for (const { from, to } of view.visibleRanges) {
        for (const link of noteLinks(view.state, from, to)) builder.add(link.to, link.to, Decoration.widget({ widget: new Toggle(link.id, link.from), side: 1 }));
      }
      return builder.finish();
    }
  },
  { decorations: (v) => v.decorations },
);

/** The note linked where the cursor is, if any. */
export function noteLinkAtCursor(state: EditorState): string | null {
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  return noteLinks(state, line.from, line.to).find((l) => l.from <= head && head <= l.to)?.id ?? null;
}

/** ⌘⇧E: open or close the peek for the link at the cursor (or the first link in the paragraph). */
export const togglePeekAtCursor = (view: EditorView): boolean => {
  const head = view.state.selection.main.head;
  const line = view.state.doc.lineAt(head);
  const links = noteLinks(view.state, line.from, line.to);
  const link = links.find((l) => l.from <= head && head <= l.to) ?? links[0];
  if (!link) return false;
  view.dispatch({ effects: togglePeek.of({ pos: blockEnd(view.state, link.from), id: link.id }) });
  return true;
};

export function peeks(actions: PeekActions) {
  return [peekField(actions), toggles];
}
