// Laying the vault out in 2D: UMAP on the notes' embeddings, so notes close in meaning sit close
// together. Seeded, so the same notes always land in the same places, and cached between visits.
import { UMAP } from "umap-js";

export type Point = { x: number; y: number };

/** A small seeded random number generator (mulberry32), so UMAP lays out the same way each time. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Scales points to fit 0–1 both ways, keeping their shape (the longer side fills it). */
export function fit(points: number[][]): Point[] {
  if (!points.length) return [];
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const span = Math.max(maxX - minX, maxY - minY) || 1;
  // Centre the shorter side.
  const dx = (1 - (maxX - minX) / span) / 2;
  const dy = (1 - (maxY - minY) / span) / 2;
  return points.map(([x, y]) => ({ x: dx + (x - minX) / span, y: dy + (y - minY) / span }));
}

/**
 * The vectors with their average taken away, then scaled back to length 1. Embeddings from one
 * model share a large common direction, which blurs topics together; without it they separate.
 */
export function centred(vectors: number[][]): number[][] {
  if (!vectors.length) return [];
  const dims = vectors[0].length;
  const mean = new Array<number>(dims).fill(0);
  for (const v of vectors) for (let d = 0; d < dims; d++) mean[d] += v[d] / vectors.length;
  return vectors.map((v) => {
    const c = v.map((x, d) => x - mean[d]);
    const n = Math.hypot(...c) || 1;
    return c.map((x) => x / n);
  });
}

/**
 * The 2D layout of `vectors`, fitted to 0–1. Tuned on the vault, scoring how often a note's links
 * land among its ten nearest dots: centring, 10 neighbours and no minimum spacing did best
 * (46%, against 36% for UMAP's defaults). `onProgress` hears how far through it is (0–1).
 * Fewer than three notes can't be laid out by UMAP; they go in a row.
 */
export async function project(vectors: number[][], onProgress?: (done: number) => void, seed = 42): Promise<Point[]> {
  if (vectors.length < 3) return vectors.map((_, i) => ({ x: (i + 1) / (vectors.length + 1), y: 0.5 }));
  const umap = new UMAP({ nComponents: 2, nNeighbors: Math.min(10, vectors.length - 1), minDist: 0, random: seeded(seed) });
  const epochs = umap.initializeFit(centred(vectors));
  for (let i = 0; i < epochs; i++) {
    umap.step();
    // Let the UI breathe now and then.
    if (i % 20 === 0) {
      onProgress?.(i / epochs);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  return fit(umap.getEmbedding());
}

// Named for the layout's settings, so a change of settings lays it out afresh.
export const CACHE = "cairn.landscape.v3";

/** A layout and its topics, kept between visits, for exactly this set of notes. */
export type Laid = { points: Point[]; of: number[]; topics: { members: number[]; central: number }[] };
type Cached = Laid & { ids: string[] };

/** The saved layout, whatever notes it was made for. */
export function savedLayout(): Cached | null {
  try {
    return JSON.parse(localStorage.getItem(CACHE) ?? "null") as Cached | null;
  } catch {
    return null;
  }
}

/** The cached layout, if it was made for exactly these notes (in this order). */
export function cachedLayout(ids: string[]): Laid | null {
  try {
    const cached = JSON.parse(localStorage.getItem(CACHE) ?? "null") as Cached | null;
    if (!cached || cached.ids.length !== ids.length || cached.ids.some((id, i) => id !== ids[i])) return null;
    return cached;
  } catch {
    return null;
  }
}

export function cacheLayout(ids: string[], laid: Laid) {
  try {
    localStorage.setItem(CACHE, JSON.stringify({ ids, ...laid } satisfies Cached));
  } catch {
    // Only a convenience: it's laid out again next time.
  }
}
