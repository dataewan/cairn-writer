// The Landscape's timeline: how many notes were made when, with a range to filter the landscape.
import { useEffect, useMemo, useRef, useState } from "react";
import { binName, bins, floorTo, nextBin, periods, shortDate, unitFor, type Bin } from "./dates";

const DAY = 24 * 60 * 60 * 1000;
/** The bars' height. */
const BARS = 44;
/** Zoomed in no further than this many days. */
const MIN_SPAN = 14 * DAY;

type Props = {
  /** Each note's creation time, or null. */
  times: (number | null)[];
  /** The range the landscape is filtered to, [from, to), or null for every date. */
  filter: [number, number] | null;
  onFilter: (range: [number, number] | null) => void;
  /** The notes of the bar under the pointer, to light up on the landscape. */
  onHover: (notes: number[] | null) => void;
};

export default function Timeline({ times, filter, onFilter, onHover }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const observer = new ResizeObserver(() => el.clientWidth > 0 && setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Every date there is, from the first note's day to the day after the last.
  const extent = useMemo((): [number, number] => {
    const known = times.filter((t): t is number => t !== null);
    if (!known.length) return [0, DAY];
    return [floorTo(Math.min(...known), "day"), nextBin(floorTo(Math.max(...known), "day"), "day")];
  }, [times]);
  const [span, setSpan] = useState<[number, number] | null>(null);
  const [w0, w1] = span ?? extent;

  const unit = unitFor(w1 - w0, width);
  const bars = useMemo(() => bins(times, w0, w1, unit), [times, w0, w1, unit]);
  const most = Math.max(1, ...bars.map((b) => b.notes.length));
  const x = (t: number) => ((t - w0) / (w1 - w0)) * width;
  const timeAt = (px: number) => w0 + (px / width) * (w1 - w0);

  const [hovered, setHovered] = useState<Bin | null>(null);
  const [brush, setBrush] = useState<{ from: number; to: number; moved: boolean } | null>(null);

  const local = (e: React.MouseEvent) => e.clientX - box.current!.getBoundingClientRect().left;
  const binAt = (px: number) => {
    const t = timeAt(px);
    return bars.find((b) => b.start <= t && t < b.end) ?? null;
  };

  const onMouseMove = (e: React.MouseEvent) => {
    const px = local(e);
    if (brush) {
      setBrush({ ...brush, to: timeAt(px), moved: brush.moved || Math.abs(x(brush.from) - px) > 3 });
      return;
    }
    const b = binAt(px);
    setHovered(b);
    onHover(b && b.notes.length ? b.notes : null);
  };
  const onMouseLeave = () => {
    setHovered(null);
    onHover(null);
    setBrush(null);
  };
  const onMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    const t = timeAt(local(e));
    setBrush({ from: t, to: t, moved: false });
  };
  const onMouseUp = () => {
    if (!brush) return;
    setBrush(null);
    // A click without dragging clears the filter; a drag sets it, to whole bars.
    if (!brush.moved) return onFilter(null);
    const a = Math.min(brush.from, brush.to);
    const b = Math.max(brush.from, brush.to);
    onFilter([floorTo(a, unit), nextBin(floorTo(b, unit), unit)]);
  };
  const onWheel = (e: React.WheelEvent) => {
    const [e0, e1] = extent;
    const full = e1 - e0;
    const width0 = w1 - w0;
    // Sideways scrolling moves along; up and down zoom around the pointer.
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
      const shift = Math.max(e0 - w0, Math.min(e1 - w1, (e.deltaX / width) * width0));
      return setSpan([w0 + shift, w1 + shift]);
    }
    const next = Math.min(full, Math.max(MIN_SPAN, width0 * Math.exp(e.deltaY * 0.002)));
    if (next >= full) return setSpan(null);
    const t = timeAt(local(e));
    let a = t - ((t - w0) / width0) * next;
    a = Math.max(e0, Math.min(e1 - next, a));
    setSpan([a, a + next]);
  };

  const showing = brush?.moved ? [Math.min(brush.from, brush.to), Math.max(brush.from, brush.to)] : filter;
  const inRange = (b: Bin) => !filter || (b.start >= filter[0] && b.end <= filter[1]);
  const filtered = filter ? times.filter((t) => t !== null && t >= filter[0] && t < filter[1]).length : 0;
  const unitName = { day: "day", week: "week", month: "month", quarter: "quarter", year: "year" }[unit];

  return (
    <div className="timeline">
      <div className="timeline-head small">
        {filter ? (
          <>
            <span>
              {shortDate(filter[0])} – {shortDate(filter[1] - 1)} · {filtered} note{filtered === 1 ? "" : "s"}
            </span>
            <button className="toggle" title="Show notes from every date (or click the bars)" onClick={() => onFilter(null)}>
              All dates
            </button>
          </>
        ) : (
          <span className="muted" title="Drag across the bars to show only the notes from then; scroll to zoom in time">
            Notes made
          </span>
        )}
        <span className="muted spacer" title="Scroll on the bars to zoom in time">
          by {unitName}
        </span>
        {span && (
          <button className="toggle" title="See every date" onClick={() => setSpan(null)}>
            Fit
          </button>
        )}
      </div>
      <div className="timeline-plot" ref={box} onMouseMove={onMouseMove} onMouseLeave={onMouseLeave} onMouseDown={onMouseDown} onMouseUp={onMouseUp} onWheel={onWheel}>
        <svg width={width} height={BARS + 1}>
          {showing && <rect className="timeline-range" x={x(showing[0])} y={0} width={Math.max(1, x(showing[1]) - x(showing[0]))} height={BARS} />}
          {bars.map((b) => {
            if (!b.notes.length) return null;
            const left = x(b.start);
            const full = x(b.end) - left;
            const gap = full > 4 ? 1 : 0;
            const w = Math.max(1, full - gap * 2);
            const h = Math.max(2, (b.notes.length / most) * (BARS - 4));
            // A rounded top, square at the baseline.
            const r = Math.min(2, w / 2, h);
            const [l, t, bottom] = [left + gap, BARS - h, BARS];
            const d = `M${l},${bottom}V${t + r}Q${l},${t} ${l + r},${t}H${l + w - r}Q${l + w},${t} ${l + w},${t + r}V${bottom}Z`;
            return <path key={b.start} className={["bar", inRange(b) ? "" : "out", hovered === b ? "hovered" : ""].join(" ")} d={d} />;
          })}
          <line className="timeline-base" x1={0} x2={width} y1={BARS + 0.5} y2={BARS + 0.5} />
        </svg>
        {hovered && !brush?.moved && (
          <div className="timeline-tip small" style={{ left: Math.min(width - 160, Math.max(0, x(hovered.start))) }}>
            <strong>{hovered.notes.length}</strong> note{hovered.notes.length === 1 ? "" : "s"} · {binName(hovered.start, unit)}
          </div>
        )}
      </div>
      {/* The months, then the years, in view: click one to show only its notes, again to show all. */}
      {(["month", "year"] as const).map((u) => (
        <div key={u} className={`timeline-periods ${u}s`} onWheel={onWheel}>
          {periods(w0, w1, u).map((p) => {
            const left = x(p.shownFrom);
            const w = x(p.shownTo) - left;
            const on = !!filter && filter[0] === p.start && filter[1] === p.end;
            const count = times.filter((t) => t !== null && t >= p.start && t < p.end).length;
            // As much of the name as fits: "Mar", then "M", then nothing (it's still clickable).
            const text = w >= p.short.length * 7 + 6 ? p.short : u === "month" && w >= 12 ? p.short[0] : "";
            return (
              <button
                key={p.start}
                className={on ? "period on" : count ? "period" : "period empty"}
                style={{ left, width: Math.max(1, w) }}
                title={`${p.label}: ${count} note${count === 1 ? "" : "s"}${on ? ". Click to show every date" : ". Click to show only these"}`}
                onClick={() => onFilter(on ? null : [p.start, p.end])}
              >
                {text}
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
