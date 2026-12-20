// Editor commands: formatting, moving blocks and sections, and folding.
import { startCompletion } from "@codemirror/autocomplete";
import { foldable, foldAll, foldedRanges, foldEffect, unfoldAll, unfoldEffect } from "@codemirror/language";
import { EditorSelection, type StateCommand } from "@codemirror/state";
import { EditorView, type Command, type KeyBinding } from "@codemirror/view";
import { headingLevel, moveBlock, moveSection, sectionAt, type Move } from "./structure";
import { indentItem, newItemStart } from "./actions";
import { syntaxTree } from "@codemirror/language";

/** Wraps the selection (or the word at the cursor) in `mark`, or unwraps it if already wrapped. */
function toggleWrap(mark: string): StateCommand {
  return ({ state, dispatch }) => {
    const changes = state.changeByRange((range) => {
      let { from, to } = range;
      if (from === to) {
        const word = state.wordAt(from);
        if (word) ({ from, to } = word);
      }
      const n = mark.length;
      const before = state.sliceDoc(from - n, from);
      const after = state.sliceDoc(to, to + n);
      if (before === mark && after === mark) {
        return {
          changes: [
            { from: from - n, to: from },
            { from: to, to: to + n },
          ],
          range: EditorSelection.range(from - n, to - n),
        };
      }
      return {
        changes: [
          { from, insert: mark },
          { from: to, insert: mark },
        ],
        range: from === to ? EditorSelection.cursor(from + n) : EditorSelection.range(from + n, to + n),
      };
    });
    dispatch(state.update(changes, { scrollIntoView: true, userEvent: "input" }));
    return true;
  };
}

/** Makes the current line a heading at `level` (0 for plain text), or plain again if it already is. */
function setHeading(level: number): StateCommand {
  return ({ state, dispatch }) => {
    const line = state.doc.lineAt(state.selection.main.head);
    const current = headingLevel(line.text);
    const prefixLength = current ? line.text.match(/^#+\s*/)![0].length : 0;
    const next = current === level ? 0 : level;
    const insert = next ? "#".repeat(next) + " " : "";
    dispatch(state.update({ changes: { from: line.from, to: line.from + prefixLength, insert }, userEvent: "input" }));
    return true;
  };
}

/** Starts a note search that inserts a link (the same as typing [[). */
const insertLink: Command = (view) => {
  const { from, to } = view.state.selection.main;
  view.dispatch({ changes: { from, to, insert: "[[" }, selection: { anchor: from + 2 } });
  startCompletion(view);
  return true;
};

/** Whether the section headed at 0-based `line` is collapsed. */
function isFolded(view: EditorView, line: number): boolean {
  const end = view.state.doc.line(line + 1).to;
  let folded = false;
  foldedRanges(view.state).between(end, end + 1, (from) => {
    if (from === end) folded = true;
  });
  return folded;
}

/** Replaces the document's lines with a moved version, keeping the cursor on the moved text. */
function applyMove(view: EditorView, move: (lines: string[], at: number) => Move | null): boolean {
  const { state } = view;
  const head = state.selection.main.head;
  const cursorLine = state.doc.lineAt(head);
  const lines = state.doc.toString().split("\n");
  const at = cursorLine.number - 1;
  const result = move(lines, at);
  if (!result) return true;
  // A collapsed section stays collapsed after it moves.
  const wasFolded = headingLevel(lines[result.from.start]) > 0 && isFolded(view, result.from.start);

  const offsets = lineOffsets(result.lines);
  const newLine = result.moved.start + (at - result.from.start);
  const cursor = offsets[newLine] + Math.min(head - cursorLine.from, result.lines[newLine].length);
  view.dispatch({
    changes: { from: 0, to: state.doc.length, insert: result.lines.join("\n") },
    selection: { anchor: cursor },
    scrollIntoView: true,
    userEvent: "move",
  });
  if (wasFolded) {
    const heading = view.state.doc.line(result.moved.start + 1);
    const range = foldable(view.state, heading.from, heading.to);
    if (range) view.dispatch({ effects: foldEffect.of(range) });
  }
  return true;
}

function lineOffsets(lines: string[]): number[] {
  const offsets: number[] = [];
  let pos = 0;
  for (const line of lines) {
    offsets.push(pos);
    pos += line.length + 1;
  }
  return offsets;
}

/** Moves the block at the cursor. On a heading, that means its whole section. */
const moveBlockBy =
  (dir: -1 | 1): Command =>
  (view) =>
    applyMove(view, (lines, at) => (headingLevel(lines[at]) ? moveSection(lines, at, dir) : moveBlock(lines, at, dir)));
const moveSectionBy =
  (dir: -1 | 1): Command =>
  (view) =>
    applyMove(view, (lines, at) => moveSection(lines, at, dir));

/**
 * Moves the section headed at 0-based `line` past `steps` sibling sections (negative = up),
 * as one change, keeping it collapsed if it was. Used by dragging in the outline.
 */
export function moveSectionSteps(view: EditorView, line: number, steps: number): boolean {
  let lines = view.state.doc.toString().split("\n");
  let at = line;
  let first: Move | null = null;
  for (let i = 0; i < Math.abs(steps); i++) {
    const r = moveSection(lines, at, steps < 0 ? -1 : 1);
    if (!r) break;
    first ??= r;
    lines = r.lines;
    at = r.moved.start;
  }
  if (!first) return false;
  const wasFolded = isFolded(view, first.from.start);
  const offsets = lineOffsets(lines);
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: lines.join("\n") },
    selection: { anchor: offsets[at] },
    effects: EditorView.scrollIntoView(offsets[at], { y: "start" }),
    userEvent: "move",
  });
  if (wasFolded) {
    const heading = view.state.doc.line(at + 1);
    const range = foldable(view.state, heading.from, heading.to);
    if (range) view.dispatch({ effects: foldEffect.of(range) });
  }
  return true;
}

/** Folds or unfolds the section the cursor is in. */
const toggleSection: Command = (view) => {
  const { state } = view;
  const lines = state.doc.toString().split("\n");
  const section = sectionAt(lines, state.doc.lineAt(state.selection.main.head).number - 1);
  if (!section) return true;
  const heading = state.doc.line(section.start + 1);
  let folded: { from: number; to: number } | null = null;
  foldedRanges(state).between(heading.to, heading.to + 1, (from, to) => {
    if (from === heading.to) folded = { from, to };
  });
  if (folded) {
    view.dispatch({ effects: unfoldEffect.of(folded) });
  } else {
    const range = foldable(state, heading.from, heading.to);
    if (range) view.dispatch({ effects: foldEffect.of(range), selection: { anchor: heading.to } });
  }
  return true;
};

/** Collapses every section to its heading, or expands everything if anything is collapsed. */
const toggleAll: Command = (view) => {
  let anyFolded = false;
  foldedRanges(view.state).between(0, view.state.doc.length, () => {
    anyFolded = true;
  });
  return anyFolded ? unfoldAll(view) : foldAll(view);
};

/**
 * Return on a line that looks like a list item, but that Markdown doesn't read as one (a numbered
 * item after a bullet indented too little to nest, say, which Markdown takes as more of that
 * bullet's text): opens the next item anyway, as you'd expect. On an empty item, ends the list.
 * Lines Markdown does see as list items are left to its own Return.
 */
export function continueList(view: EditorView): boolean {
  const { state } = view;
  const range = state.selection.main;
  if (state.selection.ranges.length > 1 || !range.empty) return false;
  const line = state.doc.lineAt(range.head);
  const m = /^(\s*)([-*+]|\d+[.)])(\s+)(\[[ xX]\]\s+)?/.exec(line.text);
  if (!m || range.head < line.from + m[0].length) return false;
  const markAt = line.from + m[1].length;
  for (let node: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(state).resolveInner(markAt, 1); node; node = node.parent) {
    if (node.name === "ListMark" && node.from === markAt) return false;
    if (/Code|HTMLBlock/.test(node.name)) return false;
  }
  if (line.text.slice(m[0].length).trim() === "") {
    view.dispatch({ changes: { from: line.from, to: line.to }, selection: { anchor: line.from }, userEvent: "delete", scrollIntoView: true });
    return true;
  }
  const item = newItemStart(line.text, 1)!;
  view.dispatch({ changes: { from: range.head, insert: `\n${item}` }, selection: { anchor: range.head + 1 + item.length }, userEvent: "input", scrollIntoView: true });
  return true;
}

/**
 * Tab and ⇧Tab on a list item: nests it under the item above, lined up with that item's text (so
 * Markdown sees it as nested), or moves it out a level; numbered lists are numbered again, so a
 * newly nested item starts at 1. Elsewhere, Tab indents as usual.
 */
export function nestItem(view: EditorView, by: 1 | -1): boolean {
  const { state } = view;
  if (state.selection.ranges.length > 1) return false;
  const { from, to } = state.selection.main;
  const line = state.doc.lineAt(from);
  if (state.doc.lineAt(to).number !== line.number || !/^\s*([-*+]|\d+[.)])\s/.test(line.text)) return false;
  const text = state.doc.toString();
  const edit = indentItem(text, from, by, "block");
  // The first item can't nest, and a top-level one can't move out: leave it be, rather than a stray indent.
  if (!edit) return true;
  // Change only what changed, so the undo history and the cursor stay tidy.
  const next = edit.text;
  let start = 0;
  while (start < text.length && start < next.length && text[start] === next[start]) start++;
  let endOld = text.length;
  let endNew = next.length;
  while (endOld > start && endNew > start && text[endOld - 1] === next[endNew - 1]) {
    endOld--;
    endNew--;
  }
  // The cursor keeps its place in the line's text, counted from the line's end (only its start changed).
  const lineEnd = next.split("\n").slice(0, line.number).join("\n").length;
  const anchor = Math.max(lineEnd - (line.to - from), 0);
  view.dispatch({ changes: { from: start, to: endOld, insert: next.slice(start, endNew) }, selection: { anchor, head: anchor + (to - from) }, userEvent: "input.indent", scrollIntoView: true });
  return true;
}

export const writingKeymap: KeyBinding[] = [
  { key: "Enter", run: continueList },
  { key: "Tab", run: (v) => nestItem(v, 1) },
  { key: "Shift-Tab", run: (v) => nestItem(v, -1) },
  { key: "Mod-b", run: (v) => toggleWrap("**")(v) },
  { key: "Mod-i", run: (v) => toggleWrap("*")(v) },
  { key: "Mod-e", run: (v) => toggleWrap("`")(v) },
  { key: "Mod-k", run: insertLink },
  { key: "Mod-1", run: (v) => setHeading(1)(v) },
  { key: "Mod-2", run: (v) => setHeading(2)(v) },
  { key: "Mod-3", run: (v) => setHeading(3)(v) },
  { key: "Mod-4", run: (v) => setHeading(4)(v) },
  { key: "Mod-5", run: (v) => setHeading(5)(v) },
  { key: "Mod-6", run: (v) => setHeading(6)(v) },
  { key: "Mod-0", run: (v) => setHeading(0)(v) },
  { key: "Alt-ArrowUp", run: moveBlockBy(-1) },
  { key: "Alt-ArrowDown", run: moveBlockBy(1) },
  { key: "Alt-Shift-ArrowUp", run: moveSectionBy(-1) },
  { key: "Alt-Shift-ArrowDown", run: moveSectionBy(1) },
  { key: "Mod-.", run: toggleSection },
  { key: "Mod-Shift-.", run: toggleAll },
];
