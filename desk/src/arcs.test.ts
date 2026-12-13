import { describe, expect, it } from "vitest";
import { arcPath, arcWidth } from "./arcs";

describe("arcs", () => {
  it("grows with distance and is capped", () => {
    expect(arcWidth(0, 50, 100)).toBeLessThan(arcWidth(0, 300, 100));
    expect(arcWidth(0, 10000, 100)).toBe(100);
    expect(arcWidth(300, 0, 100)).toBe(arcWidth(0, 300, 100));
  });

  it("starts and ends at the cards", () => {
    const p = arcPath(10, 20, 220, 100);
    expect(p.startsWith("M 10 20")).toBe(true);
    expect(p.endsWith("10 220")).toBe(true);
  });
});
