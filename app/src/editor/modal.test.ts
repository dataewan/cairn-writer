import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { enterInsert, enterNormal, modalState, modeOf, select, unitOf, unitsOf } from "./modal";

const doc = "# Title\n\nFirst para. Second sentence.\n\nNext para.";
const at = (pos: number) => EditorState.create({ doc, selection: { anchor: pos }, extensions: [modalState] });

describe("modal state", () => {
  it("starts in normal mode with the paragraph at the cursor selected", () => {
    const state = at(12);
    expect(modeOf(state)).toBe("normal");
    const unit = unitOf(state)!;
    expect(doc.slice(unit.from, unit.to)).toBe("First para. Second sentence.");
  });

  it("keeps the selected unit in place as text is added before it", () => {
    const state = at(12);
    const next = state.update({ changes: { from: 0, insert: "Hi\n" } }).state;
    const unit = unitOf(next)!;
    expect(next.doc.toString().slice(unit.from, unit.to)).toBe("First para. Second sentence.");
  });

  it("selecting a unit puts the cursor at its start", () => {
    const state = at(12);
    const sentence = unitsOf(state.doc).into(unitOf(state)!)!;
    const next = state.update(select(sentence)).state;
    expect(next.selection.main.head).toBe(sentence.from);
    expect(unitOf(next)).toEqual(sentence);
  });
});

describe("insert mode", () => {
  const state = at(12);
  const apply = (where: Parameters<typeof enterInsert>[1]) => state.update(enterInsert(state, where)).state;

  it("i and a type at the start and end of the selected unit", () => {
    expect(apply("start").selection.main.head).toBe(9);
    expect(apply("end").selection.main.head).toBe(37);
    expect(modeOf(apply("start"))).toBe("insert");
  });

  it("o and O open a new paragraph after and before it", () => {
    const below = apply("below");
    expect(below.doc.toString()).toBe("# Title\n\nFirst para. Second sentence.\n\n\n\nNext para.");
    expect(below.selection.main.head).toBe(39);
    const above = apply("above");
    expect(above.doc.toString()).toBe("# Title\n\n\n\nFirst para. Second sentence.\n\nNext para.");
    expect(above.selection.main.head).toBe(9);
  });

  it("Esc goes back to normal mode on the paragraph at the cursor", () => {
    const typing = state.update(enterInsert(state, "start")).state.update({ selection: { anchor: doc.indexOf("Next") + 2 } }).state;
    const back = typing.update(enterNormal(typing)).state;
    expect(modeOf(back)).toBe("normal");
    const unit = unitOf(back)!;
    expect(doc.slice(unit.from, unit.to)).toBe("Next para.");
  });
});
