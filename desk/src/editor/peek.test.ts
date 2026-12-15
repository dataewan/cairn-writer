import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { closePeek, peekField, togglePeek } from "./peek";

const field = peekField({ title: () => "T", body: async () => "", open: () => {}, shelve: () => {} });

function open(state: EditorState) {
  const found: { pos: number; id: string }[] = [];
  state.field(field).between(0, state.doc.length, (from, _to, d) => {
    found.push({ pos: from, id: (d.spec.widget as { id: string }).id });
  });
  return found;
}

describe("peeks", () => {
  it("open, follow their paragraph through edits, and close again", () => {
    let state = EditorState.create({ doc: "Intro\n\nSee [a](./202001010900-a.md).", extensions: [field] });
    const end = state.doc.length;
    state = state.update({ effects: togglePeek.of({ pos: end, id: "202001010900-a" }) }).state;
    expect(open(state)).toEqual([{ pos: end, id: "202001010900-a" }]);

    state = state.update({ changes: { from: 0, insert: "New line\n" } }).state;
    expect(open(state)).toEqual([{ pos: end + 9, id: "202001010900-a" }]);

    state = state.update({ effects: togglePeek.of({ pos: end + 9, id: "202001010900-a" }) }).state;
    expect(open(state)).toEqual([]);
  });

  it("close by note even after the text around them changes", () => {
    let state = EditorState.create({ doc: "See [a](./202001010900-a.md).", extensions: [field] });
    const end = state.doc.length;
    state = state.update({ effects: togglePeek.of({ pos: end, id: "202001010900-a" }) }).state;
    // Copy in: insert after the paragraph and close in the same step. This used to leave a second box.
    state = state.update({ changes: { from: end, insert: "\n\nCopied text" }, effects: closePeek.of("202001010900-a") }).state;
    expect(open(state)).toEqual([]);

    // Toggling a note that's open somewhere else in the text closes it rather than adding another.
    state = state.update({ effects: togglePeek.of({ pos: end, id: "202001010900-a" }) }).state;
    state = state.update({ changes: { from: 0, insert: "Lots of new text above.\n\n" } }).state;
    state = state.update({ effects: togglePeek.of({ pos: 3, id: "202001010900-a" }) }).state;
    expect(open(state)).toEqual([]);
  });
});
