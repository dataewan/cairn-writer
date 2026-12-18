// Back/forward history of places you've been: a file and a cursor position, like a browser's.

import type { Unit } from "./editor/units";

/** A file, a cursor position, and in modal editing the unit that was selected there. */
export type Place = { path: string; note?: string; pos: number; unit?: Unit | null };
export type History = { entries: Place[]; index: number };

const LIMIT = 100;

export const emptyHistory: History = { entries: [], index: -1 };

/**
 * Records moving from `from` (where you are now, with its latest cursor position) to `to`.
 * Anything you'd gone back past is dropped, as in a browser.
 */
export function visit(h: History, from: Place | null, to: Place): History {
  const entries = h.entries.slice(0, h.index + 1);
  if (from && entries.length) entries[entries.length - 1] = from;
  else if (from) entries.push(from);
  const last = entries[entries.length - 1];
  if (!last || last.path !== to.path || last.pos !== to.pos) entries.push(to);
  const trimmed = entries.slice(-LIMIT);
  return { entries: trimmed, index: trimmed.length - 1 };
}

/** Steps back (`-1`) or forward (`1`), remembering where you are now. `null` at either end. */
export function step(h: History, current: Place | null, dir: -1 | 1): { history: History; place: Place } | null {
  const index = h.index + dir;
  if (index < 0 || index >= h.entries.length) return null;
  const entries = [...h.entries];
  if (current && h.index >= 0) entries[h.index] = current;
  return { history: { entries, index }, place: entries[index] };
}

export const canStep = (h: History, dir: -1 | 1) => h.index + dir >= 0 && h.index + dir < h.entries.length;
