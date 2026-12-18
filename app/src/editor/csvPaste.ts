// Pasting a CSV, or cells from a spreadsheet, as a Markdown table. It goes in as two steps, the
// text as pasted and then the table, so ⌘Z straight after gives back the text as it was copied.
import { syntaxTree } from "@codemirror/language";
import { isolateHistory } from "@codemirror/commands";
import type { EditorState, TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { parseTable, tableAt, toMarkdownTable } from "./csv";

/** The two steps of pasting `text` as a table at the selection, or null to paste it as it is. */
export function pasteAsTable(state: EditorState, text: string): [TransactionSpec, (after: EditorState) => TransactionSpec] | null {
  if (state.selection.ranges.length > 1) return null;
  const rows = parseTable(text);
  if (!rows) return null;
  // In code, a CSV is meant as it is.
  const { from } = state.selection.main;
  for (let node: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(state).resolveInner(from, -1); node; node = node.parent)
    if (/Code|HTMLBlock/.test(node.name)) return null;
  const table = toMarkdownTable(rows);
  return [
    { ...state.replaceSelection(text), userEvent: "input.paste", scrollIntoView: true },
    (after) => {
      const end = after.selection.main.head;
      const doc = after.doc.sliceString(0, from) + after.doc.sliceString(end);
      const insert = tableAt(doc, from, table);
      return {
        changes: { from, to: end, insert },
        selection: { anchor: from + insert.length },
        annotations: isolateHistory.of("before"),
        userEvent: "input.paste",
        scrollIntoView: true,
      };
    },
  ];
}

/** ⌘V of a CSV or spreadsheet cells makes a table; anything else pastes as usual. */
export const csvPaste = EditorView.domEventHandlers({
  paste(event, view) {
    const text = event.clipboardData?.getData("text/plain");
    const steps = text ? pasteAsTable(view.state, text) : null;
    if (!steps) return false;
    event.preventDefault();
    view.dispatch(steps[0]);
    view.dispatch(steps[1](view.state));
    return true;
  },
});
