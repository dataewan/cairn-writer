import { describe, expect, it } from "vitest";
import { splitSelection } from "./NewNote";

describe("new note from the text", () => {
  it("uses a short selection as the title", () => {
    expect(splitSelection("  attention residue ")).toEqual({ title: "attention residue" });
    expect(splitSelection("")).toEqual({ title: "" });
  });

  it("moves a longer selection into the body", () => {
    const long = "Switching tasks leaves part of your attention on the previous one, which costs more than it seems.";
    expect(splitSelection(long)).toEqual({ title: "", body: long });
    expect(splitSelection("line one\nline two")).toEqual({ title: "", body: "line one\nline two" });
  });
});
