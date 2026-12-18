import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { history, undo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { pasteAsTable } from "./csvPaste";

const setup = (doc: string, at: number) => EditorState.create({ doc, selection: { anchor: at }, extensions: [history(), markdown({ base: markdownLanguage })] });

/** Runs the paste, then returns the state and an undo of it. */
function paste(state: EditorState, text: string) {
  const steps = pasteAsTable(state, text);
  if (!steps) return null;
  const pasted = state.update(steps[0]).state;
  const done = pasted.update(steps[1](pasted)).state;
  let undone = done;
  undo({ state: done, dispatch: (tr) => (undone = tr.state) });
  return { done, undone };
}

describe("pasting a CSV in the editor", () => {
  it("makes a table standing apart from the paragraph, and ⌘Z gives back the text as copied", () => {
    const r = paste(setup("Intro", 5), "a,b\nx,2")!;
    expect(r.done.doc.toString()).toBe("Intro\n\n| a   |   b |\n| --- | --: |\n| x   |   2 |\n");
    expect(r.done.selection.main.head).toBe(r.done.doc.length);
    expect(r.undone.doc.toString()).toBe("Intro" + "a,b\nx,2");
  });

  it("pastes as it is in a code block, or when it isn't a table", () => {
    expect(pasteAsTable(setup("```\n\n```", 4), "a,b\n1,2")).toBeNull();
    expect(pasteAsTable(setup("", 0), "just, text")).toBeNull();
  });
});
