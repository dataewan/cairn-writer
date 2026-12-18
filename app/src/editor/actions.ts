// What normal mode does to the selected unit: move it, change a section's heading levels, cut
// it, paste beside it. Pure functions over the text, returning the new text and where the unit
// ends up, so they're easy to test; modal.ts applies them to the editor.

import { blockAt, headingLevel, moveBlock, moveSection, moveSectionAcross } from "./structure";
import { LINK, Units, type Level, type Unit } from "./units";

/** Text in the register, and the level it was cut from, which decides how it pastes. */
export type Register = { text: string; level: Level };

export type Edit = { text: string; /** The unit to select afterwards. */ select: Unit | null };

/** The line a character offset is on, 0-based. */
const lineAt = (text: string, pos: number) => text.slice(0, pos).split("\n").length - 1;

/** The offset where line `n` (0-based) starts. */
function lineStart(lines: string[], n: number): number {
  let pos = 0;
  for (let i = 0; i < n; i++) pos += lines[i].length + 1;
  return pos;
}

/** The unit of `level` that starts at `pos` (or holds it), in `text`. */
export function unitAt(text: string, level: Level, pos: number): Unit | null {
  const units = new Units(text);
  const list = level === "section" ? units.sections : level === "block" ? units.blocks : level === "sentence" ? units.allSentences() : units.allWords();
  // The innermost one, for list items nested in each other.
  return list.find((u) => u.from === pos) ?? [...list].reverse().find((u) => u.from <= pos && pos < u.to) ?? units.at(pos);
}

/** J and K: moves a paragraph (or other block) or a section past its neighbour. */
export function moveUnit(text: string, unit: Unit, dir: 1 | -1): Edit | null {
  if (unit.level !== "block" && unit.level !== "section") return null;
  const lines = text.split("\n");
  const at = lineAt(text, unit.from);
  // A section with no sibling that way moves out of its parent into the next or previous section.
  const move = unit.level === "section" ? (moveSection(lines, at, dir) ?? moveSectionAcross(lines, at, dir)) : moveBlock(lines, at, dir);
  if (!move) return null;
  const next = move.lines.join("\n");
  return { text: next, select: unitAt(next, unit.level, lineStart(move.lines, move.moved.start)) };
}

/** < and >: every heading in a section up (-1) or down (1) a level; null if any would leave 1–6. */
export function shiftHeadings(text: string, section: Unit, by: 1 | -1): Edit | null {
  const lines = text.split("\n");
  const first = lineAt(text, section.from);
  const last = lineAt(text, section.to);
  let inCode = false;
  const changed = [...lines];
  for (let i = first; i <= last; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) inCode = !inCode;
    const level = inCode ? 0 : headingLevel(lines[i]);
    if (!level) continue;
    if (level + by < 1 || level + by > 6) return null;
    changed[i] = by > 0 ? `#${lines[i]}` : lines[i].slice(1);
  }
  const next = changed.join("\n");
  return { text: next, select: unitAt(next, "section", section.from) };
}

/**
 * d: the range to cut for a unit, taking the space that separates it from its neighbours too, so
 * no gap is left: blank lines after a paragraph or section, a space after a sentence or link.
 */
export function cutRange(text: string, unit: Unit): { from: number; to: number } {
  const big = unit.level === "block" || unit.level === "section";
  if (big) return cutLines(text, new Units(text).full(unit));
  const space = /[ \t]/;
  let to = unit.to;
  while (to < text.length && space.test(text[to])) to++;
  // The last one, or one followed by punctuation ("point." cutting "point"): take the space before it instead.
  if (to === text.length || text[to] === "\n" || to === unit.to) {
    to = unit.to;
    let from = unit.from;
    while (from > 0 && space.test(text[from - 1])) from--;
    return { from, to };
  }
  return { from: unit.from, to };
}

/** A paragraph or section with the blank lines after it (or before it, if it's last), keeping the next line's indent. */
function cutLines(text: string, unit: Unit): { from: number; to: number } {
  // Past the end of the unit's last line, then over any blank lines.
  let to = unit.to;
  if (text[to] === "\n") to++;
  for (;;) {
    const end = text.indexOf("\n", to);
    const line = text.slice(to, end < 0 ? text.length : end);
    if (end < 0 || line.trim() !== "") break;
    to = end + 1;
  }
  if (to < text.length && text.slice(to).trim() !== "") return { from: unit.from, to };
  // The last one: take the blank lines before it instead.
  let from = unit.from;
  while (from > 0 && /\s/.test(text[from - 1])) from--;
  return { from, to: text.length };
}

/** d: the text with the unit cut out, and the unit at the same level now in its place. */
export function cut(text: string, unit: Unit): Edit {
  const { from, to } = cutRange(text, unit);
  const next = text.slice(0, from) + text.slice(to);
  return { text: next, select: next.trim() ? unitAt(next, unit.level, Math.min(from, next.length)) : null };
}

/**
 * p and P: pastes the register after (1) or before (-1) a unit. Paragraphs and sections paste
 * as whole blocks, after or before the paragraph or section the selection is in; sentences and
 * links paste beside the selected unit, with a space.
 */
export function paste(text: string, unit: Unit, reg: Register, where: 1 | -1, units = new Units(text)): Edit {
  const big = reg.level === "block" || reg.level === "section";
  let target = unit;
  if (big) while (target.level === "sentence" || target.level === "word" || target.level === "link") target = units.out(target) ?? { ...target, level: "block" };
  // After a list item's nested items, not between it and them.
  if (big && where === 1) target = units.full(target);
  const body = reg.text.replace(/^\n+|\s+$/g, "");
  // A list item pasted into a list goes on the next line, keeping the list together.
  const item = /^\s*([-*+]|\d+[.)])\s/;
  const intoList = big && item.test(body) && item.test(text.slice(text.lastIndexOf("\n", target.from - 1) + 1, target.to));
  const gap = intoList ? "\n" : big ? "\n\n" : " ";
  const at = where === 1 ? target.to : target.from;
  const insert = where === 1 ? gap + body : body + gap;
  const next = text.slice(0, at) + insert + text.slice(at);
  const start = where === 1 ? at + gap.length : at;
  return { text: next, select: unitAt(next, reg.level, start) };
}

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+/;

/** A heading in the Space h list: its text, level and where it starts. */
export type HeadingItem = { title: string; depth: number; from: number };

/** The note's headings, for Space h. */
export function headingItems(text: string): HeadingItem[] {
  return new Units(text).sections.map((s) => ({ title: text.slice(s.from, s.headingEnd).replace(/^#+\s*/, "").replace(/\s#+\s*$/, "").trim(), depth: s.depth, from: s.from }));
}

/**
 * J and K on several paragraphs or sections: moves the run past its neighbour, by moving the
 * neighbour past each of them in turn. `run` is the selected units, in order, all siblings.
 */
export function moveRun(text: string, run: Unit[], dir: 1 | -1): Edit | null {
  if (run.length === 1) return moveUnit(text, run[0], dir);
  const level = run[0].level;
  if (level !== "block" && level !== "section") return null;
  const units = new Units(text);
  // Only a run of siblings moves together; one that spans paragraphs or sections stays put.
  for (let i = 1; i < run.length; i++) if (units.sibling(run[i - 1], 1)?.from !== run[i].from) return null;
  const neighbour = units.sibling(dir === 1 ? run[run.length - 1] : run[0], dir);
  if (!neighbour) return null;
  let lines = text.split("\n");
  let at = lineAt(text, neighbour.from);
  for (let i = 0; i < run.length; i++) {
    const move = level === "section" ? moveSection(lines, at, dir === 1 ? -1 : 1) : moveBlock(lines, at, dir === 1 ? -1 : 1);
    if (!move) return null;
    lines = move.lines;
    at = move.moved.start;
  }
  const next = lines.join("\n");
  // Find the run again: its text is unchanged, so look for it nearest where it was.
  const first = run[0];
  const body = text.slice(first.from, units.full(run[run.length - 1]).to);
  let best = -1;
  for (let i = next.indexOf(body); i >= 0; i = next.indexOf(body, i + 1)) if (best < 0 || Math.abs(i - first.from) < Math.abs(best - first.from)) best = i;
  return { text: next, select: best < 0 ? null : { level, from: best, to: best + (run[run.length - 1].to - first.from) } };
}

/** > and < on several list items: indents or outdents each, top to bottom; null if the first can't go. */
export function indentItems(text: string, items: Unit[], by: 1 | -1): Edit | null {
  const starts = items.map((u) => lineAt(text, u.from));
  let next = text;
  for (let i = 0; i < starts.length; i++) {
    const edit = indentItem(next, lineStart(next.split("\n"), starts[i]), by, "block");
    if (!edit) {
      if (i === 0) return null;
      continue;
    }
    next = edit.text;
  }
  const lines = next.split("\n");
  const from = lineStart(lines, starts[0]);
  const lastItem = unitAt(next, "block", lineStart(lines, starts[starts.length - 1]));
  return { text: next, select: { level: "block", from, to: lastItem?.to ?? from } };
}

/**
 * > and < in a list: nests the list item holding `pos` (with its own nested items) under the
 * item above it, lined up with that item's text, or moves it out to its parent's level. Null if
 * `pos` isn't in a list item, or it can't go that way (the first item can't be nested).
 * `select` is the unit at `level` that was at `pos`.
 */
export function indentItem(text: string, pos: number, by: 1 | -1, level: Level): Edit | null {
  const lines = text.split("\n");
  const at = lineAt(text, pos);
  const block = blockAt(lines, at);
  if (!block) return null;
  const item = LIST_ITEM.exec(lines[block.start]);
  if (!item) return null;
  const indent = item[1].length;

  let shift = 0;
  if (by > 0) {
    // The previous item at the same indent, inside the same list.
    for (let i = block.start - 1; i >= 0 && lines[i].trim() !== ""; i--) {
      const m = LIST_ITEM.exec(lines[i]);
      if (!m) continue;
      if (m[1].length === indent) {
        shift = m[0].length - indent;
        break;
      }
      if (m[1].length < indent) return null;
    }
    if (!shift) return null;
  } else {
    if (indent === 0) return null;
    let parent = 0;
    for (let i = block.start - 1; i >= 0 && lines[i].trim() !== ""; i--) {
      const m = LIST_ITEM.exec(lines[i]);
      if (m && m[1].length < indent) {
        parent = m[1].length;
        break;
      }
    }
    shift = parent - indent;
  }

  const changed = [...lines];
  for (let i = block.start; i < block.end; i++) {
    if (shift > 0) changed[i] = lines[i] ? " ".repeat(shift) + lines[i] : lines[i];
    else changed[i] = lines[i].replace(new RegExp(`^ {0,${-shift}}`), "");
  }
  const next = changed.join("\n");
  // Where `pos` went: each line before it in the item moved by its own change.
  let moved = pos;
  for (let i = block.start; i <= at; i++) moved += changed[i].length - lines[i].length;
  return { text: next, select: unitAt(next, level, level === "block" ? lineStart(changed, block.start) : Math.max(lineStart(changed, at), moved)) };
}

/** Where a unit's words start: after a list marker or a heading's #s. */
function contentStart(text: string, unit: Unit): number {
  const m = /^(\s*([-*+]|\d+[.)])\s+|#{1,6}\s+)/.exec(text.slice(unit.from, unit.to));
  return unit.from + (m ? m[0].length : 0);
}

/** Text this short (and on one line) suggests a title; longer text becomes the note's body. */
const TITLE_CHARS = 60;

export type NewNoteFrom = {
  /** The suggested title ("" to type one). */
  title: string;
  /** What goes in the note, if anything. */
  body?: string;
  /** The text to replace with the link (empty to add it there). */
  from: number;
  to: number;
  /** What goes before the link: a section keeps its heading, with the link under it. */
  before: string;
};

/**
 * Space n: what a new note made from a unit holds, and where the link to it goes. A section's
 * heading is the title and its text moves into the note, leaving the heading with a link under it;
 * a short paragraph or sentence is the title and becomes the link; a longer one moves into the note.
 */
export function noteFrom(text: string, unit: Unit, several = false): NewNoteFrom | null {
  if (unit.level === "link" && !several) return null;
  // Several sections all move into the note, headings and all.
  if (several && unit.level === "section") return { title: "", body: text.slice(unit.from, unit.to).trim(), from: unit.from, to: unit.to, before: "" };
  if (unit.level === "section") {
    const lineEnd = text.indexOf("\n", unit.from);
    const headingEnd = lineEnd < 0 || lineEnd > unit.to ? unit.to : lineEnd;
    const title = text.slice(contentStart(text, unit), headingEnd).replace(/\s#+\s*$/, "").trim();
    const body = text.slice(headingEnd, unit.to).trim();
    return { title, body: body || undefined, from: headingEnd, to: unit.to, before: "\n\n" };
  }
  const from = contentStart(text, unit);
  const words = text.slice(from, unit.to).trim();
  if (words.length <= TITLE_CHARS && !words.includes("\n")) return { title: words, from, to: unit.to, before: "" };
  return { title: "", body: words, from, to: unit.to, before: "" };
}

/** Space l: the change that links a unit's words to a note (or points a link at it instead). */
export function linkUnit(text: string, unit: Unit, id: string): { from: number; to: number; insert: string } {
  const target = `(./${id}.md)`;
  if (unit.level === "link") {
    const own = text.slice(unit.from, unit.to);
    const wiki = /^\[\[([^\]|]+)(?:\|([^\]]+))?\]\]$/.exec(own);
    const words = wiki ? (wiki[2] ?? wiki[1]) : own.slice(1, own.indexOf("]("));
    return { from: unit.from, to: unit.to, insert: `[${words}]${target}` };
  }
  let from = contentStart(text, unit);
  let to = unit.to;
  // A section links its heading's words.
  if (unit.level === "section") {
    const lineEnd = text.indexOf("\n", unit.from);
    to = lineEnd < 0 || lineEnd > unit.to ? unit.to : lineEnd;
  }
  while (to > from && /\s/.test(text[to - 1])) to--;
  while (from < to && /\s/.test(text[from])) from++;
  return { from, to, insert: `[${text.slice(from, to)}]${target}` };
}

/** gd, Space p and Space s: the link a unit is, or the first link in it. */
export function linkIn(text: string, unit: Unit): { from: number; to: number; href: string } | null {
  const m = new RegExp(LINK.source, "u").exec(text.slice(unit.from, unit.to));
  if (!m) return null;
  return { from: unit.from + m.index, to: unit.from + m.index + m[0].length, href: hrefOf(m[0]) };
}

/** Where a link (as LINK matches it) goes. */
export function hrefOf(link: string): string {
  const wiki = /^\[\[([^\]|#\n]*)/.exec(link);
  if (wiki) return `./${wiki[1].trim()}.md`;
  const md = /^\[[^\]\n]*\]\((.*)\)$/.exec(link);
  if (md) {
    // Drop a "title", and <angle brackets> around the address.
    const url = md[1].trim().replace(/\s+"[^"]*"$/, "");
    return url.replace(/^<(.*)>$/, "$1");
  }
  const bare = link.replace(/^<(.*)>$/, "$1");
  return /^www\./i.test(bare) ? `https://${bare}` : bare;
}
