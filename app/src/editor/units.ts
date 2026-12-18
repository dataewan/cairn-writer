// The units modal editing steps between, as a hierarchy: sections hold blocks (paragraphs, list
// items, tables, code), blocks hold sentences, and sentences hold links. Pure functions over the
// document's text, with character offsets.

import { blockAt, headingLevel, sectionFrom } from "./structure";

/** Words are the smallest units; a link counts as one word, with its own level so it can be told apart. */
export type Level = "section" | "block" | "sentence" | "word" | "link";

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

/**
 * A link, in any form a note uses: [[wiki]], [text](url) (one level of brackets allowed inside the
 * url, as in Wikipedia's), <https://autolink>, or a bare https:// or www. address (not ending in
 * punctuation). Not images.
 */
export const LINK = /\[\[[^\]\n]+\]\]|(?<!!)\[[^\]\n]*\]\((?:[^()\s]|\([^()\s]*\))*(?:\s+"[^"\n]*")?\)|<(?:https?|mailto):[^>\s]+>|(?<![\w(<\/])(?:https?:\/\/|www\.)[^\s<>()\[\]]*(?:\([^\s()]*\)[^\s<>()\[\]]*)*[^\s<>()\[\].,;:!?'"’”*_]/g;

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
    if (block.level !== "block") return block;
    // For a run of blocks, the last one's nested items count too.
    let to = block.to;
    for (const b of this.blocks) if (b.from >= block.from && b.from <= block.to) to = Math.max(to, this.fullTo.get(b.from) ?? b.to);
    return { ...block, to };
  }

  /**
   * What holds a unit, for telling siblings apart (J K move only a run of siblings): a word's sentence, a
   * sentence's block, a list item's parent item (or else its section), a section's parent section.
   */
  container(u: Unit): Unit | null {
    if (u.level === "block") {
      let best: Unit | null = null;
      for (const b of this.blocks) if (b.from < u.from && u.to <= this.full(b).to) best = b;
      return best ?? this.sectionAround(u.from, u.to, false) ?? null;
    }
    return this.out(u);
  }

  /** The next (1) or previous (-1) unit at the same level in the same container, for extending a selection. */
  sibling(u: Unit, dir: 1 | -1): Unit | null {
    const home = this.container(u);
    const same = (x: Unit) => {
      const c = this.container(x);
      return c?.from === home?.from && c?.to === home?.to;
    };
    const level = u.level === "link" ? "word" : u.level;
    const list = this.all(level).filter((x) => (dir === 1 ? x.from > u.from : x.from < u.from));
    // Past a list item's nested items, to the next item at its level.
    const candidates = dir === 1 ? list : list.reverse();
    return candidates.find((x) => x.level === u.level || (level === "word" && (x.level === "word" || x.level === "link")) ? same(x) : false) ?? null;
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

  /** The links inside a range: Markdown, [[wiki]], autolinks and bare web addresses (not images). */
  links(range: { from: number; to: number }): Unit[] {
    const out: Unit[] = [];
    const slice = this.text.slice(range.from, range.to);
    for (const m of slice.matchAll(LINK)) out.push({ level: "link", from: range.from + m.index, to: range.from + m.index + m[0].length });
    return out;
  }

  /** A sentence's words: runs of letters and digits (with ' or - inside), with each link and `code` span counting as one. */
  words(sentence: Unit): Unit[] {
    const out: Unit[] = [];
    const slice = this.text.slice(sentence.from, sentence.to);
    const word = new RegExp(`${LINK.source}|\`[^\`\n]+\`|[\\p{L}\\p{N}]+(?:['’-][\\p{L}\\p{N}]+)*`, "gu");
    for (const m of slice.matchAll(word)) {
      out.push({ level: new RegExp(`^(?:${LINK.source})$`, "u").test(m[0]) ? "link" : "word", from: sentence.from + m.index, to: sentence.from + m.index + m[0].length });
    }
    return out;
  }

  allWords(): Unit[] {
    return this.allSentences().flatMap((s) => this.words(s));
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
      // Links are words too, so moving from one goes to the next word.
      case "word":
      case "link":
        return this.allWords();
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

  /**
   * Where a selection of several grows to, from its end `u`: as j and k move, except that a
   * section grows past its own subsections (they're already in it). Down, the first section after
   * it; up, the nearest section before it at its level or above (which may be the one holding it).
   */
  extendStep(u: Unit, dir: 1 | -1): Unit | null {
    if (u.level === "link") return this.step({ ...u, level: "word" }, dir);
    if (u.level !== "section") return this.step(u, dir);
    const depth = this.section(u.from)?.depth ?? 1;
    if (dir === 1) return this.sections.find((s) => s.from >= u.to) ?? null;
    let best: Unit | null = null;
    for (const s of this.sections) if (s.from < u.from && s.depth <= depth) best = s;
    return best;
  }

  /** The unit at the same level after (1) or before (-1) `u`. Sections go through every heading in order, as in the outline. */
  step(u: Unit, dir: 1 | -1): Unit | null {
    const list = this.all(u.level);
    if (dir === 1) return list.find((x) => x.from > u.from) ?? null;
    return [...list].reverse().find((x) => x.from < u.from) ?? null;
  }

  /** The unit holding `u`, one level up. */
  out(u: Unit): Unit | null {
    switch (u.level) {
      case "word":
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

  /** The first unit inside `u`, one level down: a section's first paragraph (or first subsection), a block's first sentence, a sentence's first word. */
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
        return this.words(u)[0] ?? null;
      case "word":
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
