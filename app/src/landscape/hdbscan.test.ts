import { describe, expect, it } from "vitest";
import { hdbscan } from "./hdbscan";
import { seeded } from "./project";

/** `n` points scattered around `centre`. */
function blob(centre: number[], n: number, spread: number, r: () => number): number[][] {
  return Array.from({ length: n }, () => centre.map((c) => c + (r() - 0.5) * spread));
}

describe("hdbscan", () => {
  it("finds separate groups, and leaves a far-off point as noise", () => {
    const r = seeded(1);
    const points = [...blob([0, 0], 20, 1, r), ...blob([10, 10], 20, 1, r), [30, -20]];
    const labels = hdbscan(points, 5);
    const a = labels[0];
    const b = labels[20];
    expect(a).not.toBe(-1);
    expect(b).not.toBe(-1);
    expect(a).not.toBe(b);
    expect(labels.slice(0, 20).every((l) => l === a)).toBe(true);
    expect(labels.slice(20, 40).every((l) => l === b)).toBe(true);
    expect(labels[40]).toBe(-1);
  });

  it("finds as many groups as there are, without being told", () => {
    const r = seeded(2);
    const points = [...blob([0, 0], 15, 1, r), ...blob([8, 0], 15, 1, r), ...blob([0, 8], 15, 1, r), ...blob([8, 8], 15, 1, r)];
    expect(new Set(hdbscan(points, 5).filter((l) => l >= 0)).size).toBe(4);
  });

  it("doesn't split a group smaller than the minimum off on its own", () => {
    const r = seeded(3);
    const points = [...blob([0, 0], 20, 1, r), ...blob([10, 0], 20, 1, r), ...blob([5, 8], 3, 0.5, r)];
    const labels = hdbscan(points, 5);
    // Two topics; the three stragglers aren't a third.
    expect(new Set(labels.filter((l) => l >= 0)).size).toBe(2);
    expect(new Set(labels.slice(40)).has(-1) || labels.slice(40).every((l) => l === labels[0] || l === labels[20])).toBe(true);
  });

  it("copes with too few points, and with identical points", () => {
    expect(hdbscan([[0, 0], [1, 1]], 5)).toEqual([-1, -1]);
    const same = [...Array(6)].map(() => [1, 1]);
    const labels = hdbscan([...same, ...blob([9, 9], 6, 1, seeded(4))], 3);
    expect(new Set(labels.slice(0, 6)).size).toBe(1);
    expect(labels[0]).not.toBe(-1);
  });
});
