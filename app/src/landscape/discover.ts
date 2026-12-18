// Discoveries on the Landscape: notes worth a second look, found from the vectors and links alone.
//  - loners: notes that belong to no topic;
//  - bridges: notes nearly as close to another topic as to their own;
//  - strangers: pairs of notes very close in meaning, with no link between them;
//  - islands: the smallest topics.

import type { Topic } from "./topics";

export type Bridge = { note: number; topics: [number, number]; score: number };
export type Stranger = { a: number; b: number; score: number };

const dot = (a: number[], b: number[]) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

/** Each topic's average direction, length 1. */
function centroids(vectors: number[][], topics: Topic[]): number[][] {
  return topics.map((t) => {
    const mean = vectors[t.members[0]].map((_, d) => t.members.reduce((s, i) => s + vectors[i][d], 0));
    const n = Math.hypot(...mean) || 1;
    return mean.map((x) => x / n);
  });
}

/** Loners: notes in no topic, the least linked first, then the oldest (ids start with the date). */
export function loners(of: number[], ids: string[], linkCount: number[]): number[] {
  return of
    .map((_, i) => i)
    .filter((i) => of[i] < 0)
    .sort((a, b) => linkCount[a] - linkCount[b] || ids[a].localeCompare(ids[b]));
}

/**
 * Bridges: notes whose second-closest topic is nearly as close as their closest. Scored by how
 * close the second is, less the gap to the first, so a note firmly between two topics comes first.
 * Loners can be bridges too. At most two bridges join any one pair of topics.
 */
export function bridges(vectors: number[][], topics: Topic[], limit = 30): Bridge[] {
  if (topics.length < 2) return [];
  const centres = centroids(vectors, topics);
  const out: Bridge[] = [];
  vectors.forEach((v, note) => {
    const sims = centres.map((c, t) => [dot(v, c), t] as const).sort((a, b) => b[0] - a[0]);
    const [[first, a], [second, b]] = sims;
    out.push({ note, topics: [a, b], score: second - (first - second) });
  });
  // At most two per pair of topics, so two neighbouring topics don't fill the list.
  const perPair = new Map<string, number>();
  return out
    .sort((x, y) => y.score - x.score)
    .filter((x) => {
      const key = [...x.topics].sort((p, q) => p - q).join("-");
      const n = perPair.get(key) ?? 0;
      perPair.set(key, n + 1);
      return n < 2;
    })
    .slice(0, limit);
}

/**
 * Strangers: the closest pairs of notes with no link between them (either way), closest first.
 * Each note appears in at most one pair, so the list isn't one busy note over and over.
 */
export function strangers(vectors: number[][], linked: (a: number, b: number) => boolean, limit = 30): Stranger[] {
  const pairs: Stranger[] = [];
  for (let a = 0; a < vectors.length; a++) {
    // Each note's single closest unlinked neighbour is enough to find the closest pairs.
    let best: Stranger | null = null;
    for (let b = 0; b < vectors.length; b++) {
      if (b === a || linked(a, b)) continue;
      const score = dot(vectors[a], vectors[b]);
      if (!best || score > best.score) best = { a: Math.min(a, b), b: Math.max(a, b), score };
    }
    if (best) pairs.push(best);
  }
  pairs.sort((x, y) => y.score - x.score);
  const used = new Set<number>();
  const out: Stranger[] = [];
  for (const p of pairs) {
    if (used.has(p.a) || used.has(p.b)) continue;
    used.add(p.a);
    used.add(p.b);
    out.push(p);
    if (out.length === limit) break;
  }
  return out;
}

/** Islands: topics, smallest first. */
export function islands(topics: Topic[]): number[] {
  return topics.map((_, i) => i).sort((a, b) => topics[a].members.length - topics[b].members.length || a - b);
}
