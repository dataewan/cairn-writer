// Geometry for the link arcs drawn in the desk's right margin.

export type Point = { y1: number; y2: number };

/** Horizontal reach of an arc: longer links bulge further out, up to `max`. */
export function arcWidth(y1: number, y2: number, max: number): number {
  const span = Math.abs(y2 - y1);
  return Math.min(max, 12 + span * 0.18);
}

/** An SVG path from (x, y1) to (x, y2) bulging right. */
export function arcPath(x: number, y1: number, y2: number, max: number): string {
  const w = arcWidth(y1, y2, max);
  return `M ${x} ${y1} C ${x + w} ${y1}, ${x + w} ${y2}, ${x} ${y2}`;
}
