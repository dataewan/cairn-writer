// Tables: shown as a formatted table unless the cursor is in them, when the raw Markdown is
// shown in monospace so the columns line up. Block widgets have to come from a state field.
import { syntaxTree } from "@codemirror/language";
import { type EditorState, RangeSetBuilder, StateField } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import MarkdownIt from "markdown-it";
import { withImages } from "../images";

const md = withImages(new MarkdownIt());
const rawLine = Decoration.line({ class: "cm-table-raw" });

class TableWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly from: number,
  ) {
    super();
  }
  eq(other: TableWidget) {
    return other.source === this.source && other.from === this.from;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("div");
    el.className = "cm-table-widget";
    el.innerHTML = md.render(this.source);
    el.title = "Click to edit";
    el.onmousedown = (e) => {
      // A click on a link inside the table follows the link instead of editing the table.
      if ((e.target as HTMLElement).closest("a")) return;
      e.preventDefault();
      view.dispatch({ selection: { anchor: this.from } });
      view.focus();
    };
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

function build(state: EditorState): DecorationSet {
  const builder = new RangeSetBuilder<Decoration>();
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.name !== "Table") return;
      const from = state.doc.lineAt(node.from).from;
      const to = state.doc.lineAt(node.to).to;
      const editing = state.selection.ranges.some((r) => r.from <= to && r.to >= from);
      if (editing) {
        for (let pos = from; pos <= to; ) {
          const line = state.doc.lineAt(pos);
          builder.add(line.from, line.from, rawLine);
          pos = line.to + 1;
        }
      } else {
        builder.add(from, to, Decoration.replace({ widget: new TableWidget(state.sliceDoc(from, to), from), block: true }));
      }
      return false;
    },
  });
  return builder.finish();
}

export const tables = StateField.define<DecorationSet>({
  create: build,
  update: (value, tr) => (tr.docChanged || tr.selection || syntaxTree(tr.startState) !== syntaxTree(tr.state) ? build(tr.state) : value),
  provide: (field) => EditorView.decorations.from(field),
});
