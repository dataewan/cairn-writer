import { describe, expect, it } from "vitest";
import { mergeMatches, titleMatches, type Openable } from "./QuickOpen";
import type { SearchHit } from "./ipc";

const note = (id: string, title: string) => ({ id, title, created: null, private: false, excerpt: "", path: `/v/${id}.md` });
const items: Openable[] = [
  { path: "/v/cairn-essay.md", title: "essay", draft: "essay" },
  { path: "/v/a.md", title: "Attention residue", note: note("a", "Attention residue") },
  { path: "/v/b.md", title: "Deep work", note: note("b", "Deep work") },
];

describe("quick open", () => {
  it("matches every word against titles and paths", () => {
    expect(titleMatches(items, "attention res").map((i) => i.path)).toEqual(["/v/a.md"]);
    expect(titleMatches(items, "").length).toBe(3);
  });

  it("lists title matches first, then text matches not already shown", () => {
    const hits: SearchHit[] = [
      { ...note("a", "Attention residue"), snippet: "…attention…" },
      { ...note("b", "Deep work"), snippet: "…costs of attention…" },
    ];
    const merged = mergeMatches(titleMatches(items, "attention"), hits);
    expect(merged.map((m) => m.path)).toEqual(["/v/a.md", "/v/b.md"]);
    expect(merged[0].snippet).toBeUndefined();
    expect(merged[1].snippet).toBe("…costs of attention…");
  });
});
