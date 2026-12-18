// The units modal editing steps between, as a hierarchy: sections hold blocks (paragraphs, list
// items, tables, code), blocks hold sentences, and sentences hold links. Pure functions over the
// document's text, with character offsets.

import { blockAt, headingLevel, sectionFrom } from "./structure";

export type Level = "section" | "block" | "sentence" | "link";

export type Unit = { level: Level; from: number; to: number };

type Section = Unit & { depth: number; /** Where the heading line ends. */ headingEnd: number };

/** Character offset where each line starts. */
function lineStarts(lines: string[]): number[] {
  const starts: number[] = [];
  let at = 0;
  for (const line of lines) {
    starts.push(at);
    at += line.length + 1;
  }
  return starts;
}

/** The end of line range `[start, end)` as an offset, leaving off trailing blank lines. */
function endOf(lines: string[], starts: number[], start: number, end: number): number {
  let last = end - 1;
  while (last > start && lines[last].trim() === "") last--;
  return starts[last] + lines[last].length;
}

const isCode = (line: string) => /^\s*(```|~~~)/.test(line);

export class Units {
  readonly sections: Section[] = [];
  readonly blocks: Unit[] = [];
  private sentenceCache = new Map<number, Unit[]>();
  /** Where a list item ends including the items nested in it, when that's further than its own text. */
  private fullTo = new Map<number, number>();

  constructor(readonly text: string) {
    const lines = text.split("\n");
    const starts = lineStarts(lines);
    for (let i = 0; i < lines.length; ) {
      const line = lines[i];
      if (line.trim() === "") {
        i++;
        continue;
      }
      // Fenced code is skipped as one block below, so a # inside it is never a heading here.
      const depth = headingLevel(line);
      if (depth) {
        const r = sectionFrom(lines, i);
        this.sections.push({ level: "section", from: starts[i], to: endOf(lines, starts, r.start, r.end), depth, headingEnd: starts[i] + line.length });
        i++;
        continue;
      }
      const r = blockAt(lines, i) ?? { start: i, end: i + 1 };
      this.blocks.push({ level: "block", from: starts[r.start], to: endOf(lines, starts, r.start, r.end) });
      // Items nested in a list item are units too.
      if (LIST_MARKER.test(line)) {
        for (let k = r.start + 1; k < r.end; k++) {
          if (!LIST_MARKER.test(lines[k])) continue;
          const nested = blockAt(lines, k);
          if (nested) this.blocks.push({ level: "block", from: starts[nested.start], to: endOf(lines, starts, nested.start, nested.end) });
        }
      }
      i = Math.max(r.end, i + 1);
    }
    // A list item is selected as just its own text; its nested items are remembered, so moving
    // or cutting it takes them along.
    this.blocks.forEach((b, i) => {
      const child = this.blocks[i + 1];
      if (child && child.from < b.to) {
        let end = child.from;
        while (end > b.from && /\s/.test(text[end - 1])) end--;
        this.fullTo.set(b.from, b.to);
        b.to = end;
      }
    });
  }

  /** A block with the list items nested in it. */
  full(block: Unit): Unit {
    return block.level === "block" ? { ...block, to: this.fullTo.get(block.from) ?? block.to } : block;
  }

  /** The innermost block holding `from..to`. */
  private blockAround(from: number, to: number): Unit | undefined {
    let best: Unit | undefined;
    for (const b of this.blocks) if (b.from <= from && to <= b.to) best = b;
    return best;
  }

  /** A block's sentences; none for code or tables. */
  sentences(block: Unit): Unit[] {
    const cached = this.sentenceCache.get(block.from);
    if (cached) return cached;
    const out = splitSentences(this.text, block);
    this.sentenceCache.set(block.from, out);
    return out;
  }

  allSentences(): Unit[] {
    return this.blocks.flatMap((b) => this.sentences(b));
  }

  /** The links inside a range, Markdown or [[wiki]] style (not images). */
  links(range: { from: number; to: number }): Unit[] {
    const out: Unit[] = [];
    const slice = this.text.slice(range.from, range.to);
    for (const m of slice.matchAll(/\[\[[^\]\n]+\]\]|(?<!!)\[[^\]\n]*\]\([^)\n]*\)/g)) out.push({ level: "link", from: range.from + m.index, to: range.from + m.index + m[0].length });
    return out;
  }

  allLinks(): Unit[] {
    return this.blocks.filter((b) => !isCode(this.text.slice(b.from, b.to))).flatMap((b) => this.links(b));
  }

  private all(level: Level): Unit[] {
    switch (level) {
      case "section":
        return this.sections;
      case "block":
        return this.blocks;
      case "sentence":
        return this.allSentences();
      case "link":
        return this.allLinks();
    }
  }

  private section(from: number): Section | undefined {
    return this.sections.find((s) => s.from === from);
  }

  /** The innermost section holding `u` (itself, if it's a section). */
  sectionOf(u: Unit): Unit | null {
    return this.sectionAround(u.from, u.to, false) ?? null;
  }

  /** The first (1) or last (-1) unit at `u`'s level. */
  end(u: Unit, which: 1 | -1): Unit | null {
    const list = this.all(u.level);
    return (which === 1 ? list[list.length - 1] : list[0]) ?? null;
  }

  /** The innermost section holding `from..to` (other than one starting exactly there, if `strict`). */
  private sectionAround(from: number, to: number, strict: boolean): Section | undefined {
    let best: Section | undefined;
    for (const s of this.sections) {
      if (s.from <= from && to <= s.to && !(strict && s.from === from) && (!best || s.depth > best.depth)) best = s;
    }
    return best;
  }

  /** The unit to start on at `pos`: the block there, else the section, else the next block. */
  at(pos: number): Unit | null {
    const block = this.blockAround(pos, pos);
    if (block) return block;
    const section = this.sectionAround(pos, pos, false);
    if (section) return section;
    return this.blocks.find((b) => b.from >= pos) ?? this.blocks[this.blocks.length - 1] ?? null;
  }

  /** The unit at the same level after (1) or before (-1) `u`; a section moves among sections at its level or above. */
  step(u: Unit, dir: 1 | -1): Unit | null {
    let list = this.all(u.level);
    if (u.level === "section") {
      const depth = this.section(u.from)?.depth ?? 1;
      list = this.sections.filter((s) => s.depth <= depth);
    }
    if (dir === 1) return list.find((x) => x.from > u.from) ?? null;
    return [...list].reverse().find((x) => x.from < u.from) ?? null;
  }

  /** The unit holding `u`, one level up. */
  out(u: Unit): Unit | null {
    switch (u.level) {
      case "link":
        return this.allSentences().find((s) => s.from <= u.from && u.to <= s.to) ?? this.blockAround(u.from, u.to) ?? null;
      case "sentence":
        return this.blockAround(u.from, u.to) ?? null;
      case "block":
        return this.sectionAround(u.from, u.to, false) ?? null;
      case "section":
        return this.sectionAround(u.from, u.to, true) ?? null;
    }
  }

  /** The first unit inside `u`, one level down: a section's first paragraph (or first subsection), a block's first sentence, a sentence's first link. */
  into(u: Unit): Unit | null {
    switch (u.level) {
      case "section": {
        const s = this.section(u.from);
        if (!s) return null;
        const sub = this.sections.find((x) => x.from > s.from && x.to <= s.to);
        const block = this.blocks.find((b) => b.from > s.headingEnd && b.to <= s.to && (!sub || b.from < sub.from));
        return block ?? sub ?? null;
      }
      case "block":
        return this.sentences(u)[0] ?? null;
      case "sentence":
        return this.links(u)[0] ?? null;
      case "link":
        return null;
    }
  }
}

const LIST_MARKER = /^\s*([-*+]|\d+[.)])\s+/;

/** Splits a block into sentences: ending at . ! ? or … before a space or the end, and at list items. */
function splitSentences(text: string, block: Unit): Unit[] {
  const body = text.slice(block.from, block.to);
  if (isCode(body) || body.trimStart().startsWith("|")) return [];
  const out: Unit[] = [];
  let start = -1;
  let depth = 0; // inside [...] or (...), where full stops don't end sentences
  const close = (end: number) => {
    if (start < 0) return;
    let e = end;
    while (e > start && /\s/.test(body[e - 1])) e--;
    if (e > start) out.push({ level: "sentence", from: block.from + start, to: block.from + e });
    start = -1;
  };
  for (let i = 0; i < body.length; i++) {
    // A list marker at the start of a line starts a new sentence after it.
    if (i === 0 || body[i - 1] === "\n") {
      const m = LIST_MARKER.exec(body.slice(i));
      if (m) {
        close(i);
        i += m[0].length - 1;
        continue;
      }
    }
    const c = body[i];
    if (start < 0) {
      if (/\s/.test(c)) continue;
      start = i;
    }
    if (c === "[" || c === "(") depth++;
    else if ((c === "]" || c === ")") && depth > 0) depth--;
    else if (depth === 0 && /[.!?…]/.test(c)) {
      let j = i + 1;
      while (j < body.length && /[.!?…"'’”)\]*_]/.test(body[j])) j++;
      if (j === body.length || /\s/.test(body[j])) {
        close(j);
        i = j - 1;
      }
    }
  }
  close(body.length);
  return out;
}
