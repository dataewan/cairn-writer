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
  it("goes from a section to its first paragraph, then sentence, then word", () => {
    const p = u.into(section("# Essay"));
    expect(text(p)).toMatch(/^First point/);
    const s = u.into(p!);
    expect(text(s)).toBe("First point.");
    const w = u.into(s!);
    expect(text(w)).toBe("First");
    expect(u.into(w!)).toBeNull();
  });

  it("counts a link as one word", () => {
    const linked = u.sentences(block("First point"))[1];
    expect(u.words(linked).map((w) => [text(w), w.level])).toEqual([
      ["It", "word"],
      ["links", "word"],
      ["to", "word"],
      ["[a note](./202001010900-a.md)", "link"],
      ["and", "word"],
      ["[[b]]", "link"],
    ]);
  });

  it("keeps hyphens and apostrophes inside words", () => {
    const d = new Units("It’s a well-known idea.");
    expect(d.words(d.allSentences()[0]).map((w) => d.text.slice(w.from, w.to))).toEqual(["It’s", "a", "well-known", "idea"]);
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

  it("moves through sentences and words across paragraphs", () => {
    const last = u.sentences(block("First point"))[2];
    expect(text(u.step(last, 1))).toBe("one item.");
    const lastLink = u.links(block("First point"))[1];
    expect(text(u.step(lastLink, 1))).toBe("Done");
    expect(text(u.out(lastLink))).toMatch(/^It links/);
  });

  it("moves through every heading in order, as in the outline", () => {
    expect(u.step(section("## Part A"), 1)!.from).toBe(section("## Part B").from);
    expect(u.step(section("## Part B"), 1)!.from).toBe(section("# Next").from);
    expect(u.step(section("# Essay"), 1)!.from).toBe(section("## Part A").from);
    expect(u.step(section("# Next"), -1)!.from).toBe(section("## Part B").from);
    expect(u.step(section("## Part B"), -1)!.from).toBe(section("## Part A").from);
    // From a first subsection, up to its parent.
    expect(u.step(section("## Part A"), -1)!.from).toBe(section("# Essay").from);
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

describe("siblings, for selecting several", () => {
  const d = "# A\n\nOne. Two. Three.\n\nNext para.\n\n- item\n  - nested\n- item two\n\n## Sub\n\nIn sub.\n\n# B";
  const n = new Units(d);
  const t = (x: Unit | null) => (x ? d.slice(x.from, x.to) : null);
  const para = n.blocks[0];

  it("words and sentences stay within their sentence and paragraph", () => {
    const [one, two, three] = n.sentences(para);
    expect(t(n.sibling(one, 1))).toBe(t(two));
    expect(n.sibling(three, 1)).toBeNull();
    const words = n.words(one);
    expect(n.sibling(words[words.length - 1], 1)).toBeNull();
  });

  it("paragraphs stay within their section, skipping a list item's nested items", () => {
    expect(t(n.sibling(para, 1))).toBe("Next para.");
    const item = n.blocks.find((b) => t(b) === "- item")!;
    expect(t(n.sibling(item, 1))).toBe("- item two");
    expect(n.sibling(n.blocks.find((b) => t(b) === "  - nested")!, 1)).toBeNull();
    expect(n.sibling(n.blocks.find((b) => t(b) === "- item two")!, 1)).toBeNull();
  });

  it("sections stay within their parent", () => {
    const sub = n.sections.find((s) => d.slice(s.from).startsWith("## Sub"))!;
    expect(n.sibling(sub, 1)).toBeNull();
    expect(t(n.sibling(n.sections[0], 1))).toBe("# B");
  });
});

describe("extending a selection of sections", () => {
  const d = "# A\n\nText.\n\n## A1\n\nx\n\n## A2\n\ny\n\n# B\n\nz\n\n# C";
  const u = new Units(d);
  const sec = (h: string) => u.sections.find((s) => d.slice(s.from).startsWith(h + "\n") || d.slice(s.from) === h)!;
  const name = (x: Unit | null) => x && d.slice(x.from, d.indexOf("\n", x.from) < 0 ? undefined : d.indexOf("\n", x.from));

  it("grows down past a section's own subsections, and across parents", () => {
    expect(name(u.extendStep(sec("# A"), 1))).toBe("# B");
    expect(name(u.extendStep(sec("## A2"), 1))).toBe("# B");
    expect(name(u.extendStep(sec("# B"), 1))).toBe("# C");
  });

  it("grows up to the nearest section at its level or above", () => {
    expect(name(u.extendStep(sec("# B"), -1))).toBe("# A");
    expect(name(u.extendStep(sec("## A2"), -1))).toBe("## A1");
    expect(name(u.extendStep(sec("## A1"), -1))).toBe("# A");
  });
});
