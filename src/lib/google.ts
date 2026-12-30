import { cumulative, distance, nearestOnLine, resample } from './geo.ts';
import type { Pt, Route, RouteFn, Sport } from './types.ts';

export interface Leg { url: string; stops: Pt[] }
export interface GoogleExport { legs: Leg[]; /** 0-1. Measured with our own router, so it is a best case: Google knows other roads. */ match: number }

const fmt = ([lon, lat]: Pt) => `${lat.toFixed(5)},${lon.toFixed(5)}`;

export function directionsUrl(stops: Pt[], sport: Sport): string {
  const q = new URLSearchParams({
    api: '1', origin: fmt(stops[0]), destination: fmt(stops[stops.length - 1]),
    travelmode: sport === 'bike' ? 'bicycling' : 'walking',
  });
  if (stops.length > 2) q.set('waypoints', stops.slice(1, -1).map(fmt).join('|'));
  return `https://www.google.com/maps/dir/?${q}`;
}

/** Share of `line` that lies within 30 m of `other`. */
export function matchShare(line: Pt[], other: Pt[]): number {
  const cum = cumulative(other);
  const points = resample(line, 50);
  return points.filter((p) => nearestOnLine(p, other, cum).off <= 30).length / points.length;
}

/** Adds stops where a router that only knows the stops strays furthest from the real route. */
async function fitLeg(line: Pt[], maxStops: number, route: RouteFn): Promise<{ stops: Pt[]; match: number }> {
  const points = resample(line, 50);
  const picked = new Set<number>();
  // A loop has the same start and finish, so it needs a point halfway to have any shape.
  if (distance(points[0], points[points.length - 1]) < 100) picked.add(Math.floor(points.length / 2));
  let best = { stops: [] as Pt[], match: -1 };
  for (;;) {
    const stops = [0, ...[...picked].sort((a, b) => a - b), points.length - 1].map((i) => points[i]);
    const guess = (await route(stops)).coords;
    const match = matchShare(line, guess);
    if (match > best.match) best = { stops, match };
    if (match > 0.97 || picked.size >= maxStops) return best;
    const cum = cumulative(guess);
    let worst = -1, worstOff = 30;
    points.forEach((p, i) => {
      const { off } = nearestOnLine(p, guess, cum);
      if (off > worstOff && !picked.has(i)) { worst = i; worstOff = off; }
    });
    if (worst < 0) return best;
    picked.add(worst);
  }
}

/** Uses up the remaining stops in the longest gaps, since every stop leaves Google less to decide. */
export function fillStops(line: Pt[], stops: Pt[], maxStops: number): Pt[] {
  const points = resample(line, 50);
  const at: number[] = [];
  let from = 0;
  for (const stop of stops) {
    let i = from;
    while (i < points.length - 1 && points[i] !== stop && distance(points[i], stop) > 1) i++;
    at.push(i);
    from = i;
  }
  at[at.length - 1] = points.length - 1;
  while (at.length - 2 < maxStops) {
    let gap = 1;
    for (let i = 1; i < at.length; i++) if (at[i] - at[i - 1] > at[gap] - at[gap - 1]) gap = i;
    if (at[gap] - at[gap - 1] < 10) break;
    at.splice(gap, 0, Math.round((at[gap] + at[gap - 1]) / 2));
  }
  return at.map((i) => points[i]);
}

function split(line: Pt[], parts: number): Pt[][] {
  const points = resample(line, 25);
  const size = (points.length - 1) / parts;
  return Array.from({ length: parts }, (_, i) => points.slice(Math.round(i * size), Math.round((i + 1) * size) + 1));
}

export async function toGoogle(r: Pick<Route, 'coords'>, sport: Sport, maxStops: number, route: RouteFn): Promise<GoogleExport> {
  let best: GoogleExport | undefined;
  for (const parts of [1, 2]) {
    const fits = [];
    for (const piece of split(r.coords, parts)) {
      const { stops, match } = await fitLeg(piece, maxStops, route);
      fits.push({ match, stops: fillStops(piece, stops, maxStops) });
    }
    const match = fits.reduce((sum, f) => sum + f.match, 0) / parts;
    // An extra leg is a hassle on the road, so it has to earn its place.
    if (!best || match > best.match + 0.05) best = { match, legs: fits.map((f) => ({ stops: f.stops, url: directionsUrl(f.stops, sport) })) };
    if (best.match >= 0.9) break;
  }
  return best!;
}
