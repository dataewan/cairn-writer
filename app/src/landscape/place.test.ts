import { describe, expect, it } from "vitest";
import { extendLayout, nearestInDirection, newShare, placeTitles, placeTopicNames } from "./place";

describe("moving between notes by keys", () => {
  const points = [
    { x: 0.5, y: 0.5 }, // 0: start
    { x: 0.7, y: 0.52 }, // 1: right, nearly level
    { x: 0.6, y: 0.9 }, // 2: down, a little right
    { x: 0.3, y: 0.5 }, // 3: left
    { x: 0.55, y: 0.2 }, // 4: up
    { x: 0.62, y: 0.7 }, // 5: down and right, nearer
  ];
  it("goes to the nearest note that way", () => {
    expect(nearestInDirection(points, 0, "right")).toBe(1);
    expect(nearestInDirection(points, 0, "left")).toBe(3);
    expect(nearestInDirection(points, 0, "up")).toBe(4);
    expect(nearestInDirection(points, 0, "down")).toBe(5);
  });
  it("stops at the edge", () => {
    expect(nearestInDirection(points, 3, "left")).toBeNull();
  });
  it("prefers a note straight ahead over a nearer one off to the side", () => {
    const p = [{ x: 0, y: 0 }, { x: 0.1, y: 0.15 }, { x: 0.25, y: 0 }];
    expect(nearestInDirection(p, 0, "right")).toBe(2);
  });
});

describe("keeping the layout as notes come and go", () => {
  const saved = {
    ids: ["a", "b", "c", "d"],
    points: [{ x: 0, y: 0 }, { x: 0.1, y: 0 }, { x: 1, y: 1 }, { x: 0.9, y: 1 }],
    of: [0, 0, 1, 1],
    topics: [
      { members: [0, 1], central: 0 },
      { members: [2, 3], central: 3 },
    ],
  };
  // a, b point along x; c, d along y. The new note "e" points along x.
  const vectors = [[1, 0], [0.9, 0.1], [0, 1], [0.1, 0.9], [0.95, 0.05]];

  it("keeps saved places, drops notes that are gone, and puts a new note among its nearest", () => {
    const laid = extendLayout(saved, ["a", "b", "d", "e"], [vectors[0], vectors[1], vectors[3], vectors[4]]);
    expect(laid.points[0]).toEqual({ x: 0, y: 0 });
    expect(laid.points[2]).toEqual({ x: 0.9, y: 1 });
    // e sits among a, b and d's average place, nearer a and b's side.
    expect(laid.points[3].x).toBeLessThan(0.5);
    expect(laid.of).toEqual([0, 0, 1, 0]);
    expect(laid.topics[0].members).toEqual([0, 1, 3]);
    // c was topic 1's most typical note; it's gone, so another takes its place.
    expect(laid.topics[1]).toEqual({ members: [2], central: 2 });
  });

  it("drops a topic whose notes have all gone, renumbering the rest", () => {
    const laid = extendLayout(saved, ["c", "d"], [vectors[2], vectors[3]]);
    expect(laid.topics).toEqual([{ members: [0, 1], central: 1 }]);
    expect(laid.of).toEqual([0, 0]);
  });

  it("says how much is new", () => {
    expect(newShare(["a", "b"], ["a", "b", "c", "d"])).toBe(0.5);
    expect(newShare(["a"], [])).toBe(0);
  });
});

describe("titles beside dots", () => {
  it("places titles in order, skipping any that would overlap", () => {
    const dots = [
      { i: 0, x: 0, y: 0 },
      { i: 1, x: 20, y: 4 }, // overlaps 0's title
      { i: 2, x: 0, y: 30 },
      { i: 3, x: 200, y: 0 }, // under a topic name
    ];
    const placed = placeTitles(dots, () => 60, [{ x: 190, y: -10, w: 80, h: 20 }]);
    expect(placed.map((p) => p.i)).toEqual([0, 2]);
  });
});

describe("topic names", () => {
  const name = (x: number, y: number, size: number, w = 100) => ({ at: { x, y }, w, size });

  it("leaves out a smaller topic's name where it would overlap a bigger one's", () => {
    const placed = placeTopicNames([name(100, 100, 5), name(150, 105, 50)], 800);
    expect(placed.map((l) => l.size)).toEqual([50]);
  });

  it("keeps names that don't touch", () => {
    expect(placeTopicNames([name(100, 100, 5), name(100, 200, 50)], 800)).toHaveLength(2);
  });

  it("pulls a name back inside the right and left edges", () => {
    const [right] = placeTopicNames([name(760, 100, 5)], 800);
    expect(right.at.x + right.w).toBeLessThanOrEqual(796);
    const [left] = placeTopicNames([name(2, 100, 5)], 800);
    expect(left.at.x).toBe(18);
  });
});
