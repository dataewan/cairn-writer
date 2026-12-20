import { describe, expect, it } from "vitest";
import { WRAPS, cut, findAll, headingItems, nextMatch, surround, unwrap, indentItem, indentItems, linkIn, linkUnit, moveRun, moveUnit, noteFrom, paste, shiftHeadings, unitAt, renumberLists, toggleListKind } from "./actions";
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
    expect(indentItem("1. one\n2. two", 7, 1, "block")!.text).toBe("1. one\n   - two");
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

describe("notes and links from units", () => {
  const text = "# Ideas\n\nA short point.\n\nThis paragraph is long enough that it should move into the note rather than be its title.\n\n- item with [a link](./202001010900-a.md)";
  const u = new Units(text);
  const b = (start: string) => u.blocks.find((x) => text.slice(x.from).startsWith(start))!;

  it("Space n on a section keeps the heading and moves its text into the note", () => {
    const n = noteFrom(text, u.sections[0])!;
    expect(n.title).toBe("Ideas");
    expect(n.body!.startsWith("A short point.")).toBe(true);
    expect(text.slice(0, n.from) + n.before + "[Ideas](./x.md)" + text.slice(n.to)).toBe("# Ideas\n\n[Ideas](./x.md)");
  });

  it("Space n on a short paragraph uses it as the title; a long one becomes the body", () => {
    const short = noteFrom(text, b("A short"))!;
    expect(short.title).toBe("A short point.");
    expect(short.body).toBeUndefined();
    expect(noteFrom(text, b("This paragraph"))).toMatchObject({ title: "", body: expect.stringContaining("long enough") });
  });

  it("Space n on a list item keeps the marker", () => {
    const n = noteFrom(text, b("- item"))!;
    expect(text.slice(n.from, n.to)).toBe("item with [a link](./202001010900-a.md)");
  });

  it("Space l links a unit's words, or repoints a link", () => {
    const change = linkUnit(text, b("A short"), "202001020000-b");
    expect(change.insert).toBe("[A short point.](./202001020000-b.md)");
    const link = u.links(b("- item"))[0];
    expect(linkUnit(text, link, "202001020000-b").insert).toBe("[a link](./202001020000-b.md)");
    expect(linkUnit("See [[old|words]].", { level: "link", from: 4, to: 17 }, "c").insert).toBe("[words](./c.md)");
  });

  it("finds the link in a unit", () => {
    expect(linkIn(text, b("- item"))!.href).toBe("./202001010900-a.md");
    expect(linkIn("Go [[202001010900-a]] now", { level: "sentence", from: 0, to: 25 })!.href).toBe("./202001010900-a.md");
    expect(linkIn(text, b("A short"))).toBeNull();
  });
});

describe("words", () => {
  it("d cuts a word with the space after it, or before it when punctuation follows", () => {
    const text = "One big point.";
    expect(cut(text, { level: "word", from: 4, to: 7 }).text).toBe("One point.");
    expect(cut(text, { level: "word", from: 8, to: 13 }).text).toBe("One big.");
  });
});

describe("several units", () => {
  const text = "# A\n\nOne.\n\nTwo.\n\nThree.\n\n# B\n\nIn B.";
  const u = new Units(text);
  const [one, two, three] = u.blocks;

  it("J moves a run of paragraphs down together", () => {
    const e = moveRun(text, [one, two], 1)!;
    expect(e.text).toBe("# A\n\nThree.\n\nOne.\n\nTwo.\n\n# B\n\nIn B.");
    expect(e.text.slice(e.select!.from, e.select!.to)).toBe("One.\n\nTwo.");
  });

  it("K moves a run up together, and stops at the top of its section", () => {
    const e = moveRun(text, [two, three], -1)!;
    expect(e.text).toBe("# A\n\nTwo.\n\nThree.\n\nOne.\n\n# B\n\nIn B.");
    expect(moveRun(text, [one, two], -1)).toBeNull();
  });

  it("> indents several list items, and < brings them back", () => {
    const list = "- a\n- b\n- c";
    const lu = new Units(list);
    const e = indentItems(list, lu.blocks.slice(1), 1)!;
    expect(e.text).toBe("- a\n  - b\n  - c");
    const back = indentItems(e.text, new Units(e.text).blocks.slice(1), -1)!;
    expect(back.text).toBe(list);
  });

  it("Space n on several sections moves them all into the note", () => {
    const n = noteFrom(text, { level: "section", from: 0, to: text.length }, true)!;
    expect(n.title).toBe("");
    expect(n.body!.startsWith("# A")).toBe(true);
  });
});

describe("moving subsections between sections", () => {
  const text = "# A\n\nAbout A.\n\n## A1\n\nIn A1.\n\n## A2\n\nIn A2.\n\n# B\n\nAbout B.\n\n## B1\n\nIn B1.";
  const u = new Units(text);
  const sec = (h: string) => u.sections.find((s) => text.slice(s.from).startsWith(h))!;

  it("J on a last subsection moves it into the next section, after that section's own text", () => {
    const e = moveUnit(text, sec("## A2"), 1)!;
    expect(e.text).toBe("# A\n\nAbout A.\n\n## A1\n\nIn A1.\n\n# B\n\nAbout B.\n\n## A2\n\nIn A2.\n\n## B1\n\nIn B1.");
    expect(e.text.slice(e.select!.from, e.select!.to)).toBe("## A2\n\nIn A2.");
  });

  it("K on a first subsection moves it into the end of the section before its parent", () => {
    const e = moveUnit(text, sec("## B1"), -1)!;
    expect(e.text).toBe("# A\n\nAbout A.\n\n## A1\n\nIn A1.\n\n## A2\n\nIn A2.\n\n## B1\n\nIn B1.\n\n# B\n\nAbout B.");
    expect(e.text.slice(e.select!.from, e.select!.to)).toBe("## B1\n\nIn B1.");
  });

  it("still swaps with a sibling when there is one, and stops at the ends", () => {
    expect(moveUnit(text, sec("## A1"), 1)!.text).toContain("## A2\n\nIn A2.\n\n## A1\n\nIn A1.\n\n# B");
    expect(moveUnit(text, sec("## A1"), -1)).toBeNull();
    expect(moveUnit(text, sec("## B1"), 1)).toBeNull();
  });
});

describe("gd finds every kind of link", () => {
  const href = (text: string) => linkIn(text, { level: "block", from: 0, to: text.length })?.href;
  it("bare and angle-bracket web addresses", () => {
    expect(href("Watch https://www.youtube.com/watch?v=rECHcoGIJNU&t=466 later.")).toBe("https://www.youtube.com/watch?v=rECHcoGIJNU&t=466");
    expect(href("See https://example.com/a.")).toBe("https://example.com/a");
    expect(href("(see https://example.com/x)")).toBe("https://example.com/x");
    expect(href("At www.example.com, today")).toBe("https://www.example.com");
    expect(href("Mail <mailto:a@b.com> now")).toBe("mailto:a@b.com");
  });
  it("Markdown links with brackets, titles or angle brackets in the address", () => {
    expect(href("[Foo](https://en.wikipedia.org/wiki/Foo_(bar)) yes")).toBe("https://en.wikipedia.org/wiki/Foo_(bar)");
    expect(href('[A](./202001010900-a.md "A note")')).toBe("./202001010900-a.md");
    expect(href("[A](<./202001010900-a.md>)")).toBe("./202001010900-a.md");
  });
  it("wiki links with a heading or label", () => {
    expect(href("[[202001010900-a#Part|label]]")).toBe("./202001010900-a.md");
  });
  it("a bare address is one word, a link", () => {
    const text = "Watch https://example.com/a.b?c=d now.";
    const u = new Units(text);
    const words = u.words(u.sentences(u.blocks[0])[0]);
    expect(words.map((w) => [text.slice(w.from, w.to), w.level])).toEqual([["Watch", "word"], ["https://example.com/a.b?c=d", "link"], ["now", "word"]]);
  });
});

describe("Space h: the heading list", () => {
  it("lists every heading with its level", () => {
    const text = "# A\n\nText.\n\n## A1 ##\n\n# B";
    expect(headingItems(text).map((h) => `${h.depth}${h.title}@${h.from}`)).toEqual(["1A@0", "2A1@12", "1B@22"]);
  });
});

describe("a selection across parents", () => {
  it("J and K leave a run that isn't all siblings where it is", () => {
    const text = "# A\n\nOne.\n\n# B\n\nTwo.\n\nThree.";
    const u = new Units(text);
    expect(moveRun(text, [u.blocks[0], u.blocks[1]], 1)).toBeNull();
  });
});

describe("ms and md: surround", () => {
  const one = (text: string, level: Unit["level"], words: string): Unit => ({ level, from: text.indexOf(words), to: text.indexOf(words) + words.length });
  const sel = (e: ReturnType<typeof surround>) => e!.text.slice(e!.select!.from, e!.select!.to);

  it("wraps a word, keeping the wrapped word selected", () => {
    const text = "A big idea.";
    const e = surround(text, [one(text, "word", "big")], WRAPS["*"])!;
    expect(e.text).toBe("A **big** idea.");
    expect(sel(e)).toBe("**big**");
    expect(surround(text, [one(text, "word", "big")], WRAPS['"'])!.text).toBe("A “big” idea.");
  });

  it("wraps a paragraph's words, not its list marker, and a section's heading text", () => {
    expect(surround("- an item", [{ level: "block", from: 0, to: 9 }], WRAPS["_"])!.text).toBe("- _an item_");
    expect(surround("## Part ##\n\nText.", [{ level: "section", from: 0, to: 17 }], WRAPS["*"])!.text).toBe("## **Part** ##\n\nText.");
  });

  it("wraps several words as one, a paragraph at a time", () => {
    const text = "One two.\n\nThree four.";
    const run = [one(text, "word", "two"), one(text, "word", "Three")];
    expect(surround(text, run, WRAPS["*"])!.text).toBe("One **two.**\n\n**Three** four.");
  });

  it("md unlinks a link, keeping its text", () => {
    const text = "See [the note](./202001010900-a.md) now.";
    const link = one(text, "link", "[the note](./202001010900-a.md)");
    const e = unwrap(text, link)!;
    expect(e.text).toBe("See the note now.");
    expect(sel(e)).toBe("the note");
    expect(unwrap("Go [[202001010900-a|there]].", one("Go [[202001010900-a|there]].", "link", "[[202001010900-a|there]]"))!.text).toBe("Go there.");
    expect(unwrap("At https://example.com ok", one("At https://example.com ok", "link", "https://example.com"))).toBeNull();
  });

  it("md removes the innermost wrapping around a word", () => {
    const text = "A **big _new_ idea** here.";
    expect(unwrap(text, one(text, "word", "new"))!.text).toBe("A **big new idea** here.");
    expect(unwrap(text, one(text, "word", "idea"))!.text).toBe("A big _new_ idea here.");
    expect(unwrap("No wrapping here.", one("No wrapping here.", "word", "wrapping"))).toBeNull();
  });

  it("md removes wrapping that's part of the unit: code, or a wrapped sentence", () => {
    const text = "Run `make` now.";
    expect(unwrap(text, one(text, "word", "`make`"))!.text).toBe("Run make now.");
    expect(unwrap("**All of it.**", { level: "sentence", from: 0, to: 14 })!.text).toBe("All of it.");
  });

  it("ms then md gives back the original", () => {
    const text = "A big idea.";
    const e = surround(text, [one(text, "word", "big")], WRAPS["("])!;
    expect(unwrap(e.text, e.select!)!.text).toBe(text);
  });
});

describe("/ search", () => {
  const text = "Stories travel. stories stay. A STORY.";
  it("ignores case for lowercase searches, and matches case with a capital", () => {
    expect(findAll(text, "stor").map((m) => m.from)).toEqual([0, 16, 32]);
    expect(findAll(text, "Stor").map((m) => m.from)).toEqual([0]);
    expect(findAll(text, "")).toEqual([]);
  });
  it("n and N go round the note", () => {
    const m = findAll(text, "stor");
    expect(nextMatch(m, 0, 1)!.from).toBe(16);
    expect(nextMatch(m, 32, 1)!.from).toBe(0);
    expect(nextMatch(m, 0, -1)!.from).toBe(32);
    expect(nextMatch(m, 16, 1, true)!.from).toBe(16);
    expect(nextMatch([], 0, 1)).toBeNull();
  });
});

describe("numbering lists again", () => {
  const renumber = (text: string, at = 0) => renumberLists(text.split("\n"), at).join("\n");

  it("starts a nested list at 1, and closes up the list it left", () => {
    expect(renumber("1. one\n   2. two\n3. three")).toBe("1. one\n   1. two\n2. three");
  });

  it("counts on through nested lists, and keeps where the outer list starts", () => {
    expect(renumber("3. a\n   1. a1\n   5. a2\n9. b\n   - x\n10. c")).toBe("3. a\n   1. a1\n   2. a2\n4. b\n   - x\n5. c");
  });

  it("keeps ) as the delimiter, and leaves bullets and paragraphs alone", () => {
    expect(renumber("1) a\n1) b\n\nText.\n\n- x", 0)).toBe("1) a\n2) b\n\nText.\n\n- x");
  });

  it("nesting and un-nesting a numbered item renumbers both lists", () => {
    const list = "1. one\n2. two\n3. three";
    const nested = indentItem(list, list.indexOf("2. two"), 1, "block")!.text;
    expect(nested).toBe("1. one\n   - two\n2. three");
    expect(indentItem(nested, nested.indexOf("- two"), -1, "block")!.text).toBe(list);
  });

  it("a numbered item nested where there's no list yet becomes a bullet; joining a list, it takes that list's kind", () => {
    const list = "1. one\n2. two\n3. three";
    const nested = indentItem(list, list.indexOf("2. two"), 1, "block")!.text;
    expect(nested).toBe("1. one\n   - two\n2. three");
    const joined = "1. one\n   1. a\n2. two";
    expect(indentItem(joined, joined.indexOf("2. two"), 1, "block")!.text).toBe("1. one\n   1. a\n   2. two");
    // Moving out, it takes the kind of its new level.
    expect(indentItem(nested, nested.indexOf("- two"), -1, "block")!.text).toBe(list);
  });
});

describe("switching a list between numbers and bullets", () => {
  it("switches every item at its level, leaving nested lists be, and lines up their text", () => {
    const list = "- one\n  more of one\n  - nested\n- two";
    expect(toggleListKind(list, 0, "block")!.text).toBe("1. one\n   more of one\n   - nested\n2. two");
    const back = toggleListKind("1. one\n   more of one\n   - nested\n2. two", 0, "block")!.text;
    expect(back).toBe(list);
  });

  it("switches only the nested list when the cursor is in it", () => {
    const list = "1. one\n   - a\n   - b\n2. two";
    expect(toggleListKind(list, list.indexOf("- b"), "block")!.text).toBe("1. one\n   1. a\n   2. b\n2. two");
  });

  it("keeps checkboxes, and does nothing outside a list", () => {
    expect(toggleListKind("- [ ] a\n- [x] b", 0, "block")!.text).toBe("1. [ ] a\n2. [x] b");
    expect(toggleListKind("Just text.", 0, "block")).toBeNull();
  });
});
