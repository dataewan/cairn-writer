import { describe, expect, it } from "vitest";
import { binName, bins, floorTo, nextBin, parseCreated, periods, unitFor } from "./dates";

const at = (y: number, m: number, d: number, h = 0) => new Date(y, m - 1, d, h).getTime();

describe("the timeline", () => {
  it("reads a note's creation time", () => {
    expect(parseCreated("2021-03-04T09:30")).toBe(new Date(2021, 2, 4, 9, 30).getTime());
    expect(parseCreated(null)).toBeNull();
  });

  it("sizes bars to the zoom: days when there's room, years when there isn't", () => {
    expect(unitFor(30 * 86400000, 800)).toBe("day");
    expect(unitFor(6 * 365 * 86400000, 800)).toBe("month");
    expect(unitFor(60 * 365 * 86400000, 800)).toBe("year");
  });

  it("finds the start of a bar, and the next one", () => {
    // 4 March 2021 was a Thursday; its week starts on Monday the 1st.
    expect(floorTo(at(2021, 3, 4, 9), "week")).toBe(at(2021, 3, 1));
    expect(floorTo(at(2021, 8, 20), "quarter")).toBe(at(2021, 7, 1));
    expect(nextBin(at(2021, 12, 1), "month")).toBe(at(2022, 1, 1));
  });

  it("counts notes into bars", () => {
    const times = [at(2021, 1, 5), at(2021, 1, 20), at(2021, 3, 2), null, at(2019, 1, 1)];
    const b = bins(times, at(2021, 1, 1), at(2021, 4, 1), "month");
    expect(b.map((x) => x.notes)).toEqual([[0, 1], [], [2]]);
    expect(binName(b[2].start, "month")).toBe("Mar 2021");
  });


  it("lists the months and years in view, cut to fit, each with its whole range", () => {
    const m = periods(at(2021, 11, 15), at(2022, 1, 10), "month");
    expect(m.map((p) => p.label)).toEqual(["Nov 2021", "Dec 2021", "Jan 2022"]);
    expect(m[0]).toMatchObject({ start: at(2021, 11, 1), end: at(2021, 12, 1), shownFrom: at(2021, 11, 15), short: "Nov" });
    expect(m[2].shownTo).toBe(at(2022, 1, 10));
    expect(periods(at(2021, 11, 15), at(2022, 1, 10), "year").map((p) => p.label)).toEqual(["2021", "2022"]);
  });
});
