import { describe, expect, it } from "vitest";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import { history, undo } from "@codemirror/commands";
import { listNumbers } from "./listNumbers";

const start = (doc: string) => EditorState.create({ doc, extensions: [listNumbers, history()] });
const edit = (state: EditorState, spec: TransactionSpec) => state.update(spec).state;

describe("keeping list numbers up to date", () => {
  it("closes up the numbers when an item is deleted, in the same undo step", () => {
    const doc = "1. one\n2. two\n3. three\n4. four";
    const s = start(doc);
    const from = doc.indexOf("2. two");
    const after = edit(s, { changes: { from, to: from + "2. two\n".length }, userEvent: "delete" });
    expect(after.doc.toString()).toBe("1. one\n2. three\n3. four");
    let undone = after;
    undo({ state: after, dispatch: (tr) => (undone = tr.state) });
    expect(undone.doc.toString()).toBe(doc);
  });

  it("counts on when an item is added in the middle, or typed with the wrong number", () => {
    const s = start("1. one\n2. two");
    expect(edit(s, { changes: { from: 7, insert: "1. new\n" }, userEvent: "input.type" }).doc.toString()).toBe("1. one\n2. new\n3. two");
  });

  it("follows items moved past each other", () => {
    const s = start("1. a\n2. b\n3. c");
    // b moved above a, as ⌥↑ does.
    expect(edit(s, { changes: { from: 0, to: 9, insert: "2. b\n1. a" }, userEvent: "move" }).doc.toString()).toBe("1. b\n2. a\n3. c");
  });

  it("goes past 9, and keeps the cursor in its item", () => {
    const items = Array.from({ length: 9 }, (_, i) => `${i + 1}. x`).join("\n");
    const s = EditorState.create({ doc: items, selection: { anchor: items.length }, extensions: [listNumbers] });
    const after = edit(s, { changes: { from: items.length, insert: "\n1. y" }, selection: { anchor: items.length + 5 }, userEvent: "input" });
    expect(after.doc.toString().split("\n").pop()).toBe("10. y");
    expect(after.doc.sliceString(after.selection.main.head - 1, after.selection.main.head)).toBe("y");
  });

  it("leaves lists alone when the file is loaded or changed on disk, and in code", () => {
    const s = start("1. one\n1. two");
    expect(edit(s, { changes: { from: 0, insert: "Intro\n\n" } }).doc.toString()).toBe("Intro\n\n1. one\n1. two");
    const code = start("```\n1. a\n```");
    expect(edit(code, { changes: { from: 9, insert: "1. b\n" }, userEvent: "input" }).doc.toString()).toBe("```\n1. a\n1. b\n```");
  });

  it("keeps where the list starts when its first item is deleted, but lets you choose a new start", () => {
    const s = start("1. one\n2. two\n3. three");
    expect(edit(s, { changes: { from: 0, to: 7 }, userEvent: "delete" }).doc.toString()).toBe("1. two\n2. three");
    expect(edit(s, { changes: { from: 0, to: 1, insert: "5" }, userEvent: "input.type" }).doc.toString()).toBe("5. one\n6. two\n7. three");
  });
});
