import { describe, expect, it } from "vitest";
import { INNER, OUTER_MAX, OUTER_MIN, layout, norm, spread } from "./layout";

/** The smallest angle between two directions. */
const apart = (a: number, b: number) => Math.min(norm(a - b), norm(b - a));

describe("map layout", () => {
  it("puts linked notes evenly on the inner ring, starting at the top", () => {
    const p = layout({ linked: [{ id: "a" }, { id: "b" }, { id: "c" }, { id: "d" }], similar: [] });
    expect(p.get("a")!.x).toBeCloseTo(0);
    expect(p.get("a")!.y).toBeCloseTo(-INNER);
    expect(p.get("b")!.x).toBeCloseTo(INNER);
    for (const place of p.values()) expect(Math.hypot(place.x, place.y)).toBeCloseTo(INNER);
  });

  it("puts similar notes by the linked note they're most like, closer when more similar", () => {
    const p = layout({
      linked: [{ id: "a" }, { id: "b" }],
      similar: [
        { id: "s1", score: 0.9, nearest: "b" },
        { id: "s2", score: 0.5, nearest: "a" },
      ],
    });
    expect(apart(p.get("s1")!.angle, p.get("b")!.angle)).toBeLessThan(0.01);
    expect(apart(p.get("s2")!.angle, p.get("a")!.angle)).toBeLessThan(0.01);
    expect(p.get("s1")!.radius).toBeCloseTo(OUTER_MIN);
    expect(p.get("s2")!.radius).toBeCloseTo(OUTER_MAX);
  });

  it("keeps a crowd of similar notes apart", () => {
    const similar = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, score: i / 12, nearest: "a" }));
    const p = layout({ linked: [{ id: "a" }], similar });
    const angles = similar.map((s) => p.get(s.id)!.angle);
    for (let i = 0; i < angles.length; i++)
      for (let j = i + 1; j < angles.length; j++) expect(apart(angles[i], angles[j])).toBeGreaterThan(0.44);
  });

  it("spreads similar notes round the circle when nothing is linked", () => {
    const similar = Array.from({ length: 4 }, (_, i) => ({ id: `s${i}`, score: 0.5, nearest: null }));
    const p = layout({ linked: [], similar });
    const angles = similar.map((s) => p.get(s.id)!.angle);
    expect(apart(angles[0], angles[1])).toBeCloseTo(Math.PI / 2);
    expect(p.get("s0")!.radius).toBeCloseTo((OUTER_MIN + OUTER_MAX) / 2);
  });

  it("fills the circle exactly when every note needs the most room", () => {
    const out = spread([0, 0, 0, 0, 0, 0], Math.PI / 3);
    const sorted = out.map(norm).sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i] - sorted[i - 1]).toBeCloseTo(Math.PI / 3, 2);
  });
});

describe("spreading angles", () => {
  it("leaves angles alone when they're far enough apart", () => {
    expect(spread([0, 1, 2], 0.5)).toEqual([0, 1, 2]);
  });

  it("pushes a tight group apart around its middle", () => {
    const out = spread([1, 1, 1], 0.3);
    const sorted = [...out].sort((a, b) => a - b);
    expect(sorted[1] - sorted[0]).toBeGreaterThan(0.299);
    expect(sorted[2] - sorted[1]).toBeGreaterThan(0.299);
    expect((sorted[0] + sorted[2]) / 2).toBeCloseTo(1, 1);
  });

  it("pushes apart across the top of the circle", () => {
    const out = spread([0.05, 2 * Math.PI - 0.05], 0.4);
    expect(apart(out[0], out[1])).toBeGreaterThan(0.399);
  });
});
