// Obsidian-style live preview: Markdown syntax is hidden except where the cursor is, so
// headings, emphasis and links read as formatted text while staying plain Markdown.
import { syntaxTree } from "@codemirror/language";
import type { SyntaxNode } from "@lezer/common";
import { RangeSetBuilder, type EditorState } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

const hide = Decoration.replace({});
const linkText = Decoration.mark({ class: "cm-link-text" });
const headingLine = (level: number) => Decoration.line({ class: `cm-h cm-h${level}` });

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
        if (name === "Emphasis" || name === "StrongEmphasis" || name === "InlineCode" || name === "Strikethrough") {
          if (active(state, node.from, node.to)) return;
          const markName = name === "InlineCode" ? "CodeMark" : name === "Strikethrough" ? "StrikethroughMark" : "EmphasisMark";
          for (const mark of node.node.getChildren(markName)) add(mark.from, mark.to, hide);
          return;
        }
        if (name === "Link") {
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
