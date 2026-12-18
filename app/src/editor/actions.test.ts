import { describe, expect, it } from "vitest";
import { cut, indentItem, moveUnit, paste, shiftHeadings, unitAt } from "./actions";
import { Units, type Unit } from "./units";

const doc = "# A\n\nOne. Two.\n\nThree.\n\n## A1\n\nIn A1.\n\n# B\n\nIn B.";
const units = new Units(doc);
const block = (start: string) => units.blocks.find((b) => doc.slice(b.from).startsWith(start))!;
const section = (start: string) => units.sections.find((s) => doc.slice(s.from).startsWith(start))!;
const sel = (text: string, u: Unit | null) => (u ? text.slice(u.from, u.to) : null);

describe("moving", () => {
  it("J moves a paragraph down past the next and keeps it selected", () => {
    const e = moveUnit(doc, block("One"), 1)!;
    expect(e.text).toBe("# A\n\nThree.\n\nOne. Two.\n\n## A1\n\nIn A1.\n\n# B\n\nIn B.");
    expect(sel(e.text, e.select)).toBe("One. Two.");
  });

  it("K moves a section up past its sibling, subsections and all", () => {
    const e = moveUnit(doc, section("# B"), -1)!;
    expect(e.text.startsWith("# B\n\nIn B.\n\n# A\n")).toBe(true);
    expect(sel(e.text, e.select)).toBe("# B\n\nIn B.");
  });

  it("does nothing for sentences, or at the edge", () => {
    expect(moveUnit(doc, units.sentences(block("One"))[0], 1)).toBeNull();
    expect(moveUnit(doc, section("# A"), -1)).toBeNull();
  });
});

describe("heading levels", () => {
  it("> demotes every heading in a section", () => {
    const e = shiftHeadings(doc, section("# A"), 1)!;
    expect(e.text).toContain("## A\n");
    expect(e.text).toContain("### A1\n");
    expect(e.text).toContain("# B\n");
  });

  it("< won't go above level 1", () => {
    expect(shiftHeadings(doc, section("# A"), -1)).toBeNull();
  });
});

describe("cutting", () => {
  it("d cuts a paragraph with the blank line after it, and selects the next", () => {
    const e = cut(doc, block("One"));
    expect(e.text.startsWith("# A\n\nThree.\n\n## A1")).toBe(true);
    expect(sel(e.text, e.select)).toBe("Three.");
  });

  it("cuts a sentence with the space after it, or before it when it's last", () => {
    const [one, two] = units.sentences(block("One"));
    expect(cut(doc, one).text.startsWith("# A\n\nTwo.\n")).toBe(true);
    expect(cut(doc, two).text.startsWith("# A\n\nOne.\n")).toBe(true);
  });

  it("cuts the last paragraph without leaving blank lines", () => {
    expect(cut(doc, block("In B")).text.endsWith("# B")).toBe(true);
  });
});

describe("pasting", () => {
  it("p pastes a paragraph after the one the selection is in", () => {
    const into = units.sentences(block("One"))[1];
    const e = paste(doc, into, { text: "New para.", level: "block" }, 1);
    expect(e.text.startsWith("# A\n\nOne. Two.\n\nNew para.\n\nThree.")).toBe(true);
    expect(sel(e.text, e.select)).toBe("New para.");
  });

  it("P pastes a sentence before the selected one", () => {
    const e = paste(doc, units.sentences(block("One"))[1], { text: "Inserted.", level: "sentence" }, -1);
    expect(e.text.startsWith("# A\n\nOne. Inserted. Two.")).toBe(true);
    expect(sel(e.text, e.select)).toBe("Inserted.");
  });

  it("finds a unit by where it starts", () => {
    expect(sel(doc, unitAt(doc, "section", doc.indexOf("## A1")))).toBe("## A1\n\nIn A1.");
  });
});

describe("indenting list items", () => {
  const list = "- one\n- two\n  - two a\n- three";
  const pos = (s: string) => list.indexOf(s);

  it("> nests an item under the one above, with its own nested items", () => {
    const e = indentItem(list, pos("- two"), 1, "block")!;
    expect(e.text).toBe("- one\n  - two\n    - two a\n- three");
    expect(e.text.slice(e.select!.from, e.select!.to)).toBe("  - two");
  });

  it("> lines up with the text of a numbered item", () => {
    expect(indentItem("1. one\n2. two", 7, 1, "block")!.text).toBe("1. one\n   2. two");
  });

  it("won't nest the first item", () => {
    expect(indentItem(list, 0, 1, "block")).toBeNull();
  });

  it("< moves a nested item out to its parent's level", () => {
    const e = indentItem(list, pos("  - two a"), -1, "block")!;
    expect(e.text).toBe("- one\n- two\n- two a\n- three");
  });

  it("< does nothing at the top level, or outside a list", () => {
    expect(indentItem(list, pos("- three"), -1, "block")).toBeNull();
    expect(indentItem("Just text.", 0, 1, "block")).toBeNull();
  });

  it("keeps a sentence inside the item selected", () => {
    const text = "- one\n- two. Again.";
    const e = indentItem(text, text.indexOf("Again"), 1, "sentence")!;
    expect(e.text.slice(e.select!.from, e.select!.to)).toBe("Again.");
  });
});

describe("list items with nested items", () => {
  const list = "- one\n  - one a\n- two";
  const units = new Units(list);

  it("d cuts an item with its nested items", () => {
    expect(cut(list, units.blocks[0]).text).toBe("- two");
  });

  it("J moves an item with its nested items", () => {
    expect(moveUnit(list, units.blocks[0], 1)!.text).toBe("- two\n- one\n  - one a");
  });

  it("p pastes after an item's nested items", () => {
    expect(paste(list, units.blocks[0], { text: "- new", level: "block" }, 1).text).toBe("- one\n  - one a\n- new\n- two");
  });
});
