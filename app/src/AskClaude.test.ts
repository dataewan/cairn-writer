import { describe, expect, it } from "vitest";
import { noteBody, outlineOf } from "./AskClaude";
import type { NoteSummary } from "./ipc";

describe("Ask Claude", () => {
  it("reads the title and outline, ignoring code", () => {
    expect(outlineOf("# Essay\n\n## One\ntext\n```\n# not this\n```\n### One.a")).toEqual({ title: "Essay", outline: ["# Essay", "## One", "### One.a"] });
    expect(outlineOf("no headings").title).toBeNull();
  });

  it("makes a note body that links back to the sources", () => {
    const notes = new Map<string, NoteSummary>([
      ["202001010900-a", { id: "202001010900-a", title: "A note", created: null, private: false, excerpt: "", path: "" }],
    ]);
    const body = noteBody({ kind: "to research", title: "T", text: "Look into X.", research: "Smith 2020", notes: ["202001010900-a", "gone"] }, notes);
    expect(body).toBe("Look into X.\n\nTo research: Smith 2020\n\n- [A note](./202001010900-a.md)\n");
  });
});

describe("ask history", () => {
  it("formats times as today's clock or a date", async () => {
    const { when } = await import("./AskClaude");
    const now = new Date("2026-12-15T15:00:00");
    expect(when("2026-12-15T10:32:00", now)).toMatch(/10[:.]32/);
    expect(when("2026-12-14T10:32:00", now)).toMatch(/14/);
  });

  it("marks asks that were running when the app closed as interrupted", async () => {
    const { restore } = await import("./asks");
    const jobs = restore(JSON.stringify([{ id: "a", status: "running", points: [] }, { id: "b", status: "done", points: [] }]));
    expect(jobs.map((j) => j.status)).toEqual(["error", "done"]);
    expect(restore("not json")).toEqual([]);
  });
});
