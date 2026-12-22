import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { findParts, highlights, quotes, setParts, togglePart } from "./highlights";

describe("parts marked interesting", () => {
  const text = "# Title\n\nFirst para.\n\n## Part\n\nSecond para.";

  it("finds each part where it is now, leaving out any that have gone", () => {
    expect(findParts(text, ["Second para.", "Gone.", " First para. "])).toEqual([
      { from: 9, to: 20 },
      { from: 31, to: 43 },
    ]);
  });

  it("quotes the highlights in the article's order", () => {
    expect(quotes(text, ["Second para.", "Gone.", "## Part\n\nSecond para.", "First para."])).toBe(
      ["> First para.", "> ## Part\n>\n> Second para.", "> Second para.", "> Gone."].join("\n\n"),
    );
    expect(quotes(text, [])).toBe("");
  });

  it("toggles a part on and off", () => {
    expect(togglePart([], "A.")).toEqual(["A."]);
    expect(togglePart(["A.", "B."], " A. ")).toEqual(["B."]);
  });

  it("marks the parts in the text, overlapping ones included", () => {
    const state = EditorState.create({ doc: text, extensions: [highlights] });
    const next = state.update({ effects: setParts.of(["## Part\n\nSecond para.", "Second para."]) }).state;
    const marks: string[] = [];
    next.field(highlights).between(0, text.length, (from, to) => void marks.push(`${from}-${to}`));
    expect(marks).toContain("22-43");
    expect(marks).toContain("31-43");
  });
});
