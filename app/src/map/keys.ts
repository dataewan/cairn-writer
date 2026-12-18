// Moving the Map's selection with the arrow keys: round a ring, or out and in between rings.

import { norm, type Place } from "./layout";

export type Move = "clockwise" | "anticlockwise" | "out" | "in";

export type Rings = {
  /** The centre's note id, or null when the centre is a draft. */
  centre: string | null;
  inner: string[];
  /** Similar notes, with the linked note each is most like. */
  outer: { id: string; nearest: string | null }[];
  places: Map<string, Place>;
};

/** Angle measured clockwise from the top, so sorting goes round like a clock. */
const fromTop = (p: Place) => norm(p.angle + Math.PI / 2);

/** The ids in `ids` ordered clockwise from the top. */
function clockwise(ids: string[], places: Map<string, Place>): string[] {
  return ids.filter((id) => places.has(id)).sort((a, b) => fromTop(places.get(a)!) - fromTop(places.get(b)!));
}

/** The id in `ids` whose direction is closest to `place`'s. */
function closest(ids: string[], place: Place, places: Map<string, Place>): string | undefined {
  const gap = (id: string) => {
    const d = norm(places.get(id)!.angle - place.angle);
    return Math.min(d, 2 * Math.PI - d);
  };
  return ids.filter((id) => places.has(id)).sort((a, b) => gap(a) - gap(b))[0];
}

/** Where the selection goes from `selected` (null or the centre's id means the centre). */
export function moveSelection(rings: Rings, selected: string | null, move: Move): string | null {
  const { centre, places } = rings;
  const inner = clockwise(rings.inner, places);
  const outer = clockwise(
    rings.outer.map((o) => o.id),
    places,
  );
  const ring = selected && inner.includes(selected) ? inner : selected && outer.includes(selected) ? outer : null;
  const here = selected ? places.get(selected) : undefined;

  if (move === "clockwise" || move === "anticlockwise") {
    if (!ring || !selected) return selected ?? centre;
    const i = ring.indexOf(selected);
    return ring[(i + (move === "clockwise" ? 1 : -1) + ring.length) % ring.length];
  }

  if (move === "out") {
    if (!ring) return inner[0] ?? outer[0] ?? centre;
    if (ring === inner && here) return closest(outer, here, places) ?? selected;
    return selected;
  }

  // In.
  if (ring === outer && here) {
    const nearest = rings.outer.find((o) => o.id === selected)?.nearest;
    if (nearest && inner.includes(nearest)) return nearest;
    return closest(inner, here, places) ?? centre;
  }
  return centre;
}
