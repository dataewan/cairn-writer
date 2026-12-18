import { describe, expect, it } from "vitest";
import { Units, type Unit } from "./units";

const doc = [
  "Intro line before any heading.", // 0
  "",
  "# Essay",
  "",
  "First point. It links to [a note](./202001010900-a.md) and [[b]]. Done!",
  "",
  "- one item. Two.",
  "- [link item](./x.md)",
  "",
  "## Part A",
  "",
  "Para in A, e.g. this (see [x](./x.md). ok).",
  "",
  "```",
  "# not a heading",
  "```",
  "",
  "## Part B",
  "",
  "Para in B.",
  "",
  "# Next",
  "",
  "Last.",
].join("\n");

const u = new Units(doc);
const text = (x: Unit | null) => (x ? doc.slice(x.from, x.to) : null);
const section = (heading: string) => u.sections.find((s) => doc.slice(s.from).startsWith(heading))!;
const block = (start: string) => u.blocks.find((b) => doc.slice(b.from).startsWith(start))!;

describe("units", () => {
  it("finds sections, ignoring # in code", () => {
    expect(u.sections.map((s) => doc.slice(s.from, s.headingEnd))).toEqual(["# Essay", "## Part A", "## Part B", "# Next"]);
    expect(text(section("# Essay"))!.endsWith("Para in B.")).toBe(true);
  });

  it("finds blocks: paragraphs, list items and code", () => {
    expect(u.blocks.map((b) => text(b)!.split("\n")[0])).toEqual([
      "Intro line before any heading.",
      "First point. It links to [a note](./202001010900-a.md) and [[b]]. Done!",
      "- one item. Two.",
      "- [link item](./x.md)",
      "Para in A, e.g. this (see [x](./x.md). ok).",
      "```",
      "Para in B.",
      "Last.",
    ]);
  });

  it("splits sentences, not inside brackets, and after list markers", () => {
    expect(u.sentences(block("First point")).map(text)).toEqual(["First point.", "It links to [a note](./202001010900-a.md) and [[b]].", "Done!"]);
    expect(u.sentences(block("- one")).map(text)).toEqual(["one item.", "Two."]);
    expect(u.sentences(block("Para in A")).map(text)).toEqual(["Para in A, e.g.", "this (see [x](./x.md). ok)."]);
    expect(u.sentences(block("```"))).toEqual([]);
  });

  it("finds links in a sentence", () => {
    const s = u.sentences(block("First point"))[1];
    expect(u.links(s).map(text)).toEqual(["[a note](./202001010900-a.md)", "[[b]]"]);
  });
});

describe("stepping in and out", () => {
  it("goes from a section to its first paragraph, then sentence, then link", () => {
    const p = u.into(section("# Essay"));
    expect(text(p)).toMatch(/^First point/);
    const s = u.into(p!);
    expect(text(s)).toBe("First point.");
    expect(u.into(s!)).toBeNull();
    const linked = u.step(s!, 1)!;
    expect(text(u.into(linked))).toBe("[a note](./202001010900-a.md)");
  });

  it("goes into a subsection when a section has no paragraphs of its own", () => {
    const d = new Units("# Top\n\n## Sub\n\nText.");
    expect(d.text.slice(d.into(d.sections[0])!.from)).toMatch(/^## Sub/);
  });

  it("steps out: link to sentence, sentence to paragraph, paragraph to section, section to its parent", () => {
    const link = u.links(block("First point"))[0];
    const s = u.out(link)!;
    expect(text(s)).toMatch(/^It links/);
    expect(text(u.out(s))).toMatch(/^First point/);
    expect(u.out(block("Para in A"))!.from).toBe(section("## Part A").from);
    expect(u.out(section("## Part A"))!.from).toBe(section("# Essay").from);
    expect(u.out(section("# Essay"))).toBeNull();
    expect(u.out(block("Intro"))).toBeNull();
  });
});

describe("stepping up and down", () => {
  it("moves through paragraphs, across sections", () => {
    expect(text(u.step(block("- [link item]"), 1))).toMatch(/^Para in A/);
    expect(text(u.step(block("Intro"), -1))).toBeNull();
  });

  it("moves through sentences and links across paragraphs", () => {
    const last = u.sentences(block("First point"))[2];
    expect(text(u.step(last, 1))).toBe("one item.");
    const firstLink = u.links(block("First point"))[1];
    expect(text(u.step(firstLink, 1))).toBe("[link item](./x.md)");
  });

  it("moves sections among those at the same level or above", () => {
    expect(u.step(section("## Part A"), 1)!.from).toBe(section("## Part B").from);
    expect(u.step(section("## Part B"), 1)!.from).toBe(section("# Next").from);
    expect(u.step(section("# Essay"), 1)!.from).toBe(section("# Next").from);
    expect(u.step(section("# Next"), -1)!.from).toBe(section("# Essay").from);
  });

  it("starts on the paragraph at the cursor", () => {
    expect(text(u.at(doc.indexOf("Para in B") + 3))).toBe("Para in B.");
    expect(u.at(doc.indexOf("## Part A"))!.level).toBe("section");
  });
});

describe("nested list items", () => {
  const list = "- one. More.\n  - one a\n  - one b\n- two";
  const n = new Units(list);
  const t = (x: Unit | null) => (x ? list.slice(x.from, x.to) : null);

  it("are units of their own, selected as just their own text", () => {
    expect(n.blocks.map(t)).toEqual(["- one. More.", "  - one a", "  - one b", "- two"]);
    expect(t(n.full(n.blocks[0]))).toBe("- one. More.\n  - one a\n  - one b");
    expect(t(n.step(n.blocks[1], -1))).toBe("- one. More.");
    expect(t(n.step(n.blocks[0], 1))).toBe("  - one a");
    expect(t(n.at(list.indexOf("one b")))).toBe("  - one b");
  });

  it("give a parent only its own sentences", () => {
    expect(n.sentences(n.blocks[0]).map(t)).toEqual(["one.", "More."]);
    expect(n.allSentences().map(t)).toEqual(["one.", "More.", "one a", "one b", "two"]);
  });
});
