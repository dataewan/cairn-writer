// What normal mode does to the selected unit: move it, change a section's heading levels, cut
// it, paste beside it. Pure functions over the text, returning the new text and where the unit
// ends up, so they're easy to test; modal.ts applies them to the editor.

import { blockAt, headingLevel, moveBlock, moveSection } from "./structure";
import { Units, type Level, type Unit } from "./units";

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
  const list = level === "section" ? units.sections : level === "block" ? units.blocks : level === "sentence" ? units.allSentences() : units.allLinks();
  // The innermost one, for list items nested in each other.
  return list.find((u) => u.from === pos) ?? [...list].reverse().find((u) => u.from <= pos && pos < u.to) ?? units.at(pos);
}

/** J and K: moves a paragraph (or other block) or a section past its neighbour. */
export function moveUnit(text: string, unit: Unit, dir: 1 | -1): Edit | null {
  if (unit.level !== "block" && unit.level !== "section") return null;
  const lines = text.split("\n");
  const at = lineAt(text, unit.from);
  const move = unit.level === "section" ? moveSection(lines, at, dir) : moveBlock(lines, at, dir);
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
  if (to === text.length || (!big && text[to] === "\n")) {
    // The last one: take the space before it instead.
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
  if (big) while (target.level === "sentence" || target.level === "link") target = units.out(target) ?? { ...target, level: "block" };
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
