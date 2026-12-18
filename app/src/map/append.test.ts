import { describe, expect, it } from "vitest";
import { appendLink } from "./append";

describe("appending a link to a note", () => {
  it("adds a list item after a blank line", () => {
    expect(appendLink("Some thoughts.\n", "202001010900-a", "A")).toBe("Some thoughts.\n\n- [A](./202001010900-a.md)\n");
  });

  it("continues a list at the end of the note", () => {
    expect(appendLink("Text.\n\n- [A](./a.md)\n\n", "b", "B")).toBe("Text.\n\n- [A](./a.md)\n- [B](./b.md)\n");
  });

  it("starts an empty note with the link", () => {
    expect(appendLink("", "a", "A")).toBe("- [A](./a.md)\n");
  });
});
