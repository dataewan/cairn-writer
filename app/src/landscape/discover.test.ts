import { describe, expect, it } from "vitest";
import { bridges, islands, loners, strangers } from "./discover";

const unit = (v: number[]) => {
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
};

describe("discoveries", () => {
  it("loners: notes in no topic, least linked then oldest first", () => {
    const of = [0, -1, -1, 1, -1];
    const ids = ["2020a", "2021b", "2019c", "2020d", "2018e"];
    const links = [0, 2, 0, 1, 0];
    expect(loners(of, ids, links)).toEqual([4, 2, 1]);
  });

  it("bridges: a note between two topics comes before notes firmly in one", () => {
    // Topic 0 points along x, topic 1 along y; note 4 sits between them.
    const vectors = [[1, 0], [0.95, 0.05], [0, 1], [0.05, 0.95], [0.7, 0.7]].map(unit);
    const topics = [
      { members: [0, 1], central: 0 },
      { members: [2, 3], central: 2 },
    ];
    const b = bridges(vectors, topics, 1);
    expect(b[0].note).toBe(4);
    expect([...b[0].topics].sort()).toEqual([0, 1]);
  });

  it("bridges: at most two join any one pair of topics", () => {
    const vectors = [[1, 0], [0, 1], [0.7, 0.7], [0.71, 0.69], [0.69, 0.71], [0.72, 0.68]].map(unit);
    const topics = [
      { members: [0], central: 0 },
      { members: [1], central: 1 },
    ];
    expect(bridges(vectors, topics).length).toBe(2);
  });

  it("strangers: the closest unlinked pair first, each note in one pair at most", () => {
    const vectors = [[1, 0, 0], [0.99, 0.1, 0], [0.98, 0.15, 0], [0, 0, 1], [0, 0.1, 0.99]].map(unit);
    // 0 and 1 are linked, so the closest strangers are 1 and 2.
    const linked = (a: number, b: number) => (a === 0 && b === 1) || (a === 1 && b === 0);
    const s = strangers(vectors, linked);
    expect([s[0].a, s[0].b]).toEqual([1, 2]);
    expect(s.some((p) => p.a === 3 && p.b === 4)).toBe(true);
    const seen = s.flatMap((p) => [p.a, p.b]);
    expect(new Set(seen).size).toBe(seen.length);
    expect(s.every((p) => !linked(p.a, p.b))).toBe(true);
  });

  it("islands: the smallest topics first", () => {
    const topics = [
      { members: [0, 1, 2], central: 0 },
      { members: [3], central: 3 },
      { members: [4, 5], central: 4 },
    ];
    expect(islands(topics)).toEqual([1, 2, 0]);
  });
});
