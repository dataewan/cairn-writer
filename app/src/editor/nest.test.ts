import { describe, expect, it } from "vitest";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { nestItem } from "./commands";

/** Runs Tab (1) or ⇧Tab (-1) with the cursor at `at`; the text after, with | for the cursor. */
function tab(doc: string, at: number, by: 1 | -1) {
  let state = EditorState.create({ doc, selection: { anchor: at } });
  const view = { get state() { return state; }, dispatch: (spec: TransactionSpec) => (state = state.update(spec).state) } as unknown as EditorView;
  const handled = nestItem(view, by);
  const head = state.selection.main.head;
  return { handled, text: state.doc.sliceString(0, head) + "|" + state.doc.sliceString(head) };
}

describe("Tab on a list item", () => {
  it("nests a new numbered item under the one above, as a bullet", () => {
    const doc = "1. one\n2. ";
    expect(tab(doc, doc.length, 1)).toEqual({ handled: true, text: "1. one\n   - |" });
  });

  it("closes up the list it left, and ⇧Tab puts it back", () => {
    const doc = "1. one\n2. two\n3. three";
    const nested = tab(doc, doc.indexOf("two"), 1).text;
    expect(nested).toBe("1. one\n   - |two\n2. three");
    const back = nested.replace("|", "");
    expect(tab(back, back.indexOf("two"), -1).text).toBe("1. one\n2. |two\n3. three");
  });

  it("nests bullets lined up with the text above", () => {
    expect(tab("- one\n- two", 9, 1).text).toBe("- one\n  - t|wo");
  });

  it("leaves the first item, and indents as usual outside lists", () => {
    expect(tab("1. one", 3, 1)).toEqual({ handled: true, text: "1. |one" });
    expect(tab("Plain text", 0, 1).handled).toBe(false);
  });
});
