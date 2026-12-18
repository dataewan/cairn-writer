// The centres visited on the Map, to go back and forward through.

export type Centre = { kind: "note"; id: string } | { kind: "draft"; title: string; text: string; links: string[] };

export type Trail = { centres: Centre[]; index: number };

export const startTrail = (centre: Centre): Trail => ({ centres: [centre], index: 0 });

export const same = (a: Centre, b: Centre) => (a.kind === "note" && b.kind === "note" ? a.id === b.id : a.kind === b.kind && a.kind === "draft");

/** Moves to `centre`, dropping anything ahead (as a browser does). Staying put changes nothing. */
export function centreOn(trail: Trail, centre: Centre): Trail {
  if (same(trail.centres[trail.index], centre)) return trail;
  return { centres: [...trail.centres.slice(0, trail.index + 1), centre], index: trail.index + 1 };
}

/** Moves back (-1) or forward (1), or to a given position, staying within the trail. */
export function moveTo(trail: Trail, index: number): Trail {
  return { ...trail, index: Math.max(0, Math.min(trail.centres.length - 1, index)) };
}

export const current = (trail: Trail) => trail.centres[trail.index];
