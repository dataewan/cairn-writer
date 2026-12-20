// Modal editing, Helix-style. In normal mode a unit of the text is selected (a section, a
// paragraph or other block, a sentence, or a word, where a link counts as one word) and the keys move between units: ← and →
// (or h and l) step out to the unit holding it and in to the first unit inside it, ↑ and ↓ (or
// k and j) go to the previous and next unit at the same level. i, a, o and O switch to insert
// mode for typing, and Esc comes back.
//
// The selected unit is kept here and highlighted; the editor's own selection is just a hidden
// cursor at its start, so live preview doesn't reveal the Markdown of a whole section.

import { completionStatus } from "@codemirror/autocomplete";
import { redo, undo } from "@codemirror/commands";
import { EditorSelection, EditorState, Facet, Prec, RangeSetBuilder, StateEffect, StateField, type Text, type TransactionSpec } from "@codemirror/state";
import { Decoration, EditorView, keymap, showPanel, type Panel } from "@codemirror/view";
import { noteIdFromUrl } from "../links";
import { togglePeekAtCursor } from "./peek";
import { Units, type Unit } from "./units";
import { WRAPS, newItemStart, toggleListKind, cut, findAll, headingItems, nextMatch, surround, unwrap, indentItem, indentItems, linkIn, linkUnit, moveRun, noteFrom, paste, shiftHeadings, unitAt, type Edit, type HeadingItem, type Register } from "./actions";

/** What normal mode asks of the app around the editor. */
export type ModalHost = {
  /** The new-note prompt, with a suggested title and body; `done` is called once the note exists. */
  newNote: (request: { title: string; body?: string; hint: string; done: (title: string, id: string) => void }) => void;
  /** A note picker; `done` gets the note chosen. */
  pickNote: (done: (note: { id: string; title: string }) => void) => void;
  /** Space h: pick one of the note's headings. */
  pickHeading: (headings: HeadingItem[], placeholder: string, done: (heading: HeadingItem) => void) => void;
  follow: (href: string) => void;
  shelve: (id: string) => void;
  openMap: () => void;
};

const hostFacet = Facet.define<{ current: ModalHost }, { current: ModalHost } | null>({ combine: (v) => v[0] ?? null });

/** What the header shows: select is normal mode while extending a selection (v). */
export type Mode = "normal" | "insert" | "select";

type ModalState = {
  mode: "normal" | "insert";
  /**
   * The selection, in normal mode: one unit, or a run of sibling units from `anchor` to `head`
   * (`unit` then spans them all).
   */
  unit: Unit | null;
  anchor: Unit | null;
  head: Unit | null;
  /** v: j and k grow the selection instead of moving it. */
  extending: boolean;
  /** A half-typed command, e.g. "g" before "gg". */
  pending: string;
  /** A number typed before a command, to repeat it (0 for none). */
  count: number;
  /** / : the search being typed, with the selection it started from (Esc goes back there). */
  searching: { query: string; origin: Unit | null } | null;
  /** The last search, for n and N. */
  lastSearch: string;
};

const setMode = StateEffect.define<"normal" | "insert">();
const setUnit = StateEffect.define<Unit | null>();
const setSpan = StateEffect.define<{ anchor: Unit; head: Unit }>();
const setExtending = StateEffect.define<boolean>();
const setPending = StateEffect.define<string>();
const setCount = StateEffect.define<number>();
const setSearching = StateEffect.define<{ query: string; origin: Unit | null } | null>();
/** The last search, for n and N (exported for tests; the / prompt sets it). */
export const setLastSearch = StateEffect.define<string>();

/** The unit covering a run from `anchor` to `head`. */
function span(anchor: Unit, head: Unit): Unit {
  const level = anchor.level === head.level ? anchor.level : "word";
  return { level, from: Math.min(anchor.from, head.from), to: Math.max(anchor.to, head.to) };
}

const mapUnit = (u: Unit | null, changes: { mapPos: (pos: number, assoc: number) => number }): Unit | null => {
  if (!u) return u;
  const from = changes.mapPos(u.from, 1);
  return { ...u, from, to: Math.max(from, changes.mapPos(u.to, -1)) };
};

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
  create: (state) => {
    const unit = unitsOf(state.doc).at(state.selection.main.head);
    return { mode: "normal", unit, anchor: unit, head: unit, extending: false, pending: "", count: 0, searching: null, lastSearch: "" };
  },
  update(value, tr) {
    if (tr.docChanged) value = { ...value, unit: mapUnit(value.unit, tr.changes), anchor: mapUnit(value.anchor, tr.changes), head: mapUnit(value.head, tr.changes) };
    for (const e of tr.effects) {
      if (e.is(setMode)) value = { ...value, mode: e.value, extending: false, pending: "", count: 0, searching: null };
      else if (e.is(setCount)) value = { ...value, count: e.value };
      else if (e.is(setSearching)) value = { ...value, searching: e.value };
      else if (e.is(setLastSearch)) value = { ...value, lastSearch: e.value };
      else if (e.is(setUnit)) value = { ...value, unit: e.value, anchor: e.value, head: e.value, extending: false };
      else if (e.is(setSpan)) value = { ...value, unit: span(e.value.anchor, e.value.head), anchor: e.value.anchor, head: e.value.head };
      else if (e.is(setExtending)) value = { ...value, extending: e.value };
      else if (e.is(setPending)) value = { ...value, pending: e.value };
    }
    return value;
  },
});

export const modeOf = (state: EditorState): Mode | null => {
  const s = state.field(modalState, false);
  return s ? (s.mode === "normal" && s.extending ? "select" : s.mode) : null;
};

/** Whether more than one unit is selected. */
const several = (state: EditorState) => {
  const s = state.field(modalState, false);
  return !!s?.anchor && !!s.head && (s.anchor.from !== s.head.from || s.anchor.to !== s.head.to);
};

/** The selected units, in order: one, or the run of siblings from anchor to head. */
function runOf(state: EditorState): Unit[] {
  const s = state.field(modalState, false);
  if (!s?.unit) return [];
  if (!several(state)) return [s.unit];
  const run = runIn(state.doc.toString(), s.unit);
  return run.length ? run : [s.unit];
}

/** The units from `first` that a selection runs through, up to `last`. */
function walk(units: Units, first: Unit, last: Unit): Unit[] {
  const run: Unit[] = [];
  for (let u: Unit | null = first; u && u.from <= last.from; u = units.extendStep(u, 1)) run.push(u);
  return run;
}

/** The units at one level that `range` covers, in order: its first unit, and each next one that fits. */
function runIn(text: string, range: Unit): Unit[] {
  const level = range.level === "link" ? "word" : range.level;
  const units = new Units(text);
  const run: Unit[] = [];
  const first = unitAt(text, level, range.from);
  // A range that isn't a unit's start (e.g. **big**, just wrapped) stays as it is, rather than becoming what holds it.
  if (!first || first.from !== range.from) return [range];
  for (let u: Unit | null = first; u && (u.to <= range.to || !run.length); u = units.extendStep(u, 1)) run.push(u);
  return run;
}
export const unitOf = (state: EditorState): Unit | null => state.field(modalState, false)?.unit ?? null;

/**
 * Scrolls a unit into the middle of the view; one too tall to fit shows from its start (a
 * section from its heading), with as much of the rest as fits. CodeMirror does that for a range
 * whose head is at its start.
 */
const reveal = (unit: { from: number; to: number }) => EditorView.scrollIntoView(EditorSelection.range(unit.to, unit.from), { y: "center", yMargin: 40 });

/** Selects a unit: highlighted, centred, with the cursor at its start. */
export function select(unit: Unit): TransactionSpec {
  return { selection: { anchor: unit.from }, effects: [setUnit.of(unit), reveal(unit)], userEvent: "select.unit" };
}

/** Selects whatever `range` covers at its level: one unit, or a run of siblings. */
export function selectRange(text: string, range: Unit): TransactionSpec {
  const run = runIn(text, range);
  if (!run.length) return select(range);
  const first = run[0];
  const last = run[run.length - 1];
  if (run.length === 1) return select(first);
  return { selection: { anchor: first.from }, effects: [setSpan.of({ anchor: first, head: last }), reveal(span(first, last))], userEvent: "select.unit" };
}

/** j and k while extending (or Shift-↓ ↑): the head moves to the next or previous unit at its level, as j and k do. */
const extend =
  (dir: 1 | -1): Command =>
  (view, n = 1) => {
    const s = view.state.field(modalState, false);
    if (!s?.anchor || !s.head) return true;
    const units = unitsOf(view.state.doc);
    let head: Unit = s.head;
    for (let i = 0; i < n; i++) {
      // Away from the anchor (or from a single unit) the selection grows, the way j and k move;
      // back towards it, it shrinks by the unit at that end.
      const growing = dir === 1 ? head.from >= s.anchor.from : head.from <= s.anchor.from;
      let step: Unit | null;
      if (growing) step = units.extendStep(head, dir);
      else if (dir === -1) {
        const run = walk(units, s.anchor, head);
        step = run[run.length - 2] ?? null;
      } else {
        step = units.extendStep(head, 1);
        // Past the anchor (from a section holding it): back to just the anchor.
        if (step && step.from > s.anchor.from) step = s.anchor;
      }
      if (!step) break;
      head = step;
    }
    const next = head === s.head ? null : head;
    if (next) view.dispatch({ selection: { anchor: Math.min(s.anchor.from, next.from) }, effects: [setSpan.of({ anchor: s.anchor, head: next }), EditorView.scrollIntoView(next.from, { y: "nearest", yMargin: 60 })], userEvent: "select.unit" });
    return true;
  };

/** j or k: extends the selection while extending, otherwise moves it. */
const orExtend =
  (dir: 1 | -1, plain: Command): Command =>
  (view, n) =>
    view.state.field(modalState).extending ? extend(dir)(view, n) : plain(view, n);

/** v: start or stop extending the selection. */
const toggleExtend: Command = (view) => {
  view.dispatch({ effects: setExtending.of(!view.state.field(modalState).extending) });
  return true;
};

/** Esc in normal mode: stop extending; or, with several selected, go back to just the last one. */
const escape: Command = (view) => {
  const s = view.state.field(modalState);
  if (s.extending) view.dispatch({ effects: setExtending.of(false) });
  else if (several(view.state) && s.head) view.dispatch(select(s.head));
  return true;
};

/** Normal mode with the unit at the cursor selected. */
export function enterNormal(state: EditorState): TransactionSpec {
  const unit = unitsOf(state.doc).at(state.selection.main.head);
  return { effects: [setMode.of("normal"), setUnit.of(unit)] };
}

/** The block a unit is in, or the unit itself if it's a block or section. */
function blockOf(units: Units, unit: Unit): Unit {
  let u: Unit | null = unit;
  while (u && (u.level === "link" || u.level === "word" || u.level === "sentence")) u = units.out(u);
  return u ?? unit;
}

/** Switches to insert mode: at the start or end of the selected unit, or in a new paragraph after or before it. */
export function enterInsert(state: EditorState, at: "start" | "end" | "below" | "above"): TransactionSpec {
  const unit = unitOf(state) ?? { level: "block", from: state.selection.main.head, to: state.selection.main.head };
  const effects = setMode.of("insert");
  const block = blockOf(unitsOf(state.doc), unit);
  // On a list item, o and O open another item, numbered or bulleted like it, at the same indent.
  const firstLine = state.doc.lineAt(block.from);
  const item = at === "below" ? newItemStart(firstLine.text, 1) : at === "above" ? newItemStart(firstLine.text, 0) : null;
  if (item !== null) {
    if (at === "below") {
      // After the item's own nested items: the lines below indented deeper than it.
      const indent = /^\s*/.exec(firstLine.text)![0].length;
      let end = state.doc.lineAt(block.to);
      while (end.number < state.doc.lines) {
        const next = state.doc.line(end.number + 1);
        if (next.text.trim() === "" || /^\s*/.exec(next.text)![0].length <= indent) break;
        end = next;
      }
      const to = Math.max(block.to, end.to);
      return { changes: { from: to, insert: `\n${item}` }, selection: { anchor: to + 1 + item.length }, effects, userEvent: "input" };
    }
    return { changes: { from: firstLine.from, insert: `${item}\n` }, selection: { anchor: firstLine.from + item.length }, effects, userEvent: "input" };
  }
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

/** A command; those that take a count (3j, 5J) get it as `n`. */
type Command = (view: EditorView, n?: number) => boolean;

/** Moves the selection to the unit `to` finds from the current one; stays put if there isn't one. */
const go =
  (to: (units: Units, unit: Unit) => Unit | null): Command =>
  (view, n = 1) => {
    const units = unitsOf(view.state.doc);
    let next: Unit | null = unitOf(view.state) ?? units.at(view.state.selection.main.head);
    let moved = false;
    for (let i = 0; i < n && next; i++) {
      const step: Unit | null = to(units, next);
      if (!step) break;
      next = step;
      moved = true;
    }
    if (moved && next) view.dispatch(select(next));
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
  if (edit.select) view.dispatch({ ...selectRange(next, edit.select), changes, userEvent });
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


/**
 * > and < as an edit: in a list, indent or outdent the item(s); otherwise demote or promote the
 * section(s). Null if nothing can move that way (a list item that can't stays put, rather than
 * shifting the section it's in).
 */
export function shiftEdit(text: string, run: Unit[], by: 1 | -1): Edit | null {
  const unit = run.length > 1 ? { level: run[0].level, from: run[0].from, to: run[run.length - 1].to } : run[0];
  const isItem = /^\s*([-*+]|\d+[.)])\s/.test(text.slice(text.lastIndexOf("\n", unit.from - 1) + 1).split("\n")[0]);
  if (run.length > 1 && unit.level === "block" && isItem) return indentItems(text, run, by);
  if (run.length > 1 && unit.level === "section") {
    const edit = shiftHeadings(text, unit, by);
    if (edit) edit.select = { ...unit, to: unit.to + edit.text.length - text.length };
    return edit;
  }
  if (unit.level !== "section") {
    const item = indentItem(text, unit.from, by, unit.level);
    if (item || isItem) return item;
  }
  const section = new Units(text).sectionOf(unit);
  const edit = section && shiftHeadings(text, section, by);
  // Keep the same unit selected if it wasn't the section itself.
  if (edit && unit.level !== "section") edit.select = unitAt(edit.text, unit.level, unit.from + by * countHeadings(text, section.from, unit.from));
  return edit;
}

/**
 * Runs an edit `n` times on the selection, each time on the last one's result, and applies them
 * all as one change (so u undoes the lot). Stops early when the edit can't go further.
 */
export function repeatEdit(text: string, run: Unit[], f: (text: string, run: Unit[]) => Edit | null, n: number): Edit | null {
  let last: Edit | null = null;
  for (let i = 0; i < n && run.length; i++) {
    const edit = f(text, run);
    if (!edit) break;
    last = edit;
    text = edit.text;
    if (!edit.select) break;
    run = runIn(text, edit.select);
  }
  return last;
}

const repeated =
  (f: (text: string, run: Unit[]) => Edit | null, userEvent: string): Command =>
  (view, n = 1) =>
    apply(view, repeatEdit(view.state.doc.toString(), runOf(view.state), f, n), userEvent);

/** J and K: move the selection down or up, past its sibling (or out of its parent, for a section). */
const move = (dir: 1 | -1) => repeated((text, run) => moveRun(text, run, dir), "move");

/** > and <. */
const shift = (by: 1 | -1) => repeated((text, run) => shiftEdit(text, run, by), "input.indent");

/** ~: switches the list at the selection between numbers and bullets. */
const toggleList: Command = (view) => {
  const unit = unitOf(view.state);
  const at = unit?.from ?? view.state.selection.main.head;
  return apply(view, toggleListKind(view.state.doc.toString(), at, unit?.level ?? "block"), "input");
};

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

/** Runs `f` with the app's host, if the editor has one. */
const withHost =
  (f: (host: ModalHost, view: EditorView, unit: Unit, text: string) => void): Command =>
  withUnit((view, unit, text) => {
    const host = view.state.facet(hostFacet)?.current;
    if (host) f(host, view, unit, text);
    return true;
  });

/** Replaces `from..to` with a link and selects the link. */
function putLink(view: EditorView, from: number, to: number, before: string, link: string) {
  const start = from + before.length;
  view.dispatch({ changes: { from, to, insert: before + link }, ...select({ level: "link", from: start, to: start + link.length }), userEvent: "input" });
}

/** Space n: a new note from the selected unit, linked in its place (a section keeps its heading). */
const newNote = withHost((host, view, unit, text) => {
  const plan = noteFrom(text, unit, several(view.state));
  if (!plan) return;
  const hint =
    unit.level === "section" && !several(view.state) ? "The section's text moves into the note, with a link under its heading." : plan.body ? "The text moves into the note and a link takes its place." : "The text becomes a link to the new note.";
  host.newNote({
    title: plan.title,
    body: plan.body,
    hint,
    done: (title, id) => putLink(view, plan.from, plan.to, plan.before, `[${title.trim()}](./${id}.md)`),
  });
});

/** Space l: link the selected unit's words to a note (or point the selected link at it). */
const linkTo = withHost((host, view, unit) =>
  host.pickNote((note) => {
    const change = linkUnit(view.state.doc.toString(), unitOf(view.state) ?? unit, note.id);
    putLink(view, change.from, change.to, "", change.insert);
  }),
);

/** ms then a key: wrap the selection in bold, italic, quotes, code or brackets. */
const surroundSelection = (wrap: [string, string]) =>
  withUnit((view, _unit, text) => apply(view, surround(text, runOf(view.state), wrap), "input"));

/** md: unlink the selected link, or remove the wrapping around the selection. */
const unwrapSelection = withUnit((view, unit, text) => apply(view, unwrap(text, unit), "input"));

/** / : opens the search prompt at the bottom of the editor. */
const startSearch: Command = (view) => {
  view.dispatch({ effects: setSearching.of({ query: "", origin: unitOf(view.state) }) });
  return true;
};

/** A transaction (or none) with more effects added. */
const withEffects = (spec: TransactionSpec | null, ...extra: StateEffect<unknown>[]): TransactionSpec => ({ ...spec, effects: [...((spec?.effects as StateEffect<unknown>[] | undefined) ?? []), ...extra] });

/** Selects a match, as a unit of its own, so actions work on it. */
const selectMatch = (m: { from: number; to: number }): TransactionSpec => select({ level: "word", from: m.from, to: m.to });

/** n and N: the next or previous match of the last search, going round the note. */
const searchAgain =
  (dir: 1 | -1): Command =>
  (view, n = 1) => {
    const s = view.state.field(modalState);
    const matches = findAll(view.state.doc.toString(), s.lastSearch);
    let pos = s.unit?.from ?? view.state.selection.main.head;
    let match: { from: number; to: number } | null = null;
    for (let i = 0; i < n; i++) {
      match = nextMatch(matches, pos, dir);
      if (!match) break;
      pos = match.from;
    }
    if (match) view.dispatch(selectMatch(match));
    return true;
  };

/** The search prompt: as you type, the next match from where you started is selected. Enter keeps it; Esc goes back. */
function searchPrompt(view: EditorView): Panel {
  const dom = document.createElement("div");
  dom.className = "cm-space-hint cm-search-prompt";
  const label = document.createElement("span");
  label.textContent = "/";
  const input = document.createElement("input");
  input.setAttribute("aria-label", "Search the note");
  input.title = "Enter keeps the match, Esc goes back; then n and N for the next and previous. A capital letter matches case";
  dom.append(label, input);
  const origin = () => view.state.field(modalState).searching?.origin ?? null;
  const close = (keep: boolean) => {
    const query = input.value;
    const back = origin();
    const effects = [setSearching.of(null), ...(keep && query ? [setLastSearch.of(query)] : [])];
    view.dispatch(withEffects(!keep && back ? select(back) : null, ...effects));
    view.focus();
  };
  input.addEventListener("input", () => {
    const query = input.value;
    const match = nextMatch(findAll(view.state.doc.toString(), query), origin()?.from ?? view.state.selection.main.head, 1, true);
    input.classList.toggle("missing", !!query && !match);
    const back = origin();
    // No match: stay where the search started.
    view.dispatch(withEffects(match ? selectMatch(match) : back ? select(back) : null, setSearching.of({ query, origin: back })));
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close(e.key === "Enter" && !input.classList.contains("missing"));
    }
  });
  return { dom, top: false, mount: () => input.focus() };
}

/** Space h: go to a heading, picked from a list. */
const goToHeading = withHost((host, view, _unit, text) =>
  host.pickHeading(headingItems(text), "Go to a heading", (h) => {
    const section = unitAt(view.state.doc.toString(), "section", h.from);
    if (section) view.dispatch(select(section));
  }),
);

/** gd: follow the link selected (or the first link in the selected unit). */
const followLink = withHost((host, _view, unit, text) => {
  const link = linkIn(text, unit);
  if (link) host.follow(link.href);
});

/** Space p: peek at the linked note, as ⌘⇧E does. */
const peek = withUnit((view, unit, text) => {
  const link = linkIn(text, unit);
  if (!link) return true;
  view.dispatch({ selection: { anchor: link.from } });
  return togglePeekAtCursor(view);
});

/** Space s: shelve the linked note. */
const shelve = withHost((host, _view, unit, text) => {
  const link = linkIn(text, unit);
  const id = link && noteIdFromUrl(link.href);
  if (id) host.shelve(id);
});

const openMap = withHost((host) => host.openMap());

/** Normal-mode keys. Two-key commands start with their first key, e.g. "gg". */
const commands: Record<string, Command> = {
  h: out,
  ArrowLeft: out,
  l: into,
  ArrowRight: into,
  j: orExtend(1, down),
  ArrowDown: orExtend(1, down),
  k: orExtend(-1, up),
  ArrowUp: orExtend(-1, up),
  v: toggleExtend,
  "S-ArrowDown": extend(1),
  "S-ArrowUp": extend(-1),
  Escape: escape,
  gg: go((u, x) => u.end(x, -1)),
  ge: go((u, x) => u.end(x, 1)),
  i: insert("start"),
  a: insert("end"),
  o: insert("below"),
  O: insert("above"),
  J: move(1),
  K: move(-1),
  "~": toggleList,
  ">": shift(1),
  "<": shift(-1),
  d: del,
  c: change,
  y: yank,
  p: put(1),
  P: put(-1),
  u: history(undo),
  U: history(redo),
  gd: followLink,
  " n": newNote,
  " l": linkTo,
  " p": peek,
  " s": shelve,
  " m": openMap,
  " h": goToHeading,
  md: unwrapSelection,
  "/": startSearch,
  n: searchAgain(1),
  N: searchAgain(-1),
  ...Object.fromEntries(Object.entries(WRAPS).map(([key, wrap]) => [`ms${key}`, surroundSelection(wrap)])),
};

/** Shown at the bottom of the editor after a prefix (Space, m, ms), so the keys don't need remembering. */
const HINTS: Record<string, string> = {
  " ": "n new note from this · l link it to a note · h go to a heading · p peek · s shelve the linked note · m map · Esc cancel",
  m: "s surround with… · d remove the link or wrapping around this · Esc cancel",
  ms: "* bold · _ italic · \" quotes · ` code · ( brackets · Esc cancel",
};

/** Shown while a count is being typed. */
function countHint(view: EditorView): Panel {
  const dom = document.createElement("div");
  dom.className = "cm-space-hint";
  const show = (state: EditorState) => (dom.textContent = `${state.field(modalState).count} ×  then j k h l (or arrows), J K, > <, ⇧↓ ⇧↑ · Esc cancel`);
  show(view.state);
  return { dom, top: false, update: (u) => show(u.state) };
}

function prefixHint(view: EditorView): Panel {
  const dom = document.createElement("div");
  dom.className = "cm-space-hint";
  const show = (state: EditorState) => (dom.textContent = HINTS[state.field(modalState).pending] ?? "");
  show(view.state);
  return { dom, top: false, update: (u) => show(u.state) };
}

/** The keys a count repeats. */
const counted = new Set(["n", "N", "h", "j", "k", "l", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "S-ArrowUp", "S-ArrowDown", "J", "K", ">", "<"]);

/** Every half-typed command: g and Space, m and then ms. */
const prefixes = new Set(
  Object.keys(commands)
    .filter((k) => k.length > 1 && !k.startsWith("Arrow") && !k.startsWith("S-") && k !== "Escape")
    .flatMap((k) => Array.from({ length: k.length - 1 }, (_, i) => k.slice(0, i + 1))),
);

export function handleKey(view: EditorView, e: KeyboardEvent): boolean {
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
  // Shift-arrows are named apart from arrows; other shifted keys arrive as capitals or symbols.
  // A count: digits before a command (0 only after another digit).
  if (!state.pending && /^[0-9]$/.test(e.key) && (e.key !== "0" || state.count)) {
    view.dispatch({ effects: setCount.of(Math.min(state.count * 10 + Number(e.key), 999)) });
    return true;
  }
  if (state.count && e.key === "Escape") {
    view.dispatch({ effects: setCount.of(0) });
    return true;
  }
  const key = state.pending + (e.shiftKey && e.key.startsWith("Arrow") ? `S-${e.key}` : e.key);
  const command = commands[key];
  const clear = state.pending || state.count ? { effects: [setPending.of(""), setCount.of(0)] } : null;
  if (command) {
    if (clear) view.dispatch(clear);
    return counted.has(key) ? command(view, state.count || 1) : command(view);
  }
  if (prefixes.has(key)) {
    view.dispatch({ effects: [setPending.of(key), setCount.of(0)] });
    return true;
  }
  if (clear) view.dispatch(clear);
  // Anything else does nothing, so stray keys never type into the text.
  return e.key.length === 1 || ["Enter", "Backspace", "Delete", "Tab", "Escape"].includes(e.key);
}

const unitMark = (level: string) => Decoration.mark({ class: `cm-unit cm-unit-${level}` });
const sectionLine = Decoration.line({ class: "cm-unit-section" });
const searchMark = Decoration.mark({ class: "cm-search-hit" });

/** Highlights the selected unit, and marks the lines of the section it's in. */
const highlight = EditorView.decorations.compute([modalState, "doc"], (state) => {
  const { mode, unit } = state.field(modalState);
  const builder = new RangeSetBuilder<Decoration>();
  if (mode !== "normal" || !unit || unit.to > state.doc.length) return builder.finish();
  // The bar runs down the selected section(s); for smaller units, down the section(s) they're in,
  // from the one where the selection starts to the one where it ends.
  const units = unitsOf(state.doc);
  const around = (pos: number) => units.sectionOf({ level: "block", from: pos, to: pos });
  const section =
    unit.level === "section"
      ? unit
      : (units.sectionOf(unit) ?? (around(unit.from) || around(unit.to) ? { from: (around(unit.from) ?? unit).from, to: (around(unit.to) ?? unit).to } : null));
  const marks: { from: number; to: number; deco: Decoration; line: boolean }[] = [];
  if (section) {
    for (let pos = section.from; pos <= section.to; ) {
      const line = state.doc.lineAt(pos);
      marks.push({ from: line.from, to: line.from, deco: sectionLine, line: true });
      pos = line.to + 1;
    }
  }
  // A section is highlighted by its heading (or headings, for several); the bar shows how far it runs.
  if (unit.level === "section") {
    const sections = units.sections;
    for (const r of runOf(state)) {
      const s = sections.find((x) => x.from === r.from);
      if (s) marks.push({ from: s.from, to: s.headingEnd, deco: unitMark("section"), line: false });
    }
  } else if (unit.to > unit.from) marks.push({ from: unit.from, to: unit.to, deco: unitMark(unit.level), line: false });
  // Ranges must be added in order, with line decorations before marks starting at the same place.
  // While searching, every match is marked.
  const searching = state.field(modalState).searching;
  if (searching?.query) for (const m of findAll(state.doc.toString(), searching.query, 1000)) marks.push({ from: m.from, to: m.to, deco: searchMark, line: false });
  marks.sort((a, b) => a.from - b.from || Number(b.line) - Number(a.line));
  for (const m of marks) builder.add(m.from, m.to, m.deco);
  return builder.finish();
});

/** Modal editing, starting in normal mode. `onMode` hears every change of mode. */
export function modal(onMode: (mode: Mode) => void, host: { current: ModalHost }) {
  return [
    modalState,
    hostFacet.of(host),
    showPanel.compute([modalState], (s) => (HINTS[s.field(modalState).pending] ? prefixHint : s.field(modalState).count ? countHint : null)),
    showPanel.compute([modalState], (s) => (s.field(modalState).searching ? searchPrompt : null)),
    highlight,
    Prec.highest(keymap.of([{ any: handleKey }])),
    EditorView.editorAttributes.compute([modalState], (s) => ({ class: s.field(modalState).mode === "normal" ? "cm-mode-normal" : "cm-mode-insert" })),
    EditorView.updateListener.of((u) => {
      const before = modeOf(u.startState);
      const after = modeOf(u.state);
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
