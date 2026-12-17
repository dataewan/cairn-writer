import { describe, expect, it } from "vitest";
import { charToUtf16 } from "./grammar";

describe("grammar positions", () => {
  it("are unchanged for ordinary text", () => {
    expect(charToUtf16("plain text")(5)).toBe(5);
  });

  it("account for emoji, which take two UTF-16 units", () => {
    const to = charToUtf16("a😀b c");
    expect(to(1)).toBe(1); // 😀 starts at 1
    expect(to(2)).toBe(3); // b is char 2, unit 3
    expect(to(5)).toBe(6); // end
  });
});
