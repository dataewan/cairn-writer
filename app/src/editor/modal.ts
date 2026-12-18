// Modal editing, Helix-style. In normal mode a unit of the text is selected (a section, a
// paragraph or other block, a sentence, or a link) and the keys move between units: ← and →
// (or h and l) step out to the unit holding it and in to the first unit inside it, ↑ and ↓ (or
// k and j) go to the previous and next unit at the same level. i, a, o and O switch to insert
// mode for typing, and Esc comes back.
//
// The selected unit is kept here and highlighted; the editor's own selection is just a hidden
// cursor at its start, so live preview doesn't reveal the Markdown of a whole section.

import { completionStatus } from "@codemirror/autocomplete";
import { redo, undo } from "@codemirror/commands";
import { EditorState, Prec, RangeSetBuilder, StateEffect, StateField, type Text, type TransactionSpec } from "@codemirror/state";
import { Decoration, EditorView, keymap } from "@codemirror/view";
import { Units, type Unit } from "./units";
import { cut, indentItem, moveUnit, paste, shiftHeadings, unitAt, type Edit, type Register } from "./actions";

export type Mode = "normal" | "insert";

type ModalState = {
  mode: Mode;
  /** The selected unit, in normal mode. */
  unit: Unit | null;
  /** A half-typed command, e.g. "g" before "gg". */
  pending: string;
};

const setMode = StateEffect.define<Mode>();
const setUnit = StateEffect.define<Unit | null>();
const setPending = StateEffect.define<string>();

const unitsCache = new WeakMap<Text, Units>();
/** The document's units, worked out once per version of the text. */
export function unitsOf(doc: Text): Units {
  let units = unitsCache.get(doc);
  if (!units) {
    units = new Units(doc.toString());
    unitsCache.set(doc, units);
  }
  return units;
}

export const modalState = StateField.define<ModalState>({
  create: (state) => ({ mode: "normal", unit: unitsOf(state.doc).at(state.selection.main.head), pending: "" }),
  update(value, tr) {
    if (tr.docChanged && value.unit) {
      const from = tr.changes.mapPos(value.unit.from, 1);
      const to = Math.max(from, tr.changes.mapPos(value.unit.to, -1));
      value = { ...value, unit: { ...value.unit, from, to } };
    }
    for (const e of tr.effects) {
      if (e.is(setMode)) value = { ...value, mode: e.value, pending: "" };
      else if (e.is(setUnit)) value = { ...value, unit: e.value };
      else if (e.is(setPending)) value = { ...value, pending: e.value };
    }
    return value;
  },
});

export const modeOf = (state: EditorState): Mode | null => state.field(modalState, false)?.mode ?? null;
export const unitOf = (state: EditorState): Unit | null => state.field(modalState, false)?.unit ?? null;

/** Selects a unit: highlighted, with the cursor at its start. */
export function select(unit: Unit): TransactionSpec {
  return { selection: { anchor: unit.from }, effects: [setUnit.of(unit), EditorView.scrollIntoView(unit.from, { y: "nearest", yMargin: 60 })], userEvent: "select.unit" };
}

/** Normal mode with the unit at the cursor selected. */
export function enterNormal(state: EditorState): TransactionSpec {
  const unit = unitsOf(state.doc).at(state.selection.main.head);
  return { effects: [setMode.of("normal"), setUnit.of(unit)] };
}

/** The block a unit is in, or the unit itself if it's a block or section. */
function blockOf(units: Units, unit: Unit): Unit {
  let u: Unit | null = unit;
  while (u && (u.level === "link" || u.level === "sentence")) u = units.out(u);
  return u ?? unit;
}

/** Switches to insert mode: at the start or end of the selected unit, or in a new paragraph after or before it. */
export function enterInsert(state: EditorState, at: "start" | "end" | "below" | "above"): TransactionSpec {
  const unit = unitOf(state) ?? { level: "block", from: state.selection.main.head, to: state.selection.main.head };
  const effects = setMode.of("insert");
  const block = blockOf(unitsOf(state.doc), unit);
  switch (at) {
    case "start":
      return { selection: { anchor: unit.from }, effects };
    case "end":
      return { selection: { anchor: unit.to }, effects };
    case "below":
      return { changes: { from: block.to, insert: "\n\n" }, selection: { anchor: block.to + 2 }, effects, userEvent: "input" };
    case "above":
      return { changes: { from: block.from, insert: "\n\n" }, selection: { anchor: block.from }, effects, userEvent: "input" };
  }
}

type Command = (view: EditorView) => boolean;

/** Moves the selection to the unit `to` finds from the current one; stays put if there isn't one. */
const go =
  (to: (units: Units, unit: Unit) => Unit | null): Command =>
  (view) => {
    const units = unitsOf(view.state.doc);
    const unit = unitOf(view.state) ?? units.at(view.state.selection.main.head);
    const next = unit && to(units, unit);
    if (next) view.dispatch(select(next));
    return true;
  };

const out = go((u, x) => u.out(x));
const into = go((u, x) => u.into(x));
const down = go((u, x) => u.step(x, 1));
const up = go((u, x) => u.step(x, -1));

/** Replaces the document with an edit's text (changing only the part that differs) and selects its unit. */
function apply(view: EditorView, edit: Edit | null, userEvent: string): boolean {
  if (!edit) return true;
  const old = view.state.doc.toString();
  const next = edit.text;
  let start = 0;
  while (start < old.length && start < next.length && old[start] === next[start]) start++;
  let end = 0;
  while (end < old.length - start && end < next.length - start && old[old.length - 1 - end] === next[next.length - 1 - end]) end++;
  const changes = { from: start, to: old.length - end, insert: next.slice(start, next.length - end) };
  if (edit.select) view.dispatch({ ...select(edit.select), changes, userEvent });
  else view.dispatch({ changes, effects: setUnit.of(null), userEvent });
  return true;
}

/** Runs `f` on the selected unit, if there is one. */
const withUnit =
  (f: (view: EditorView, unit: Unit, text: string) => boolean): Command =>
  (view) => {
    const unit = unitOf(view.state);
    return unit ? f(view, unit, view.state.doc.toString()) : true;
  };

/** What d and y last took, for p and P. Also put on the system clipboard. */
let register: Register | null = null;
function keep(text: string, unit: Unit) {
  register = { text, level: unit.level };
  navigator.clipboard?.writeText(text).catch(() => {});
}

const move = (dir: 1 | -1) => withUnit((view, unit, text) => apply(view, moveUnit(text, unit, dir), "move"));

/** > and <: in a list, indent or outdent the item; otherwise, demote or promote the section's headings. */
const shift = (by: 1 | -1) =>
  withUnit((view, unit, text) => {
    if (unit.level !== "section") {
      const item = indentItem(text, unit.from, by, unit.level);
      if (item) return apply(view, item, "input.indent");
      // A list item that can't go that way stays put, rather than shifting the section.
      if (/^\s*([-*+]|\d+[.)])\s/.test(view.state.doc.lineAt(unit.from).text)) return true;
    }
    const section = unitsOf(view.state.doc).sectionOf(unit);
    const edit = section && shiftHeadings(text, section, by);
    // Keep the same unit selected if it wasn't the section itself.
    if (edit && unit.level !== "section") edit.select = unitAt(edit.text, unit.level, unit.from + by * countHeadings(text, section.from, unit.from));
    return apply(view, edit, "input");
  });

/** How many headings start between two offsets (each gains or loses a # when levels shift). */
function countHeadings(text: string, from: number, to: number): number {
  return text.slice(from, to).split("\n").filter((l) => /^#{1,6}(\s|$)/.test(l)).length;
}

/** The text d and y take: a list item comes with its nested items. */
const taken = (view: EditorView, unit: Unit, text: string) => {
  const whole = unitsOf(view.state.doc).full(unit);
  return text.slice(whole.from, whole.to);
};

const del = withUnit((view, unit, text) => {
  keep(taken(view, unit, text), unit);
  return apply(view, cut(text, unit), "delete.cut");
});

const change = withUnit((view, unit, text) => {
  keep(text.slice(unit.from, unit.to), unit);
  view.dispatch({ changes: { from: unit.from, to: unit.to }, selection: { anchor: unit.from }, effects: setMode.of("insert"), userEvent: "delete.cut" });
  return true;
});

const yank = withUnit((view, unit, text) => {
  keep(taken(view, unit, text), unit);
  return true;
});

const put = (where: 1 | -1) =>
  withUnit((view, unit, text) => {
    if (!register) return true;
    return apply(view, paste(text, unit, register, where, unitsOf(view.state.doc)), "input.paste");
  });

/** u and U: undo and redo, then select the unit (at the same level) where the change was. */
const history =
  (f: Command): Command =>
  (view) => {
    const level = unitOf(view.state)?.level ?? "block";
    if (!f(view)) return true;
    const text = view.state.doc.toString();
    const unit = text.trim() ? unitAt(text, level, view.state.selection.main.head) : null;
    view.dispatch(unit ? select(unit) : { effects: setUnit.of(null) });
    return true;
  };

const insert =
  (at: "start" | "end" | "below" | "above"): Command =>
  (view) => {
    view.dispatch({ ...enterInsert(view.state, at), scrollIntoView: true });
    return true;
  };

/** Normal-mode keys. Two-key commands start with their first key, e.g. "gg". */
const commands: Record<string, Command> = {
  h: out,
  ArrowLeft: out,
  l: into,
  ArrowRight: into,
  j: down,
  ArrowDown: down,
  k: up,
  ArrowUp: up,
  gg: go((u, x) => u.end(x, -1)),
  ge: go((u, x) => u.end(x, 1)),
  i: insert("start"),
  a: insert("end"),
  o: insert("below"),
  O: insert("above"),
  J: move(1),
  K: move(-1),
  ">": shift(1),
  "<": shift(-1),
  d: del,
  c: change,
  y: yank,
  p: put(1),
  P: put(-1),
  u: history(undo),
  U: history(redo),
};

const prefixes = new Set(Object.keys(commands).filter((k) => k.length > 1 && !k.startsWith("Arrow")).map((k) => k[0]));

function handleKey(view: EditorView, e: KeyboardEvent): boolean {
  const state = view.state.field(modalState, false);
  if (!state) return false;
  if (state.mode === "insert") {
    // Esc closes the [[ link search first, if it's open.
    if (e.key !== "Escape" || completionStatus(view.state) === "active") return false;
    view.dispatch(enterNormal(view.state));
    return true;
  }
  // ⌘, ⌃ and ⌥ shortcuts work as usual in normal mode.
  if (e.metaKey || e.ctrlKey || e.altKey) return false;
  if (e.key === "Shift") return false;
  const key = state.pending + e.key;
  const command = commands[key];
  if (command) {
    if (state.pending) view.dispatch({ effects: setPending.of("") });
    return command(view);
  }
  if (!state.pending && prefixes.has(e.key)) {
    view.dispatch({ effects: setPending.of(e.key) });
    return true;
  }
  if (state.pending) view.dispatch({ effects: setPending.of("") });
  // Anything else does nothing, so stray keys never type into the text.
  return e.key.length === 1 || ["Enter", "Backspace", "Delete", "Tab", "Escape"].includes(e.key);
}

const unitMark = (level: string) => Decoration.mark({ class: `cm-unit cm-unit-${level}` });
const sectionLine = Decoration.line({ class: "cm-unit-section" });

/** Highlights the selected unit, and marks the lines of the section it's in. */
const highlight = EditorView.decorations.compute([modalState, "doc"], (state) => {
  const { mode, unit } = state.field(modalState);
  const builder = new RangeSetBuilder<Decoration>();
  if (mode !== "normal" || !unit || unit.to > state.doc.length) return builder.finish();
  const section = unitsOf(state.doc).sectionOf(unit);
  const marks: { from: number; to: number; deco: Decoration; line: boolean }[] = [];
  if (section) {
    for (let pos = section.from; pos <= section.to; ) {
      const line = state.doc.lineAt(pos);
      marks.push({ from: line.from, to: line.from, deco: sectionLine, line: true });
      pos = line.to + 1;
    }
  }
  if (unit.to > unit.from) marks.push({ from: unit.from, to: unit.to, deco: unitMark(unit.level), line: false });
  // Ranges must be added in order, with line decorations before marks starting at the same place.
  marks.sort((a, b) => a.from - b.from || Number(b.line) - Number(a.line));
  for (const m of marks) builder.add(m.from, m.to, m.deco);
  return builder.finish();
});

/** Modal editing, starting in normal mode. `onMode` hears every change of mode. */
export function modal(onMode: (mode: Mode) => void) {
  return [
    modalState,
    highlight,
    Prec.highest(keymap.of([{ any: handleKey }])),
    EditorView.editorAttributes.compute([modalState], (s) => ({ class: s.field(modalState).mode === "normal" ? "cm-mode-normal" : "cm-mode-insert" })),
    EditorView.updateListener.of((u) => {
      const before = u.startState.field(modalState, false)?.mode;
      const after = u.state.field(modalState, false)?.mode;
      if (after && before !== after) onMode(after);
    }),
    // A click in normal mode goes to insert mode where you clicked.
    EditorState.transactionExtender.of((tr) => {
      if (!tr.isUserEvent("select.pointer") || tr.startState.field(modalState, false)?.mode !== "normal") return null;
      return { effects: setMode.of("insert") };
    }),
    // Typing straight into the text (IME, dictation) only happens in insert mode.
    EditorState.transactionFilter.of((tr) => {
      if (tr.isUserEvent("input.type") && tr.startState.field(modalState, false)?.mode === "normal") return [];
      return tr;
    }),
  ];
}
