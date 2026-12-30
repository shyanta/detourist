import type { Pt } from './lib/types.ts';

export interface Place { name: string; at: Pt }

/** Address search by Photon (OpenStreetMap data), nearest results first. */
export async function searchPlaces(query: string, near: Pt, signal: AbortSignal): Promise<Place[]> {
  const q = new URLSearchParams({ q: query, limit: '5', lon: near[0].toFixed(2), lat: near[1].toFixed(2) });
  const res = await fetch(`https://photon.komoot.io/api/?${q}`, { signal });
  if (!res.ok) throw new Error('search failed');
  const data = await res.json();
  return data.features.map((f: any) => {
    const p = f.properties;
    const street = [p.street, p.housenumber].filter(Boolean).join(' ');
    const parts = [p.name, street, p.city ?? p.county, p.country].filter(Boolean);
    return { name: [...new Set(parts)].join(', '), at: f.geometry.coordinates };
  });
}
