// When notes were made: bars sized to the zoom, for the Landscape's timeline.

export type Unit = "day" | "week" | "month" | "quarter" | "year";
const UNITS: Unit[] = ["day", "week", "month", "quarter", "year"];
const DAY = 24 * 60 * 60 * 1000;
/** Roughly how long each unit is, to choose one. */
const LENGTH: Record<Unit, number> = { day: DAY, week: 7 * DAY, month: 30.4 * DAY, quarter: 91.3 * DAY, year: 365.25 * DAY };

/** A note's creation time ("2021-03-04T09:30"), in local time; null if it has none. */
export function parseCreated(created: string | null): number | null {
  const m = created?.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0)).getTime();
}

/** The smallest unit whose bars would each be at least `minPx` wide. */
export function unitFor(spanMs: number, widthPx: number, minPx = 4): Unit {
  for (const u of UNITS) if ((widthPx * LENGTH[u]) / Math.max(spanMs, 1) >= minPx) return u;
  return "year";
}

/** The start of the bar holding `t`: midnight, Monday, the 1st, the quarter or the year. */
export function floorTo(t: number, unit: Unit): number {
  const d = new Date(t);
  const [y, m, day] = [d.getFullYear(), d.getMonth(), d.getDate()];
  switch (unit) {
    case "day":
      return new Date(y, m, day).getTime();
    case "week":
      return new Date(y, m, day - ((d.getDay() + 6) % 7)).getTime();
    case "month":
      return new Date(y, m, 1).getTime();
    case "quarter":
      return new Date(y, m - (m % 3), 1).getTime();
    case "year":
      return new Date(y, 0, 1).getTime();
  }
}

/** The start of the next bar after the one starting at `t`. */
export function nextBin(t: number, unit: Unit): number {
  const d = new Date(t);
  const [y, m, day] = [d.getFullYear(), d.getMonth(), d.getDate()];
  switch (unit) {
    case "day":
      return new Date(y, m, day + 1).getTime();
    case "week":
      return new Date(y, m, day + 7).getTime();
    case "month":
      return new Date(y, m + 1, 1).getTime();
    case "quarter":
      return new Date(y, m + 3, 1).getTime();
    case "year":
      return new Date(y + 1, 0, 1).getTime();
  }
}

export type Bin = { start: number; end: number; notes: number[] };

/** The bars covering `from`–`to`, each with the notes (indexes into `times`) made in it. */
export function bins(times: (number | null)[], from: number, to: number, unit: Unit): Bin[] {
  const out: Bin[] = [];
  for (let t = floorTo(from, unit); t < to; t = nextBin(t, unit)) out.push({ start: t, end: nextBin(t, unit), notes: [] });
  if (!out.length) return out;
  const first = out[0].start;
  times.forEach((t, i) => {
    if (t === null || t < first || t >= out[out.length - 1].end) return;
    // Binary search for the bar, since bars aren't all the same length.
    let lo = 0;
    let hi = out.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (out[mid].start <= t) lo = mid;
      else hi = mid - 1;
    }
    out[lo].notes.push(i);
  });
  return out;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** How a bar is named in its tooltip. */
export function binName(start: number, unit: Unit): string {
  const d = new Date(start);
  const [y, m, day] = [d.getFullYear(), d.getMonth(), d.getDate()];
  switch (unit) {
    case "day":
      return `${day} ${MONTHS[m]} ${y}`;
    case "week":
      return `Week of ${day} ${MONTHS[m]} ${y}`;
    case "month":
      return `${MONTHS[m]} ${y}`;
    case "quarter":
      return `Q${m / 3 + 1} ${y}`;
    case "year":
      return `${y}`;
  }
}

/** A short date, for the filter's range. */
export function shortDate(t: number): string {
  const d = new Date(t);
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
}


/** The months or years overlapping `from`–`to`, each cut to fit, with its whole range to filter to. */
export function periods(from: number, to: number, unit: "month" | "year"): { start: number; end: number; shownFrom: number; shownTo: number; label: string; short: string }[] {
  const out = [];
  for (let t = floorTo(from, unit); t < to; t = nextBin(t, unit)) {
    const d = new Date(t);
    const end = nextBin(t, unit);
    out.push({ start: t, end, shownFrom: Math.max(t, from), shownTo: Math.min(end, to), label: unit === "year" ? `${d.getFullYear()}` : `${MONTHS[d.getMonth()]} ${d.getFullYear()}`, short: unit === "year" ? `${d.getFullYear()}` : MONTHS[d.getMonth()] });
  }
  return out;
}
