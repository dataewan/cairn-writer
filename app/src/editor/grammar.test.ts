import { describe, expect, it } from "vitest";
import { charToUtf16, onHeading } from "./grammar";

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

describe("heading lines", () => {
  const text = "# a title\n\nsome text\n## another one\n#not a heading";
  it("knows a position on a heading", () => {
    expect(onHeading(text, 2)).toBe(true);
    expect(onHeading(text, text.indexOf("another"))).toBe(true);
  });
  it("knows a position elsewhere", () => {
    expect(onHeading(text, text.indexOf("some"))).toBe(false);
    expect(onHeading(text, text.indexOf("#not") + 1)).toBe(false);
  });
});
