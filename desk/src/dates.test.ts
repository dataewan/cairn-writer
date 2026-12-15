import { describe, expect, it } from "vitest";
import { formatNoteTime, noteTime } from "./dates";

describe("note dates", () => {
  it("reads the timestamp from a note id", () => {
    expect(formatNoteTime(noteTime("202611191623-christmas-talk")!)).toBe("Thu 19 Nov 2026, 16:23");
  });

  it("rejects ids without a real timestamp", () => {
    expect(noteTime("202613451200-bad-date")).toBeNull();
    expect(noteTime("TODO")).toBeNull();
  });
});
