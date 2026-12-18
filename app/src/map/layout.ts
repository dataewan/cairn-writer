// Where the Map puts each note: linked notes on an inner ring, similar unlinked notes on an
// outer one, near the linked note each is most like. Coordinates are in a unit square centred
// on 0,0, so the outer ring reaches radius 1.

export const INNER = 0.45;
export const OUTER_MIN = 0.68;
export const OUTER_MAX = 1;
/** The widest gap kept between neighbours on the outer ring, so a group stays together. */
const MAX_GAP = 0.45;

export type Place = { x: number; y: number; angle: number; radius: number };

export type LayoutInput = {
  linked: { id: string }[];
  similar: { id: string; score: number; nearest: string | null }[];
};

const TOP = -Math.PI / 2;
const TAU = 2 * Math.PI;

const at = (angle: number, radius: number): Place => ({ x: Math.cos(angle) * radius, y: Math.sin(angle) * radius, angle, radius });

/** Angles evenly round the circle, starting at the top. */
const even = (n: number, offset = 0) => Array.from({ length: n }, (_, i) => TOP + offset + (TAU * i) / n);

export function layout({ linked, similar }: LayoutInput): Map<string, Place> {
  const places = new Map<string, Place>();
  const inner = even(linked.length);
  linked.forEach((l, i) => places.set(l.id, at(inner[i], INNER)));

  if (similar.length === 0) return places;
  const gap = Math.min(TAU / similar.length, MAX_GAP);

  // Start each outer note at its nearest linked note's angle, spreading out notes that share
  // one; notes with no nearest are spread evenly, between the inner ones.
  const loose = similar.filter((s) => !s.nearest || !places.has(s.nearest));
  const looseAngles = even(loose.length, linked.length ? Math.PI / Math.max(linked.length, loose.length) : 0);
  const groups = new Map<string, number>();
  for (const s of similar) if (s.nearest && places.has(s.nearest)) groups.set(s.nearest, (groups.get(s.nearest) ?? 0) + 1);
  const seen = new Map<string, number>();
  const start = similar.map((s) => {
    if (!s.nearest || !places.has(s.nearest)) return looseAngles[loose.indexOf(s)];
    const j = seen.get(s.nearest) ?? 0;
    seen.set(s.nearest, j + 1);
    return places.get(s.nearest)!.angle + (j - (groups.get(s.nearest)! - 1) / 2) * gap;
  });

  const angles = spread(start, gap);

  const scores = similar.map((s) => s.score);
  const best = Math.max(...scores);
  const worst = Math.min(...scores);
  similar.forEach((s, i) => {
    const t = best > worst ? (best - s.score) / (best - worst) : 0.5;
    places.set(s.id, at(angles[i], OUTER_MIN + t * (OUTER_MAX - OUTER_MIN)));
  });
  return places;
}

/** Pushes angles apart until neighbours round the circle are at least `gap` apart. */
export function spread(angles: number[], gap: number): number[] {
  const n = angles.length;
  if (n < 2) return angles.slice();
  const order = angles.map((a, i) => ({ a: norm(a), i })).sort((p, q) => p.a - q.a);
  let out = order.map((o) => o.a);
  if (n * gap >= TAU - 1e-6) {
    // No room to spare: space them evenly, keeping their order.
    out = out.map((_, k) => out[0] + (TAU * k) / n);
  } else {
    for (let pass = 0; pass < 500; pass++) {
      let moved = false;
      for (let k = 0; k < n; k++) {
        // Neighbours in order round the circle; the last one's neighbour is the first, once round.
        const d = k < n - 1 ? out[k + 1] - out[k] : out[0] + TAU - out[k];
        if (d < gap - 1e-9) {
          const push = (gap - d) / 2;
          out[k] -= push;
          out[(k + 1) % n] += push;
          moved = true;
        }
      }
      if (!moved) break;
    }
  }
  const result = new Array<number>(n);
  order.forEach((o, k) => (result[o.i] = out[k]));
  return result;
}

/** An angle in [0, 2π). */
export const norm = (a: number) => ((a % TAU) + TAU) % TAU;
