import { describe, expect, it } from "vitest";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { listNumbers } from "./listNumbers";
import { enterInsert, enterNormal, handleKey, setLastSearch, modal, modalState, modeOf, repeatEdit, type ModalHost, select, shiftEdit, unitOf, unitsOf } from "./modal";
import { moveRun } from "./actions";
import { Units } from "./units";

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

  it("o and O on a list item open another item like it, at the same indent", () => {
    const list = "Intro.\n\n1. one\n2. two\n   - sub [x]\n   - [x] task";
    const open = (pos: number, where: "below" | "above") => {
      const s = EditorState.create({ doc: list, selection: { anchor: pos }, extensions: [modalState] });
      const next = s.update(enterInsert(s, where)).state;
      const head = next.selection.main.head;
      return next.doc.sliceString(0, head) + "|" + next.doc.sliceString(head);
    };
    expect(open(list.indexOf("one"), "below")).toBe("Intro.\n\n1. one\n2. |\n2. two\n   - sub [x]\n   - [x] task");
    expect(open(list.indexOf("one"), "above")).toBe("Intro.\n\n1. |\n1. one\n2. two\n   - sub [x]\n   - [x] task");
    expect(open(list.indexOf("sub"), "below")).toBe("Intro.\n\n1. one\n2. two\n   - sub [x]\n   - |\n   - [x] task");
    expect(open(list.indexOf("task"), "below")).toBe("Intro.\n\n1. one\n2. two\n   - sub [x]\n   - [x] task\n   - [ ] |");
    // After an item's own nested items, not between them.
    expect(open(list.indexOf("two"), "below")).toBe("Intro.\n\n1. one\n2. two\n   - sub [x]\n   - [x] task\n3. |");
  });

  it("o in a numbered list numbers the items after it on", () => {
    const list = "1. one\n2. two";
    const s = EditorState.create({ doc: list, selection: { anchor: 3 }, extensions: [modalState, listNumbers] });
    expect(s.update(enterInsert(s, "below")).state.doc.toString()).toBe("1. one\n2. \n3. two");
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

describe("counts", () => {
  const text = "# A\n\nOne.\n\nTwo.\n\nThree.\n\nFour.";
  const u = new Units(text);
  const one = u.blocks[0];

  it("5J moves a paragraph as far as it can go, as one edit", () => {
    const e = repeatEdit(text, [one], (t, run) => moveRun(t, run, 1), 2)!;
    expect(e.text).toBe("# A\n\nTwo.\n\nThree.\n\nOne.\n\nFour.");
    expect(repeatEdit(text, [one], (t, run) => moveRun(t, run, 1), 5)!.text).toBe("# A\n\nTwo.\n\nThree.\n\nFour.\n\nOne.");
    // Up past the heading (as ⌥↑ does), then it stops at the top.
    expect(repeatEdit(text, [one], (t, run) => moveRun(t, run, -1), 3)!.text).toBe("One.\n\n# A\n\nTwo.\n\nThree.\n\nFour.");
  });

  it("2> indents a list item twice when it can, and keeps it selected", () => {
    const list = "- a\n  - b\n- c";
    const c = new Units(list).blocks[2];
    const e = repeatEdit(list, [c], (t, run) => shiftEdit(t, run, 1), 2)!;
    expect(e.text).toBe("- a\n  - b\n    - c");
    expect(e.text.slice(e.select!.from, e.select!.to)).toBe("    - c");
  });

  it("3> on a section demotes its headings three times", () => {
    const e = repeatEdit("# A\n\n## B", [new Units("# A\n\n## B").sections[0]], (t, run) => shiftEdit(t, run, 1), 3)!;
    expect(e.text).toBe("#### A\n\n##### B");
  });
});

describe("keys, through the whole extension", () => {
  const text = "# A\n\nText.\n\n## A1\n\nx\n\n## A2\n\ny\n\n# B\n\nz\n\n# C\n\nw";
  const start = () => {
    // A stand-in for the editor: the commands only use its state and dispatch.
    const view = { state: EditorState.create({ doc: text, selection: { anchor: 5 }, extensions: [modal(() => {}, { current: {} as ModalHost })] }) } as unknown as EditorView & { state: EditorState };
    view.dispatch = ((...specs: TransactionSpec[]) => ((view as { state: EditorState }).state = view.state.update(...specs).state)) as unknown as EditorView["dispatch"];
    const press = (...keys: string[]) => {
      for (const k of keys) handleKey(view, { key: k.replace(/^S-/, ""), shiftKey: k.startsWith("S-"), metaKey: false, ctrlKey: false, altKey: false } as KeyboardEvent);
    };
    return { view, press, selected: () => { const u = unitOf(view.state)!; return text.slice(u.from, u.to); } };
  };
  const barLines = (state: EditorState) => {
    const lines = new Set<number>();
    for (const set of state.facet(EditorView.decorations)) if (typeof set !== "function") set.between(0, text.length, (from, _to, d) => { if (d.spec.class === "cm-unit-section") lines.add(state.doc.lineAt(from).number); });
    return lines;
  };

  it("v then j selects the next whole section, past the first one's subsections, with the bar down both", () => {
    const { view, press, selected } = start();
    press("h", "v", "j");
    expect(selected()).toBe("# A\n\nText.\n\n## A1\n\nx\n\n## A2\n\ny\n\n# B\n\nz");
    expect(barLines(view.state).has(view.state.doc.lineAt(text.indexOf("z")).number)).toBe(true);
    press("j", "k");
    expect(selected().endsWith("# B\n\nz")).toBe(true);
  });

  it("Shift-↓ extends without extend mode, and Esc goes back to one section", () => {
    const { press, selected } = start();
    press("h", "S-ArrowDown", "S-ArrowDown");
    expect(selected().endsWith("# C\n\nw")).toBe(true);
    press("Escape");
    expect(selected()).toBe("# C\n\nw");
  });

  it("a count repeats a move", () => {
    const { press, selected } = start();
    // j goes through every heading: # A, then ## A1, then three on is # C.
    press("h", "j", "3", "j");
    expect(selected()).toBe("# C\n\nw");
  });
});

describe("ms and md, through the keys", () => {
  it("ms* bolds the selected word, and md takes it off again", () => {
    const text = "A big idea.";
    const view = { state: EditorState.create({ doc: text, selection: { anchor: 0 }, extensions: [modal(() => {}, { current: {} as ModalHost })] }) } as unknown as EditorView & { state: EditorState };
    view.dispatch = ((...specs: TransactionSpec[]) => ((view as { state: EditorState }).state = view.state.update(...specs).state)) as unknown as EditorView["dispatch"];
    const press = (...keys: string[]) => keys.forEach((k) => handleKey(view, { key: k, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false } as KeyboardEvent));
    press("l", "l", "j");
    press("m", "s", "*");
    expect(view.state.doc.toString()).toBe("A **big** idea.");
    // The wrapped word stays selected, asterisks and all.
    const u = unitOf(view.state)!;
    expect(view.state.doc.sliceString(u.from, u.to)).toBe("**big**");
    press("m", "d");
    expect(view.state.doc.toString()).toBe(text);
    // A stray key after m does nothing.
    press("m", "x");
    expect(view.state.doc.toString()).toBe(text);
  });
});

describe("/ and n N, through the keys", () => {
  it("/ opens the search; n and N go round the matches, selecting each", () => {
    const text = "One story. Two stories. Three.";
    const view = { state: EditorState.create({ doc: text, selection: { anchor: 0 }, extensions: [modal(() => {}, { current: {} as ModalHost })] }) } as unknown as EditorView & { state: EditorState };
    view.dispatch = ((...specs: TransactionSpec[]) => ((view as { state: EditorState }).state = view.state.update(...specs).state)) as unknown as EditorView["dispatch"];
    const press = (...keys: string[]) => keys.forEach((k) => handleKey(view, { key: k, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false } as KeyboardEvent));
    const selected = () => { const u = unitOf(view.state)!; return [u.from, text.slice(u.from, u.to)]; };
    press("/");
    expect(view.state.field(modalState).searching).not.toBeNull();
    view.dispatch({ effects: [setLastSearch.of("stor")] });
    press("n");
    expect(selected()).toEqual([4, "stor"]);
    press("n");
    expect(selected()).toEqual([15, "stor"]);
    press("n");
    expect(selected()).toEqual([4, "stor"]);
    press("N");
    expect(selected()).toEqual([15, "stor"]);
    press("i");
    expect(view.state.field(modalState).searching).toBeNull();
  });
});
