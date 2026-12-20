import { describe, expect, it } from "vitest";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { continueList } from "./commands";
import { listNumbers } from "./listNumbers";

/** Return with the cursor at `at`: whether this handled it, and the text with | for the cursor. */
function enter(doc: string, at: number) {
  let state = EditorState.create({ doc, selection: { anchor: at }, extensions: [markdown({ base: markdownLanguage }), listNumbers] });
  ensureSyntaxTree(state, doc.length, 5000);
  const view = { get state() { return state; }, dispatch: (spec: TransactionSpec) => (state = state.update(spec).state) } as unknown as EditorView;
  const handled = continueList(view);
  const head = state.selection.main.head;
  return { handled, text: state.doc.sliceString(0, head) + "|" + state.doc.sliceString(head) };
}

const list = ["1. Library and API reference", "  - Skills that explain how to correctly use an internal library. Edge cases, footguns, etc", "2. Product verification", "3. Data fetching and analysis"].join("\n");

describe("Return in a list Markdown doesn't see", () => {
  it("opens item 3 after item 2, and item 3 becomes 4", () => {
    const end = list.indexOf("verification") + "verification".length;
    expect(enter(list, end)).toEqual({ handled: true, text: list.replace("verification\n3. Data", "verification\n3. |\n4. Data") });
  });

  it("ends the list on an empty item", () => {
    expect(enter("1. one\n  - x\n2. ", 16).text).toBe("1. one\n  - x\n|");
  });

  it("leaves lists Markdown does see to its own Return, and plain text alone", () => {
    expect(enter("1. one\n2. two", 13).handled).toBe(false);
    expect(enter("Just text", 9).handled).toBe(false);
  });
});
