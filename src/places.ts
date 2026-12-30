import { fullAddress, shortAddress } from './lib/names.ts';
import type { Pt } from './lib/types.ts';

export interface Place { name: string; short: string; at: Pt }

const toPlace = (f: any): Place => ({ name: fullAddress(f.properties), short: shortAddress(f.properties), at: f.geometry.coordinates });

/** Address search by Photon (OpenStreetMap data), nearest results first. */
export async function searchPlaces(query: string, near: Pt, signal: AbortSignal): Promise<Place[]> {
  const q = new URLSearchParams({ q: query, limit: '5', lon: near[0].toFixed(2), lat: near[1].toFixed(2) });
  const res = await fetch(`https://photon.komoot.io/api/?${q}`, { signal });
  if (!res.ok) throw new Error('search failed');
  return (await res.json()).features.map(toPlace);
}

const known = new Map<string, Promise<string>>();
const key = ([lon, lat]: Pt) => `${lat.toFixed(5)},${lon.toFixed(5)}`;

export const remember = (at: Pt, short: string) => { known.set(key(at), Promise.resolve(short)); };

/** Short address of a point on the map. Falls back to coordinates, so a route always gets a name. */
export function addressOf(at: Pt): Promise<string> {
  const k = key(at);
  let answer = known.get(k);
  if (!answer) {
    answer = fetch(`https://photon.komoot.io/reverse?lon=${at[0].toFixed(5)}&lat=${at[1].toFixed(5)}&limit=1`, { signal: AbortSignal.timeout(6000) })
      .then((res) => { if (!res.ok) throw new Error('lookup failed'); return res.json(); })
      .then((data) => { if (!data.features.length) throw new Error('nothing here'); return shortAddress(data.features[0].properties); })
      .catch(() => { known.delete(k); return `${at[1].toFixed(3)}, ${at[0].toFixed(3)}`; });
    known.set(k, answer);
  }
  return answer;
}
