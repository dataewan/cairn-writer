import { describe, expect, it } from "vitest";
import { linkedIds } from "./Suggestions";
import { noteIdFromUrl } from "./editor/livePreview";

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
});
