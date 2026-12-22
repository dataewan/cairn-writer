// Moving around the Landscape by keys, and keeping its layout when notes come and go.
import type { Laid, Point } from "./project";

export type Direction = "left" | "right" | "up" | "down";

const UNIT: Record<Direction, Point> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, up: { x: 0, y: -1 }, down: { x: 0, y: 1 } };

/**
 * The nearest note from `from` in a direction: within 60° either side of it, preferring notes
 * straight ahead (a note off to the side counts as further away). Null at the edge.
 */
export function nearestInDirection(points: Point[], from: number, dir: Direction, allowed: (i: number) => boolean = () => true): number | null {
  const u = UNIT[dir];
  const p = points[from];
  let best: number | null = null;
  let bestScore = Infinity;
  points.forEach((q, i) => {
    if (i === from || !allowed(i)) return;
    const dx = q.x - p.x;
    const dy = q.y - p.y;
    const ahead = dx * u.x + dy * u.y;
    const across = Math.abs(dx * u.y - dy * u.x);
    // tan 60° ≈ 1.73: anything wider than that isn't "that way".
    if (ahead <= 0 || across > ahead * 1.73) return;
    const score = Math.hypot(ahead, across * 2);
    if (score < bestScore) [bestScore, best] = [score, i];
  });
  return best;
}

/** How many of the closest saved notes place a new one. */
const NEIGHBOURS = 5;

/**
 * The saved layout brought up to date with the notes as they are now, without laying it all out
 * again. Notes that are gone drop out. A new note goes at the average place of the saved notes
 * nearest it in meaning, and into their topic if most of them share one (otherwise it's a loner).
 * `vectors` are the current notes' vectors, in the order of `ids`.
 */
export function extendLayout(saved: Laid & { ids: string[] }, ids: string[], vectors: number[][]): Laid {
  const was = new Map(saved.ids.map((id, i) => [id, i]));
  const kept = ids.map((id, i) => [i, was.get(id)] as const).filter((x): x is readonly [number, number] => x[1] !== undefined);
  const points: Point[] = new Array(ids.length);
  const of: number[] = new Array(ids.length).fill(-1);
  for (const [now, before] of kept) {
    points[now] = saved.points[before];
    of[now] = saved.of[before];
  }
  const dot = (a: number[], b: number[]) => a.reduce((s, x, d) => s + x * b[d], 0);
  ids.forEach((_, i) => {
    if (points[i]) return;
    const near = kept
      .map(([now]) => [dot(vectors[i], vectors[now]), now] as const)
      .sort((a, b) => b[0] - a[0])
      .slice(0, NEIGHBOURS);
    if (!near.length) return (points[i] = { x: 0.5, y: 0.5 });
    points[i] = { x: near.reduce((s, [, n]) => s + points[n].x, 0) / near.length, y: near.reduce((s, [, n]) => s + points[n].y, 0) / near.length };
    const votes = new Map<number, number>();
    for (const [, n] of near) if (of[n] >= 0) votes.set(of[n], (votes.get(of[n]) ?? 0) + 1);
    const [topic, count] = [...votes.entries()].sort((a, b) => b[1] - a[1])[0] ?? [-1, 0];
    of[i] = count > near.length / 2 ? topic : -1;
  });
  // Topics keep their most typical note, if it's still here. One whose notes have all gone is
  // dropped, and the rest renumbered in order.
  const renumber = new Map<number, number>();
  const topics: Laid["topics"] = [];
  saved.topics.forEach((t, ti) => {
    const members = of.map((o, i) => (o === ti ? i : -1)).filter((i) => i >= 0);
    if (!members.length) return;
    renumber.set(ti, topics.length);
    const central = ids.indexOf(saved.ids[t.central]);
    topics.push({ members, central: central >= 0 && of[central] === ti ? central : members[0] });
  });
  return { points, of: of.map((o) => (o < 0 ? -1 : renumber.get(o)!)), topics };
}

/** How much has changed since the layout was saved: the share of notes now that are new. */
export function newShare(savedIds: string[], ids: string[]): number {
  const was = new Set(savedIds);
  return ids.length ? ids.filter((id) => !was.has(id)).length / ids.length : 0;
}

/** A title to draw beside a dot, and its box on screen. */
export type TitleBox = { i: number; x: number; y: number; w: number; h: number };

/**
 * Which dots get their title written beside them: in `order` (most wanted first), each one that
 * fits without overlapping a title already placed or a box in `taken` (the topic names). A title
 * starts just right of its dot; `width` says how wide it would be.
 */
export function placeTitles(dots: { i: number; x: number; y: number }[], width: (i: number) => number, taken: { x: number; y: number; w: number; h: number }[] = [], h = 14): TitleBox[] {
  const placed: TitleBox[] = [];
  const clash = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  for (const d of dots) {
    const box = { i: d.i, x: d.x + 6, y: d.y - h / 2, w: width(d.i), h };
    if (taken.some((t) => clash(box, t)) || placed.some((p) => clash(box, p))) continue;
    placed.push(box);
  }
  return placed;
}

/**
 * Where topic names go: each is pulled inside the canvas (`width` wide) if it would run off an
 * edge, and the biggest topics are named first; a name that would overlap one already placed is
 * left out (it comes back as you zoom in and the topics spread apart). `w` is a name's width
 * from where its text starts; its coloured dot sits 14 to the left of that.
 */
export function placeTopicNames<T extends { at: { x: number; y: number }; w: number; size: number }>(labels: T[], width: number): T[] {
  const kept: { x: number; y: number; w: number; h: number }[] = [];
  const clash = (a: (typeof kept)[number], b: (typeof kept)[number]) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const out: T[] = [];
  for (const l of [...labels].sort((a, b) => b.size - a.size)) {
    // The box runs from the dot (14 left of the text) to the end of the name, 18 high above the baseline.
    const x = Math.max(18, Math.min(l.at.x, width - 4 - l.w));
    const box = { x: x - 14, y: l.at.y - 14, w: l.w + 14, h: 18 };
    if (kept.some((k) => clash(box, k))) continue;
    kept.push(box);
    out.push({ ...l, at: { x, y: l.at.y } });
  }
  return out;
}
