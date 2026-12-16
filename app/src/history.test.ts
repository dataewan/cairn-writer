import { describe, expect, it } from "vitest";
import { emptyHistory, step, visit } from "./history";

const a = { path: "/v/a.md", pos: 0 };
const b = { path: "/v/b.md", pos: 0 };
const c = { path: "/v/c.md", pos: 0 };

describe("history", () => {
  it("goes back to where you left, and forward again", () => {
    let h = visit(emptyHistory, null, a);
    h = visit(h, { ...a, pos: 42 }, b);
    const back = step(h, { ...b, pos: 7 }, -1)!;
    expect(back.place).toEqual({ ...a, pos: 42 });
    const fwd = step(back.history, { ...a, pos: 50 }, 1)!;
    expect(fwd.place).toEqual({ ...b, pos: 7 });
    expect(step(fwd.history, b, 1)).toBeNull();
  });

  it("drops forward history when you go somewhere new", () => {
    let h = visit(visit(emptyHistory, null, a), a, b);
    h = step(h, b, -1)!.history;
    h = visit(h, a, c);
    expect(h.entries.map((e) => e.path)).toEqual(["/v/a.md", "/v/c.md"]);
    expect(step(h, c, 1)).toBeNull();
  });

  it("records jumps within a file", () => {
    let h = visit(emptyHistory, null, a);
    h = visit(h, { ...a, pos: 10 }, { ...a, pos: 900 });
    expect(step(h, { ...a, pos: 905 }, -1)!.place).toEqual({ ...a, pos: 10 });
  });

  it("ignores a visit to where you already are", () => {
    const h = visit(visit(emptyHistory, null, a), a, a);
    expect(h.entries).toHaveLength(1);
  });
});
