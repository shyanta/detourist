import { cumulative, decodePolyline } from './geo.ts';
import type { Preferences, Pt, Route, Sport } from './types.ts';

/** Public, worldwide demo server run by FOSSGIS. Fair use: one request at a time. */
const ENDPOINT = 'https://valhalla1.openstreetmap.de/route';

export class RoutingError extends Error {
  code: 'no_route' | 'too_far' | 'busy' | 'offline';
  constructor(code: RoutingError['code'], message: string) { super(message); this.code = code; }
}

let queue: Promise<unknown> = Promise.resolve();

/** Runs requests one after another, so the shared server never gets a burst from us. */
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.catch(() => {});
  return run;
}

export function requestBody(stops: Pt[], sport: Sport, prefs: Preferences, noUTurns = false) {
  const hills = prefs.avoidHills ? 0 : 0.5;
  return {
    locations: stops.map(([lon, lat], i) => ({
      lon, lat,
      type: i === 0 || i === stops.length - 1 ? 'break' : noUTurns ? 'through' : 'via',
    })),
    costing: sport === 'bike' ? 'bicycle' : 'pedestrian',
    costing_options: sport === 'bike'
      ? { bicycle: { bicycle_type: 'Hybrid', use_roads: 0.2, use_hills: hills, avoid_bad_surfaces: prefs.avoidUnpaved ? 0.9 : 0.25 } }
      : { pedestrian: { use_hills: hills, walkway_factor: 0.8 } },
    elevation_interval: 30,
    units: 'kilometers',
  };
}

/** The public server accepts at most this many points per request. */
const MAX_LOCATIONS = 10;

/** Splits stops into overlapping groups: the last stop of one group starts the next. */
export function chunk(stops: Pt[], size = MAX_LOCATIONS): Pt[][] {
  const out: Pt[][] = [];
  for (let i = 0; i < stops.length - 1; i += size - 1) out.push(stops.slice(i, i + size));
  return out;
}

export function join(parts: Route[], stops: Pt[]): Route {
  const all: Route = { coords: [], stops, distance: 0, elevation: [], maneuvers: [] };
  parts.forEach((part, i) => {
    // The last instruction of a part is "you have arrived", which is only true for the final part.
    const maneuvers = i < parts.length - 1 ? part.maneuvers.slice(0, -1) : part.maneuvers;
    for (const m of maneuvers) all.maneuvers.push({ ...m, at: m.at + all.distance });
    for (const c of part.coords) all.coords.push(c);
    all.elevation.push(...part.elevation);
    all.distance += part.distance;
  });
  return all;
}

export async function fetchRoute(stops: Pt[], sport: Sport, prefs: Preferences, noUTurns = false): Promise<Route> {
  const parts: Route[] = [];
  for (const group of chunk(stops)) parts.push(await fetchPart(group, sport, prefs, noUTurns));
  return parts.length === 1 ? parts[0] : join(parts, stops);
}

function fetchPart(stops: Pt[], sport: Sport, prefs: Preferences, noUTurns: boolean): Promise<Route> {
  return enqueue(async () => {
    let res: Response;
    try {
      res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Client-Id': 'detourist-poc' },
        body: JSON.stringify(requestBody(stops, sport, prefs, noUTurns)),
        signal: AbortSignal.timeout(20000),
      });
    } catch {
      throw new RoutingError('offline', 'The routing service did not answer. Check your connection and try again.');
    }
    if (res.status === 429 || res.status >= 500) throw new RoutingError('busy', 'The routing service is busy. Wait a moment and try again.');
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.trip) {
      if (data?.error_code === 154) throw new RoutingError('too_far', 'These points are too far apart to route.');
      throw new RoutingError('no_route', 'No route found between these points. Try moving one closer to a road or path.');
    }
    return parseTrip(data.trip, stops);
  });
}

export function parseTrip(trip: any, stops: Pt[]): Route {
  const route: Route = { coords: [], stops, distance: 0, elevation: [], maneuvers: [] };
  for (const leg of trip.legs) {
    const coords = decodePolyline(leg.shape);
    const cum = cumulative(coords);
    for (const m of leg.maneuvers) route.maneuvers.push({ text: m.instruction, at: route.distance + cum[m.begin_shape_index] });
    route.coords.push(...(route.coords.length ? coords.slice(1) : coords));
    route.elevation.push(...(leg.elevation ?? []));
    route.distance += cum[cum.length - 1];
  }
  return route;
}
