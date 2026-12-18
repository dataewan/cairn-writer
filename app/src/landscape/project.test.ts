import { describe, expect, it } from "vitest";
import { centred, fit, project, seeded } from "./project";

/** Two clumps of vectors in 8 dimensions, around different directions. */
function clumps(n: number): number[][] {
  const r = seeded(7);
  return Array.from({ length: n * 2 }, (_, i) => Array.from({ length: 8 }, (_, d) => (d === (i < n ? 0 : 4) ? 1 : 0) + (r() - 0.5) * 0.2));
}

describe("laying out the landscape", () => {
  it("fits points into 0–1, keeping their shape", () => {
    const p = fit([[0, 0], [10, 5], [5, 0]]);
    expect(p[0]).toEqual({ x: 0, y: 0.25 });
    expect(p[1]).toEqual({ x: 1, y: 0.75 });
  });

  it("takes away the average direction, keeping each vector length 1", () => {
    const c = centred([[1, 1], [1, -1]]);
    expect(c[0][0]).toBeCloseTo(0);
    expect(c[0][1]).toBeCloseTo(1);
    expect(c[1][1]).toBeCloseTo(-1);
  });

  it("is the same each time for the same notes", async () => {
    const v = clumps(20);
    expect(await project(v)).toEqual(await project(v));
  });

  it("keeps notes close in meaning close together", async () => {
    const p = await project(clumps(20));
    const mean = (ps: typeof p) => ({ x: ps.reduce((s, q) => s + q.x, 0) / ps.length, y: ps.reduce((s, q) => s + q.y, 0) / ps.length });
    const a = mean(p.slice(0, 20));
    const b = mean(p.slice(20));
    const spread = (ps: typeof p, m: { x: number; y: number }) => Math.max(...ps.map((q) => Math.hypot(q.x - m.x, q.y - m.y)));
    // Each clump is tighter than the gap between them.
    expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(Math.max(spread(p.slice(0, 20), a), spread(p.slice(20), b)));
  });

  it("lays out one or two notes in a row", async () => {
    expect(await project([[1, 0]])).toEqual([{ x: 0.5, y: 0.5 }]);
  });
});
