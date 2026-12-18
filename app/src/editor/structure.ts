// The document's structure as line ranges: blocks (paragraphs, list items, headings) and
// sections (a heading and everything under it). Pure functions over an array of lines, so
// they're easy to test; commands.ts applies them to the editor.

/** Lines `start` (inclusive) to `end` (exclusive), 0-based. */
export type Range = { start: number; end: number };

const HEADING = /^(#{1,6})(\s|$)/;
const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s/;
const FENCE = /^\s*(```|~~~)/;

export function headingLevel(line: string): number {
  const m = HEADING.exec(line);
  return m ? m[1].length : 0;
}

const blank = (line: string) => line.trim() === "";

/** Which lines are inside fenced code, where headings and list markers mean nothing. */
function fenced(lines: string[]): boolean[] {
  let inside = false;
  return lines.map((line) => {
    if (FENCE.test(line)) {
      inside = !inside;
      return true;
    }
    return inside;
  });
}

/**
 * The block containing line `at`: a heading line, a list item (with its indented
 * continuation lines), a fenced code block, or a paragraph. `null` on a blank line.
 */
export function blockAt(lines: string[], at: number): Range | null {
  if (at < 0 || at >= lines.length || blank(lines[at])) return null;
  const code = fenced(lines);
  if (code[at]) {
    let start = at;
    while (start > 0 && !FENCE.test(lines[start])) start--;
    if (!FENCE.test(lines[start])) start = at;
    let end = start + 1;
    while (end < lines.length && !FENCE.test(lines[end])) end++;
    return { start, end: Math.min(end + 1, lines.length) };
  }
  if (headingLevel(lines[at])) return { start: at, end: at + 1 };

  const isItem = (i: number) => !code[i] && LIST_ITEM.test(lines[i]);
  const isBoundary = (i: number) => blank(lines[i]) || code[i] || headingLevel(lines[i]) > 0;
  // Inside a list: the item that owns this line.
  let item = at;
  while (item > 0 && !isItem(item) && !isBoundary(item - 1) && /^\s/.test(lines[item])) item--;
  if (isItem(item)) {
    let end = item + 1;
    while (end < lines.length && !isBoundary(end) && !isItem(end) && /^\s/.test(lines[end])) end++;
    // Nested items belong to their parent item.
    const indent = lines[item].search(/\S/);
    while (end < lines.length && isItem(end) && lines[end].search(/\S/) > indent) {
      end++;
      while (end < lines.length && !isBoundary(end) && !isItem(end) && /^\s/.test(lines[end])) end++;
    }
    return { start: item, end };
  }
  let start = at;
  while (start > 0 && !isBoundary(start - 1) && !isItem(start - 1)) start--;
  let end = at + 1;
  while (end < lines.length && !isBoundary(end) && !isItem(end)) end++;
  return { start, end };
}

/** The section headed by the nearest heading at or above line `at`, or `null` before any heading. */
export function sectionAt(lines: string[], at: number): Range | null {
  const code = fenced(lines);
  let start = Math.min(at, lines.length - 1);
  while (start >= 0 && !(headingLevel(lines[start]) && !code[start])) start--;
  if (start < 0) return null;
  return sectionFrom(lines, start, code);
}

/** The section headed at line `start`: the heading and everything under it, up to the next heading at its level or above. */
export function sectionFrom(lines: string[], start: number, code = fenced(lines)): Range {
  const level = headingLevel(lines[start]);
  let end = start + 1;
  while (end < lines.length && !(headingLevel(lines[end]) && headingLevel(lines[end]) <= level && !code[end])) end++;
  return { start, end };
}

/** The innermost section's own text: its heading and content up to the next heading of any level. */
export function ownSectionText(lines: string[], at: number): string {
  const code = fenced(lines);
  let start = Math.min(at, lines.length - 1);
  while (start >= 0 && !(headingLevel(lines[start]) && !code[start])) start--;
  let end = at + 1;
  while (end < lines.length && !(headingLevel(lines[end]) && !code[end])) end++;
  return lines.slice(Math.max(start, 0), end).join("\n");
}

/** The new lines, where the moved text began (`from`), and where it is now (`moved`). */
export type Move = { lines: string[]; from: Range; moved: Range };

/** Swaps two adjacent ranges (`a` above `b`), keeping the lines between them in place. */
function swap(lines: string[], a: Range, b: Range): string[] {
  return [
    ...lines.slice(0, a.start),
    ...lines.slice(b.start, b.end),
    ...lines.slice(a.end, b.start),
    ...lines.slice(a.start, a.end),
    ...lines.slice(b.end),
  ];
}

/** Moves the block at line `at` past the neighbouring block. `null` when there's nowhere to go. */
export function moveBlock(lines: string[], at: number, dir: -1 | 1): Move | null {
  const block = blockAt(lines, at);
  if (!block) return null;
  if (dir < 0) {
    let i = block.start - 1;
    while (i >= 0 && blank(lines[i])) i--;
    const above = i >= 0 ? neighbourAbove(lines, i, lines[block.start].search(/\S/)) : null;
    if (!above) return null;
    const result = swap(lines, above, block);
    return { lines: result, from: block, moved: { start: above.start, end: above.start + (block.end - block.start) } };
  }
  let i = block.end;
  while (i < lines.length && blank(lines[i])) i++;
  const below = i < lines.length ? blockAt(lines, i) : null;
  if (!below) return null;
  const result = swap(lines, block, below);
  const start = block.start + (below.end - below.start) + (below.start - block.end);
  return { lines: result, from: block, moved: { start, end: start + (block.end - block.start) } };
}

/**
 * The block above that a block indented by `indent` should swap with, given the nearest
 * non-blank line above it. Inside a list that's the item at the same indent (with its nested
 * items), not the last nested item; `null` if the line above belongs to a parent item.
 */
function neighbourAbove(lines: string[], i: number, indent: number): Range | null {
  for (let k = i; k >= 0 && !blank(lines[k]) && !headingLevel(lines[k]); k--) {
    if (!LIST_ITEM.test(lines[k])) continue;
    const itemIndent = lines[k].search(/\S/);
    if (itemIndent === indent) return blockAt(lines, k);
    if (itemIndent < indent) return null;
  }
  return blockAt(lines, i);
}

/**
 * Moves the section around line `at` past its neighbouring section at the same level,
 * subsections and all. It never leaves its parent section.
 */
export function moveSection(lines: string[], at: number, dir: -1 | 1): Move | null {
  const code = fenced(lines);
  const section = sectionAt(lines, at);
  if (!section) return null;
  const level = headingLevel(lines[section.start]);

  if (dir > 0) {
    if (section.end >= lines.length || headingLevel(lines[section.end]) !== level || code[section.end]) return null;
    const next = sectionFrom(lines, section.end, code);
    const a = section;
    const b = next;
    const result = [...lines.slice(0, a.start), ...ensureGap(lines.slice(b.start, b.end)), ...trimGap(lines.slice(a.start, a.end), b.end === lines.length), ...lines.slice(b.end)];
    const movedStart = a.start + ensureGap(lines.slice(b.start, b.end)).length;
    return { lines: result, from: section, moved: { start: movedStart, end: movedStart + (a.end - a.start) } };
  }
  let i = section.start - 1;
  while (i >= 0 && !(headingLevel(lines[i]) && !code[i] && headingLevel(lines[i]) <= level)) i--;
  if (i < 0 || headingLevel(lines[i]) !== level) return null;
  const prev = sectionFrom(lines, i, code);
  const moved = ensureGap(lines.slice(section.start, section.end));
  const result = [...lines.slice(0, prev.start), ...moved, ...trimGap(lines.slice(prev.start, prev.end), section.end === lines.length), ...lines.slice(section.end)];
  return { lines: result, from: section, moved: { start: prev.start, end: prev.start + (section.end - section.start) } };
}

/**
 * Moves the section around line `at` out of its parent, when it has no sibling to pass that way:
 * down (1) into the next section, as its first subsection (after that section's own text), or up
 * (-1) into the section before its parent, as its last subsection. It keeps its heading level.
 */
export function moveSectionAcross(lines: string[], at: number, dir: -1 | 1): Move | null {
  const code = fenced(lines);
  const section = sectionAt(lines, at);
  if (!section) return null;
  const level = headingLevel(lines[section.start]);
  const isHeading = (i: number) => headingLevel(lines[i]) > 0 && !code[i];
  const body = lines.slice(section.start, section.end);
  while (body.length > 1 && blank(body[body.length - 1])) body.pop();

  let dest: number;
  if (dir > 0) {
    // The section ends where a heading above its level starts: go in under that heading's own text.
    if (section.end >= lines.length || !isHeading(section.end) || headingLevel(lines[section.end]) >= level) return null;
    dest = section.end + 1;
    while (dest < lines.length && !isHeading(dest)) dest++;
  } else {
    // The heading just above is the parent's: go in at the end of whatever section comes before it.
    let parent = section.start - 1;
    while (parent >= 0 && !isHeading(parent)) parent--;
    if (parent < 0 || headingLevel(lines[parent]) >= level) return null;
    let before = parent - 1;
    while (before >= 0 && !isHeading(before)) before--;
    if (before < 0) return null;
    dest = parent;
  }

  // Lines without the section, then the section put back in at `dest` with a blank line either side.
  const rest = [...lines.slice(0, section.start), ...lines.slice(section.end)];
  let at2 = dest > section.start ? dest - (section.end - section.start) : dest;
  const head = rest.slice(0, at2);
  const tail = rest.slice(at2);
  while (head.length && blank(head[head.length - 1])) head.pop();
  while (tail.length && blank(tail[0])) tail.shift();
  const out = [...head, ...(head.length ? [""] : []), ...body, ...(tail.length ? ["", ...tail] : [])];
  // Don't leave blank lines at the end that weren't there before.
  if (!blank(lines[lines.length - 1] ?? "")) while (out.length > 1 && blank(out[out.length - 1])) out.pop();
  at2 = head.length + (head.length ? 1 : 0);
  return { lines: out, from: section, moved: { start: at2, end: at2 + body.length } };
}

/** A section moved above another needs a blank line before the next heading. */
function ensureGap(section: string[]): string[] {
  return section.length && !blank(section[section.length - 1]) ? [...section, ""] : section;
}

/** A section that becomes the last one drops a trailing blank line it no longer needs. */
function trimGap(section: string[], last: boolean): string[] {
  if (!last) return section;
  const out = [...section];
  while (out.length > 1 && blank(out[out.length - 1])) out.pop();
  return out;
}

export type Heading = { level: number; text: string; line: number };

/** Every heading in the document, outside code, with 1-based line numbers. */
export function headings(doc: string): Heading[] {
  const lines = doc.split("\n");
  const code = fenced(lines);
  const out: Heading[] = [];
  lines.forEach((line, i) => {
    const level = headingLevel(line);
    if (level && !code[i]) out.push({ level, text: line.replace(/^#+\s*/, "").replace(/\s#+\s*$/, "").trim(), line: i + 1 });
  });
  return out;
}

/** The index of a heading's parent in `list`, or -1 for a top-level one. */
export function parentOf(list: Heading[], index: number): number {
  for (let i = index - 1; i >= 0; i--) if (list[i].level < list[index].level) return i;
  return -1;
}
