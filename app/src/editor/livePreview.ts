// Obsidian-style live preview: Markdown syntax is hidden except where the cursor is, so
// headings, emphasis and links read as formatted text while staying plain Markdown.
import { syntaxTree } from "@codemirror/language";
import type { SyntaxNode, Tree } from "@lezer/common";
import { RangeSetBuilder, type EditorState } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { caption, imageBase, imagesAlways, imageSrc } from "../images";

const hide = Decoration.replace({});
const linkText = Decoration.mark({ class: "cm-link-text" });
const headingLine = (level: number) => Decoration.line({ class: `cm-h cm-h${level}` });
const quoteLine = Decoration.line({ class: "cm-quote" });
const codeLine = (first: boolean, last: boolean) =>
  Decoration.line({ class: ["cm-codeblock", first ? "cm-codeblock-first" : "", last ? "cm-codeblock-last" : ""].join(" ").trim() });
const fence = Decoration.mark({ class: "cm-codefence" });

/** An image, shown in place of its Markdown; it's a block of its own when it's all its line holds. */
class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
    readonly block: boolean,
    /** "Figure 2: …" under a block image; empty for one within a line. */
    readonly caption: string,
    readonly title: string,
  ) {
    super();
  }
  eq(other: ImageWidget) {
    return other.src === this.src && other.alt === this.alt && other.block === this.block && other.caption === this.caption && other.title === this.title;
  }
  toDOM(view: EditorView) {
    const wrap = document.createElement("span");
    wrap.className = this.block ? "cm-image cm-image-block" : "cm-image";
    const img = document.createElement("img");
    img.src = this.src;
    img.alt = this.alt;
    img.title = this.title || this.alt;
    img.loading = "lazy";
    // Its height is only known once it loads, so the editor measures again then.
    img.onload = () => view.requestMeasure();
    img.onerror = () => {
      wrap.className = "cm-image cm-image-missing";
      wrap.textContent = `Image not found: ${this.alt || this.src}`;
      view.requestMeasure();
    };
    wrap.appendChild(img);
    if (this.caption) {
      const cap = document.createElement("span");
      cap.className = "figure-caption";
      cap.textContent = this.caption;
      wrap.appendChild(cap);
    }
    return wrap;
  }
  // A click goes to the editor, which puts the cursor there and so shows the Markdown to edit.
  ignoreEvent() {
    return false;
  }
}

/** Whether an image is all its line holds, so it shows as a block, with a caption. */
function alone(state: EditorState, node: { from: number; to: number }): boolean {
  return state.doc.lineAt(node.from).text.trim() === state.sliceDoc(node.from, node.to).trim();
}

/** The figure number of each block image, by where it starts: counted through the whole text, once per parse. */
const figures = new WeakMap<Tree, Map<number, number>>();
function figureNumbers(state: EditorState): Map<number, number> {
  const tree = syntaxTree(state);
  let numbers = figures.get(tree);
  if (!numbers) {
    const found = new Map<number, number>();
    tree.iterate({
      enter: (node) => {
        if (node.name !== "Image") return;
        if (alone(state, node)) found.set(node.from, found.size + 1);
        return false;
      },
    });
    figures.set(tree, found);
    numbers = found;
  }
  return numbers;
}

/** `![alt](src "title")` as an image, unless the cursor is in it. */
function image(state: EditorState, node: SyntaxNode): { from: number; to: number; deco: Decoration } | null {
  if (!state.facet(imagesAlways) && active(state, node.from, node.to)) return null;
  const url = node.getChild("URL");
  if (!url) return null;
  const marks = node.getChildren("LinkMark");
  const alt = marks.length >= 2 ? state.sliceDoc(marks[0].to, marks[1].from) : "";
  const titleNode = node.getChild("LinkTitle");
  // The title without its quotes or brackets: "…", '…' or (…).
  const title = titleNode ? state.sliceDoc(titleNode.from + 1, titleNode.to - 1) : "";
  const block = alone(state, node);
  const n = block ? figureNumbers(state).get(node.from) : undefined;
  const src = imageSrc(state.sliceDoc(url.from, url.to), state.facet(imageBase));
  return { from: node.from, to: node.to, deco: Decoration.replace({ widget: new ImageWidget(src, alt, block, n ? caption(n, title, alt) : "", title) }) };
}

/** Whether any selection touches `from..to`; syntax there stays visible for editing. */
function active(state: EditorState, from: number, to: number): boolean {
  return state.selection.ranges.some((r) => r.from <= to && r.to >= from);
}

function build(view: EditorView): DecorationSet {
  const { state } = view;
  // Collected first and sorted, because line decorations and replacements interleave.
  const decorations: { from: number; to: number; deco: Decoration }[] = [];
  const add = (from: number, to: number, deco: Decoration) => {
    if (from < to) decorations.push({ from, to, deco });
  };

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        const name = node.name;
        const heading = /^ATXHeading(\d)$/.exec(name);
        if (heading) {
          const line = state.doc.lineAt(node.from);
          decorations.push({ from: line.from, to: line.from, deco: headingLine(Number(heading[1])) });
          if (!active(state, line.from, line.to)) {
            const mark = node.node.getChild("HeaderMark");
            // Hide "## " including the space after the hashes.
            if (mark) add(mark.from, Math.min(mark.to + 1, line.to), hide);
          }
          return;
        }
        // A quote: a bar down its lines, and its ">" hidden unless the cursor is in it.
        if (name === "Blockquote") {
          const first = state.doc.lineAt(node.from).number;
          const last = state.doc.lineAt(node.to).number;
          for (let n = first; n <= last; n++) {
            const line = state.doc.line(n);
            decorations.push({ from: line.from, to: line.from, deco: quoteLine });
          }
          if (!active(state, node.from, node.to)) {
            for (const mark of node.node.getChildren("QuoteMark")) {
              const after = state.sliceDoc(mark.to, mark.to + 1) === " " ? 1 : 0;
              add(mark.from, mark.to + after, hide);
            }
          }
          return;
        }
        // A fenced code block: a tinted block, its ``` hidden unless the cursor is in it (the
        // language, if named, stays as a quiet label).
        if (name === "FencedCode") {
          const first = state.doc.lineAt(node.from).number;
          const last = state.doc.lineAt(node.to).number;
          for (let n = first; n <= last; n++) {
            const line = state.doc.line(n);
            decorations.push({ from: line.from, to: line.from, deco: codeLine(n === first, n === last) });
          }
          if (!active(state, node.from, node.to)) {
            for (const mark of node.node.getChildren("CodeMark")) add(mark.from, mark.to, hide);
            const info = node.node.getChild("CodeInfo");
            if (info) add(info.from, info.to, fence);
          }
          return false;
        }
        if (name === "Emphasis" || name === "StrongEmphasis" || name === "InlineCode" || name === "Strikethrough") {
          if (active(state, node.from, node.to)) return;
          const markName = name === "InlineCode" ? "CodeMark" : name === "Strikethrough" ? "StrikethroughMark" : "EmphasisMark";
          for (const mark of node.node.getChildren(markName)) add(mark.from, mark.to, hide);
          return;
        }
        if (name === "Image") {
          const shown = image(state, node.node);
          if (shown) decorations.push(shown);
          return false;
        }
        if (name === "Link") {
          // An image that links somewhere: the image shows, inside the link.
          for (const inner of node.node.getChildren("Image")) {
            const shown = image(state, inner);
            if (shown) decorations.push(shown);
          }
          if (active(state, node.from, node.to)) return false;
          const marks = node.node.getChildren("LinkMark");
          // [text](url): hide "[" and everything from "]" to the end.
          if (marks.length >= 2) {
            add(marks[0].from, marks[0].to, hide);
            add(marks[0].to, marks[1].from, linkText);
            add(marks[1].from, node.to, hide);
          }
          return false;
        }
      },
    });
  }
  decorations.sort((a, b) => a.from - b.from || a.deco.startSide - b.deco.startSide);
  const builder = new RangeSetBuilder<Decoration>();
  for (const d of decorations) builder.add(d.from, d.to, d.deco);
  return builder.finish();
}

export const livePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.selectionSet || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) {
        this.decorations = build(u.view);
      }
    }
  },
  { decorations: (v) => v.decorations },
);

/** The destination of the link at `pos`, if there is one: `[text](url)`, `<url>` or a bare URL. */
function linkAt(view: EditorView, pos: number): { url: string; from: number; to: number } | null {
  let node: SyntaxNode | null = syntaxTree(view.state).resolveInner(pos, 1);
  for (; node; node = node.parent) {
    if (node.name === "Link" || node.name === "Autolink") {
      const url = node.getChild("URL");
      return url ? { url: view.state.sliceDoc(url.from, url.to), from: node.from, to: node.to } : null;
    }
    if (node.name === "URL") return { url: view.state.sliceDoc(node.from, node.to), from: node.from, to: node.to };
  }
  return null;
}

/**
 * Clicking a link that's shown as formatted text follows it. Once the cursor is inside a link
 * (so its Markdown is showing), clicks edit it as usual; ⌘-click always follows it.
 */
export function linkClicks(follow: (url: string) => boolean) {
  return EditorView.domEventHandlers({
    mousedown: (event, view) => {
      if (event.button !== 0 || event.shiftKey || event.altKey) return false;
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (pos === null) return false;
      const link = linkAt(view, pos);
      if (!link) return false;
      if (!event.metaKey && active(view.state, link.from, link.to)) return false;
      if (!follow(link.url)) return false;
      event.preventDefault();
      return true;
    },
  });
}
