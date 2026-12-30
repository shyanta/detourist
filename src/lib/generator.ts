import { bearing, destination, distance, resample } from './geo.ts';
import type { Pt, Route, RouteFn } from './types.ts';

export interface Option {
  route: Route;
  repeated: number;
  withinTolerance: boolean;
  /** Only for routes in a shape or text. */
  shape?: { label: string; text: boolean; likeness: number };
}
export type Result =
  | { kind: 'ok'; options: Option[]; next: number }
  | { kind: 'too_short'; shortest: Route }
  | { kind: 'none'; next: number };

export interface Request {
  start: Pt;
  /** Leave out for a loop. */
  finish?: Pt;
  target: number;
  /** Where to continue, from the `next` of an earlier result. Leave out for a new search. */
  from?: number;
  /** Routes the user already has. Look-alikes of these are left out. */
  known?: Route[];
  onProgress?: (found: number) => void;
}

/** 5%, or 300 m when that is more. */
export const tolerance = (target: number) => Math.max(target * 0.05, 300);

const MAX_CALLS = 30;
const MAX_TRIES = 5;
const CELL = 20;

/**
 * Stops between start and finish for a trip of about `length` metres in straight lines.
 * Loop: three points on a circle through the start.
 * Different finish: two points on an ellipse with start and finish as its foci,
 * because every point on it gives the same start-to-point-to-finish distance.
 */
export function placeStops(start: Pt, finish: Pt | undefined, length: number, variant: number): Pt[] {
  if (!finish) {
    const heading = (variant * 137.5) % 360;
    const radius = length / (2 * Math.PI);
    const centre = destination(start, heading, radius);
    return [90, 180, 270].map((turn) => destination(centre, heading + 180 + turn, radius));
  }
  const gap = distance(start, finish);
  const axis = bearing(start, finish);
  const centre = destination(start, axis, gap / 2);
  const a = Math.max(length, gap * 1.02) / 2;
  const b = Math.sqrt(a * a - (gap / 2) ** 2);
  const side = variant % 2 ? 1 : -1;
  const skew = [0, -25, 25, -45, 45][Math.floor(variant / 2) % 5];
  // Every ten variants the shape changes too, so a longer search keeps finding new roads.
  const shape = [[120, 60], [90], [150, 80], [100, 30], [135, 90, 45]][Math.floor(variant / 10) % 5];
  return shape.map((angle) => {
    const t = ((angle + skew) * Math.PI) / 180;
    const along = a * Math.cos(t);
    const across = side * b * Math.sin(t);
    return destination(centre, axis + (Math.atan2(across, along) * 180) / Math.PI, Math.hypot(along, across));
  });
}

type Cell = [number, number];

function cells(route: Route): Cell[] {
  const kx = 111320 * Math.cos((route.coords[0][1] * Math.PI) / 180);
  return resample(route.coords, CELL).map(([x, y]) => [Math.round((x * kx) / CELL), Math.round((y * 110574) / CELL)]);
}

/** The cell and its neighbours, because the same road rarely falls on the same grid points twice. */
function around([x, y]: Cell): string[] {
  const out: string[] = [];
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) out.push(`${x + dx},${y + dy}`);
  return out;
}

/** Share of the route (0-1) spent on ground it covers twice, counted on the second pass. */
export function repeatedShare(route: Route): number {
  const seen = new Map<string, number>();
  const list = cells(route);
  let again = 0;
  list.forEach((cell, i) => {
    if (around(cell).some((key) => i - (seen.get(key) ?? Infinity) > 10)) again++;
    if (!seen.has(`${cell}`)) seen.set(`${cell}`, i);
  });
  return again / list.length;
}

export function sharedShare(a: Route, b: Route): number {
  const other = new Set(cells(b).map(String));
  const list = cells(a);
  return list.filter((cell) => around(cell).some((key) => other.has(key))).length / list.length;
}

export async function generate(req: Request, route: RouteFn): Promise<Result> {
  const { start, finish, target, from = 0, known = [] } = req;
  const slack = tolerance(target);
  const found: Option[] = [];
  let calls = 0;
  let variant = from;

  const consider = (r: Route) => {
    const option = { route: r, repeated: repeatedShare(r), withinTolerance: Math.abs(r.distance - target) <= slack };
    found.push(option);
    return option;
  };

  if (finish && from === 0) {
    const direct = await route([start, finish]);
    calls++;
    if (direct.distance > target + slack) return { kind: 'too_short', shortest: direct };
    if (direct.distance >= target - slack) consider(direct);
  }

  for (; variant < from + 10 && calls < MAX_CALLS; variant++) {
    let length = target / 1.3;
    let low: [number, number] | undefined;
    let high: [number, number] | undefined;
    let best: Route | undefined;
    for (let attempt = 0; attempt < MAX_TRIES && calls < MAX_CALLS; attempt++) {
      calls++;
      let r: Route;
      try {
        r = await route([start, ...placeStops(start, finish, length, variant), finish ?? start], { noUTurns: true });
      } catch (error) {
        const code = (error as { code?: string }).code;
        // A busy server ends the search, but what was found so far still counts.
        if (code === 'busy' && found.length) { calls = MAX_CALLS; break; }
        if (code !== 'no_route') throw error;
        length *= 0.85;
        continue;
      }
      if (!best || Math.abs(r.distance - target) < Math.abs(best.distance - target)) best = r;
      if (Math.abs(r.distance - target) <= slack / 2) break;
      if (r.distance < target) low = [length, r.distance]; else high = [length, r.distance];
      length = low && high && high[1] !== low[1]
        ? low[0] + ((high[0] - low[0]) * (target - low[1])) / (high[1] - low[1])
        : length * (target / r.distance);
    }
    if (best) consider(best);
    const chosen = pick(found, known);
    req.onProgress?.(chosen.length);
    if (chosen.length === 3 && chosen.every((o) => o.withinTolerance && o.repeated < 0.15)) { variant++; break; }
  }

  const options = pick(found, known);
  if (!options.length) return { kind: 'none', next: variant };
  // Only offer a miss when nothing hits the distance.
  const hits = options.filter((o) => o.withinTolerance);
  if (!hits.length && known.length) return { kind: 'none', next: variant };
  return { kind: 'ok', options: hits.length ? hits : options.slice(0, 1), next: variant };
}

/** Best three that are clearly different from each other and from what the user already has. */
function pick(found: Option[], known: Route[]): Option[] {
  const penalty = (o: Option) => (o.withinTolerance ? 0 : 1) + o.repeated;
  const chosen: Option[] = [];
  for (const option of [...found].sort((a, b) => penalty(a) - penalty(b))) {
    if (chosen.length < 3 && [...known, ...chosen.map((c) => c.route)].every((r) => sharedShare(option.route, r) < 0.6)) chosen.push(option);
  }
  return chosen;
}
