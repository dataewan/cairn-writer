import { describe, expect, it } from "vitest";
import { linkedIds } from "./related";
import { classify, noteIdFromUrl } from "./links";

describe("linked notes", () => {
  it("finds links in a document", () => {
    const doc = "See [a](./202001010900-a.md) and [b](202001021000-b.md#x).\n[web](https://x.com/y.md)";
    expect(linkedIds(doc).sort()).toEqual(["202001010900-a", "202001021000-b"]);
  });

  it("reads note ids from link targets", () => {
    expect(noteIdFromUrl("./202001010900-systems-thinking.md")).toBe("202001010900-systems-thinking");
    expect(noteIdFromUrl("202001010900-systems-thinking.md")).toBe("202001010900-systems-thinking");
    expect(noteIdFromUrl("https://example.com/a.md")).toBeNull();
  });

  it("sends notes to the editor and web links to the browser", () => {
    expect(classify("./202001010900-a.md#part")).toEqual({ kind: "note", id: "202001010900-a" });
    expect(classify("https://example.com")).toEqual({ kind: "external", url: "https://example.com" });
    expect(classify("mailto:a@b.c")).toEqual({ kind: "external", url: "mailto:a@b.c" });
    expect(classify("javascript:alert(1)")).toBeNull();
    expect(classify("notes/other.txt")).toBeNull();
    expect(classify("./202612151420-paper.pdf")).toEqual({ kind: "file", name: "202612151420-paper.pdf" });
    expect(classify("../elsewhere/x.pdf")).toBeNull();
  });
});
