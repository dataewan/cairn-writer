import { describe, expect, it } from "vitest";
import { layout } from "./layout";
import { moveSelection, type Rings } from "./keys";

// Four linked notes at 12, 3, 6 and 9 o'clock; similar notes beside two of them.
const linked = ["n", "e", "s", "w"].map((id) => ({ id }));
const similar = [
  { id: "near-e", score: 0.9, nearest: "e" },
  { id: "near-w", score: 0.5, nearest: "w" },
];
const rings: Rings = { centre: "c", inner: ["n", "e", "s", "w"], outer: similar, places: layout({ linked, similar }) };

describe("moving round the map", () => {
  it("goes clockwise and anticlockwise round a ring, wrapping", () => {
    expect(moveSelection(rings, "n", "clockwise")).toBe("e");
    expect(moveSelection(rings, "w", "clockwise")).toBe("n");
    expect(moveSelection(rings, "n", "anticlockwise")).toBe("w");
    expect(moveSelection(rings, "near-e", "clockwise")).toBe("near-w");
  });

  it("steps out from the centre to the top of the inner ring, then to the closest similar note", () => {
    expect(moveSelection(rings, "c", "out")).toBe("n");
    expect(moveSelection(rings, null, "out")).toBe("n");
    expect(moveSelection(rings, "e", "out")).toBe("near-e");
    expect(moveSelection(rings, "near-e", "out")).toBe("near-e");
  });

  it("steps in to the linked note a similar one is most like, then to the centre", () => {
    expect(moveSelection(rings, "near-w", "in")).toBe("w");
    expect(moveSelection(rings, "w", "in")).toBe("c");
    expect(moveSelection(rings, "c", "in")).toBe("c");
  });

  it("stays on the centre for round moves", () => {
    expect(moveSelection(rings, "c", "clockwise")).toBe("c");
  });

  it("skips an empty inner ring", () => {
    const only: Rings = { centre: null, inner: [], outer: similar.map((s) => ({ ...s, nearest: null })), places: layout({ linked: [], similar }) };
    // With nothing linked, similar notes are spread from the top, in order.
    expect(moveSelection(only, null, "out")).toBe("near-e");
    expect(moveSelection(only, "near-e", "in")).toBe(null);
  });
});
