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

describe("new note filenames", () => {
  it("strip characters and join words with -, like cairn new", async () => {
    const { slugify } = await import("./NewNote");
    expect(slugify("Boehm's Curve: revisited!")).toBe("boehms-curve-revisited");
    expect(slugify("  AI maturity — in the SDLC  ")).toBe("ai-maturity-in-the-sdlc");
    expect(slugify("brainstorming doesn’t work")).toBe("brainstorming-doesnt-work");
    expect(slugify("1001 albums")).toBe("1001-albums");
    expect(slugify("—")).toBe("");
  });

  it("put the date and time in front and .md after", async () => {
    const { noteFilename } = await import("./NewNote");
    expect(noteFilename("Boehm's curve", new Date(2026, 11, 17, 9, 5))).toBe("202612170905-boehms-curve.md");
  });
});
