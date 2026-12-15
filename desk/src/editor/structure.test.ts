import { describe, expect, it } from "vitest";
import { blockAt, moveBlock, moveSection, ownSectionText, sectionAt } from "./structure";

const doc = (s: string) => s.split("\n");

describe("blocks", () => {
  const lines = doc("# T\n\nPara one\nstill one\n\n- a\n  more a\n  - nested\n- b\n\n```\ncode\n\n# not heading\n```");

  it("finds paragraphs, headings, list items and code", () => {
    expect(blockAt(lines, 0)).toEqual({ start: 0, end: 1 });
    expect(blockAt(lines, 3)).toEqual({ start: 2, end: 4 });
    expect(blockAt(lines, 1)).toBeNull();
    expect(blockAt(lines, 6)).toEqual({ start: 5, end: 8 });
    expect(blockAt(lines, 8)).toEqual({ start: 8, end: 9 });
    expect(blockAt(lines, 13)).toEqual({ start: 10, end: 15 });
  });

  it("moves a paragraph past its neighbour, keeping the gap", () => {
    const m = moveBlock(doc("A\n\nB\nb\n\nC"), 2, -1)!;
    expect(m.lines.join("\n")).toBe("B\nb\n\nA\n\nC");
    expect(m.moved).toEqual({ start: 0, end: 2 });

    const d = moveBlock(doc("A\n\nB\nb\n\nC"), 0, 1)!;
    expect(d.lines.join("\n")).toBe("B\nb\n\nA\n\nC");
    expect(d.moved).toEqual({ start: 3, end: 4 });
  });

  it("swaps list items, taking nested items along", () => {
    const m = moveBlock(doc("- a\n  - a1\n- b"), 2, -1)!;
    expect(m.lines.join("\n")).toBe("- b\n- a\n  - a1");
  });

  it("stops at the edges", () => {
    expect(moveBlock(doc("A\n\nB"), 0, -1)).toBeNull();
    expect(moveBlock(doc("A\n\nB"), 2, 1)).toBeNull();
  });
});

describe("sections", () => {
  const essay = "# Essay\n\n## One\nbody 1\n\n### One.a\nsub\n\n## Two\nbody 2\n\n## Three\nbody 3";

  it("finds the section around a line", () => {
    expect(sectionAt(doc(essay), 3)).toEqual({ start: 2, end: 8 });
    expect(sectionAt(doc("intro\n# H"), 0)).toBeNull();
    expect(ownSectionText(doc(essay), 3)).toBe("## One\nbody 1\n");
  });

  it("moves a section down past its sibling, subsections and all", () => {
    const m = moveSection(doc(essay), 3, 1)!;
    expect(m.lines.join("\n")).toBe("# Essay\n\n## Two\nbody 2\n\n## One\nbody 1\n\n### One.a\nsub\n\n## Three\nbody 3");
    expect(m.lines[m.moved.start]).toBe("## One");
  });

  it("moves a section up, and to the end without a trailing gap", () => {
    const up = moveSection(doc(essay), 12, -1)!;
    expect(up.lines.join("\n")).toBe("# Essay\n\n## One\nbody 1\n\n### One.a\nsub\n\n## Three\nbody 3\n\n## Two\nbody 2");
    expect(up.lines[up.moved.start]).toBe("## Three");
  });

  it("doesn't leave its parent", () => {
    expect(moveSection(doc(essay), 6, 1)).toBeNull();
    expect(moveSection(doc(essay), 6, -1)).toBeNull();
    expect(moveSection(doc(essay), 0, 1)).toBeNull();
  });
});

describe("sections deep inside", () => {
  it("move with every level of subsection", () => {
    const deep = "## A\na\n\n### A1\na1\n\n#### A1x\nx\n\n###### A1x6\nsix\n\n## B\nb";
    const m = moveSection(doc(deep), 0, 1)!;
    expect(m.lines.join("\n")).toBe("## B\nb\n\n## A\na\n\n### A1\na1\n\n#### A1x\nx\n\n###### A1x6\nsix");
  });
});

describe("headings", () => {
  it("lists headings with lines and parents", async () => {
    const { headings, parentOf } = await import("./structure");
    const list = headings("# T\n\n## A ##\n```\n# no\n```\n### A1\n## B");
    expect(list).toEqual([
      { level: 1, text: "T", line: 1 },
      { level: 2, text: "A", line: 3 },
      { level: 3, text: "A1", line: 7 },
      { level: 2, text: "B", line: 8 },
    ]);
    expect([0, 1, 2, 3].map((i) => parentOf(list, i))).toEqual([-1, 0, 1, 0]);
  });
});
