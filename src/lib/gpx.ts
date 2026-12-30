import { cumulative } from './geo.ts';
import type { Pt, Route } from './types.ts';

const MAX_BYTES = 10 * 1024 * 1024;
const MAX_POINTS = 100_000;
const esc = (s: string) => s.replace(/[<>&"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function toGpx(name: string, route: Pick<Route, 'coords'>): string {
  const points = route.coords.map(([lon, lat]) => `      <trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"/>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Detourist" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${esc(name)}</name></metadata>
  <trk>
    <name>${esc(name)}</name>
    <trkseg>
${points}
    </trkseg>
  </trk>
</gpx>
`;
}

/** Keeps the line exactly as it is in the file. */
export function fromGpx(xml: string): { name: string; route: Route } {
  if (xml.length > MAX_BYTES) throw new Error('This file is larger than 10 MB.');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'gpx') throw new Error('This is not a GPX file.');
  const track = doc.querySelector('trk') ?? doc.querySelector('rte');
  const nodes = [...(track?.querySelectorAll('trkpt, rtept') ?? [])];
  if (nodes.length > MAX_POINTS) throw new Error('This route has too many points.');
  const coords: Pt[] = [];
  const elevation: number[] = [];
  for (const node of nodes) {
    const lat = parseFloat(node.getAttribute('lat') ?? '');
    const lon = parseFloat(node.getAttribute('lon') ?? '');
    if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) continue;
    coords.push([lon, lat]);
    const height = parseFloat(node.querySelector('ele')?.textContent ?? '');
    if (Number.isFinite(height)) elevation.push(height);
  }
  if (coords.length < 2) throw new Error('There is no route in this file.');
  const cum = cumulative(coords);
  return {
    name: track?.querySelector('name')?.textContent?.trim().slice(0, 120) || 'Imported route',
    route: {
      coords, stops: [coords[0], coords[coords.length - 1]], distance: cum[cum.length - 1], maneuvers: [],
      elevation: elevation.length === coords.length ? elevation : [],
    },
  };
}
