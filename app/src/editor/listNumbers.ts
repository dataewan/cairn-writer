// Numbered lists keep their numbers in order as you edit: add, delete, move, nest or paste an item
// and the list counts up again, in the same edit (one ⌘Z undoes both).
import { EditorState, type ChangeSpec, type Text, type Transaction } from "@codemirror/state";
import { renumberLists } from "./actions";

const ORDERED = /^\s*\d+[.)]\s/;
const FENCE = /^\s*(```|~~~)/;

/** The changes that renumber the lists touched by `tr`, in its new document; empty if none need it. */
export function renumberChanges(tr: Transaction): ChangeSpec[] {
  const doc = tr.newDoc;
  // The lines the edit touched, and one either side (deleting an item leaves its neighbours to fix).
  const touched = new Set<number>();
  tr.changes.iterChangedRanges((_fa, _ta, from, to) => {
    const first = doc.lineAt(from).number;
    const last = doc.lineAt(to).number;
    for (let n = Math.max(1, first - 1); n <= Math.min(doc.lines, last + 1); n++) touched.add(n);
  });
  const changes: ChangeSpec[] = [];
  const done = new Set<number>();
  for (const n of [...touched].sort((a, b) => a - b)) {
    if (done.has(n) || !ORDERED.test(doc.line(n).text)) continue;
    const { start, lines } = listAround(doc, n);
    lines.forEach((_, i) => done.add(start + i));
    // Numbers in code are left alone.
    if (lines.some((l) => FENCE.test(l))) continue;
    const fixed = renumberLists(lines, n - start, startingNumber(tr, start, lines));
    fixed.forEach((text, i) => {
      if (text === lines[i]) return;
      const line = doc.line(start + i);
      // Only the number changes, at the start of the line.
      const old = /^\s*\d+/.exec(line.text)![0];
      const now = /^\s*\d+/.exec(text)![0];
      changes.push({ from: line.from, to: line.from + old.length, insert: now });
    });
  }
  return changes;
}

/**
 * Where the list (lines `lines`, from line `start` of the new document) should start counting: as
 * it did before the edit, so moving or deleting its first item doesn't change where it starts.
 * Undefined, to keep its first number, if the edit changed that number (typing "3." to start at
 * 3) or there was no list there before (a pasted list keeps its own).
 */
function startingNumber(tr: Transaction, start: number, lines: string[]): number | undefined {
  const i = lines.findIndex((l) => ORDERED.test(l));
  const line = tr.newDoc.line(start + i);
  const number = /^\s*\d+[.)]/.exec(line.text)![0];
  // Typed over: new text overlapping the number (a deletion next to it doesn't count). Moving
  // items rewrites their lines, numbers and all, but that's not choosing a number.
  const numberFrom = line.from + number.length - number.trimStart().length;
  const numberTo = line.from + number.length;
  let edited = false;
  tr.changes.iterChangedRanges((_fa, _ta, from, to) => {
    if (to > from && from < numberTo && to > numberFrom) edited = true;
  });
  if (edited && !tr.isUserEvent("move")) return undefined;
  // The same place before the edit, and the list there.
  const old = tr.startState.doc;
  const before = old.lineAt(tr.changes.invertedDesc.mapPos(tr.newDoc.line(start).from, 1)).number;
  const { lines: was } = listAround(old, before);
  const firstWas = was.find((l) => ORDERED.test(l));
  return firstWas ? Number(/\d+/.exec(firstWas)![0]) : undefined;
}

/** The list holding line `n`: the lines out to a blank line either side. */
function listAround(doc: Text, n: number): { start: number; lines: string[] } {
  let start = n;
  while (start > 1 && doc.line(start - 1).text.trim() !== "") start--;
  let end = n;
  while (end < doc.lines && doc.line(end + 1).text.trim() !== "") end++;
  const lines: string[] = [];
  for (let i = start; i <= end; i++) lines.push(doc.line(i).text);
  return { start, lines };
}

/**
 * Renumbers after your own edits only (typing, deleting, moving, pasting), never when a file is
 * loaded or changed on disk, so opening a note never rewrites it.
 */
export const listNumbers = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !(tr.isUserEvent("input") || tr.isUserEvent("delete") || tr.isUserEvent("move"))) return tr;
  const changes = renumberChanges(tr);
  return changes.length ? [tr, { changes, sequential: true }] : tr;
});
