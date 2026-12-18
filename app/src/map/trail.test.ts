import { describe, expect, it } from "vitest";
import { centreOn, current, moveTo, startTrail } from "./trail";

const note = (id: string) => ({ kind: "note" as const, id });

describe("map trail", () => {
  it("adds centres and drops what was ahead, as a browser does", () => {
    let t = startTrail(note("a"));
    t = centreOn(t, note("b"));
    t = centreOn(t, note("c"));
    t = moveTo(t, t.index - 2);
    expect(current(t)).toEqual(note("a"));
    t = centreOn(t, note("d"));
    expect(t.centres.map((c) => (c.kind === "note" ? c.id : ""))).toEqual(["a", "d"]);
  });

  it("ignores centring on the current centre, and stays within the trail", () => {
    const t = startTrail(note("a"));
    expect(centreOn(t, note("a"))).toBe(t);
    expect(moveTo(t, 5).index).toBe(0);
    expect(moveTo(t, -1).index).toBe(0);
  });
});
