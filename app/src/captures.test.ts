import { describe, expect, it } from "vitest";
import { restore, siteName, sourceName } from "./captures";

describe("captures", () => {
  it("names sources briefly", () => {
    expect(sourceName("https://www.example.com/2025/07/post.html")).toBe("example.com/2025/07/post.html");
    expect(sourceName("/Users/me/Downloads/Paper Final.pdf")).toBe("Paper Final.pdf");
  });

  it("names a web source by its site alone", () => {
    expect(siteName("https://www.example.com/2025/07/post.html")).toBe("example.com");
    expect(siteName("http://bits.logic.inc/p/a-post?x=1")).toBe("bits.logic.inc");
    expect(siteName("/Users/me/Downloads/Paper Final.pdf")).toBe("Paper Final.pdf");
  });

  it("marks captures that were running when the app closed as interrupted", () => {
    const out = restore(JSON.stringify([{ id: "a", status: "running" }, { id: "b", status: "ready" }]));
    expect(out.map((c) => c.status)).toEqual(["error", "ready"]);
    expect(restore("nope")).toEqual([]);
  });
});
