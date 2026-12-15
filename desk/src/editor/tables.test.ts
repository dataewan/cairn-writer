import { describe, expect, it } from "vitest";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { EditorState } from "@codemirror/state";
import type { Decoration } from "@codemirror/view";
import { tables } from "./tables";

const doc = "Intro\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nAfter";

function decorations(cursor: number) {
  const state = EditorState.create({ doc, selection: { anchor: cursor }, extensions: [markdown({ base: markdownLanguage }), tables] });
  const found: { from: number; to: number; deco: Decoration }[] = [];
  state.field(tables).between(0, doc.length, (from, to, deco) => {
    found.push({ from, to, deco });
  });
  return found;
}

describe("tables", () => {
  it("shows a formatted table when the cursor is elsewhere", () => {
    const [table] = decorations(0);
    expect(doc.slice(table.from, table.to)).toBe("| a | b |\n| - | - |\n| 1 | 2 |");
    expect(table.deco.spec.block).toBe(true);
  });

  it("shows raw lines while the cursor is in the table", () => {
    const found = decorations(doc.indexOf("| 1"));
    expect(found).toHaveLength(3);
    expect(found.every((d) => d.from === d.to)).toBe(true);
  });
});
