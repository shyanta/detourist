import type { Pt } from './types.ts';

const R = 6371008.8;
const rad = Math.PI / 180;

export function distance(a: Pt, b: Pt): number {
  const dLat = (b[1] - a[1]) * rad;
  const dLon = (b[0] - a[0]) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Point reached from `p` after `metres` in compass direction `bearing` (degrees). */
export function destination(p: Pt, bearing: number, metres: number): Pt {
  const d = metres / R;
  const t = bearing * rad;
  const lat1 = p[1] * rad;
  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(t));
  const lon2 = p[0] * rad + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(lat1), Math.cos(d) - Math.sin(lat1) * Math.sin(lat2));
  return [((lon2 / rad + 540) % 360) - 180, lat2 / rad];
}

export function bearing(a: Pt, b: Pt): number {
  const dLon = (b[0] - a[0]) * rad;
  const y = Math.sin(dLon) * Math.cos(b[1] * rad);
  const x = Math.cos(a[1] * rad) * Math.sin(b[1] * rad) - Math.sin(a[1] * rad) * Math.cos(b[1] * rad) * Math.cos(dLon);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

/** Running distance at every coordinate; the last value is the total length. */
export function cumulative(line: Pt[]): number[] {
  const out = [0];
  for (let i = 1; i < line.length; i++) out.push(out[i - 1] + distance(line[i - 1], line[i]));
  return out;
}

/** Points every `step` metres along the line, always including both ends. */
export function resample(line: Pt[], step: number): Pt[] {
  if (line.length < 2) return [...line];
  const cum = cumulative(line);
  const total = cum[cum.length - 1];
  const out: Pt[] = [];
  let i = 1;
  for (let d = 0; d < total; d += step) {
    while (i < line.length - 1 && cum[i] < d) i++;
    const span = cum[i] - cum[i - 1];
    const f = span ? (d - cum[i - 1]) / span : 0;
    out.push([line[i - 1][0] + (line[i][0] - line[i - 1][0]) * f, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * f]);
  }
  out.push(line[line.length - 1]);
  return out;
}

export interface Nearest {
  /** Metres between the point and the line. */
  off: number;
  /** Metres along the line. */
  along: number;
  point: Pt;
}

/** Closest place on the line, optionally limited to a stretch of it. */
export function nearestOnLine(p: Pt, line: Pt[], cum: number[], from = 0, to = Infinity): Nearest {
  const kx = 111320 * Math.cos(p[1] * rad);
  const ky = 110574;
  let best: Nearest = { off: Infinity, along: 0, point: line[0] };
  for (let i = 1; i < line.length; i++) {
    if (cum[i] < from) continue;
    if (cum[i - 1] > to) break;
    const ax = (line[i - 1][0] - p[0]) * kx;
    const ay = (line[i - 1][1] - p[1]) * ky;
    const dx = (line[i][0] - line[i - 1][0]) * kx;
    const dy = (line[i][1] - line[i - 1][1]) * ky;
    const len2 = dx * dx + dy * dy;
    const f = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    const off = Math.hypot(ax + f * dx, ay + f * dy);
    if (off < best.off) {
      best = {
        off,
        along: cum[i - 1] + f * (cum[i] - cum[i - 1]),
        point: [line[i - 1][0] + f * (line[i][0] - line[i - 1][0]), line[i - 1][1] + f * (line[i][1] - line[i - 1][1])],
      };
    }
  }
  return best;
}

/** Total climb. Height data is noisy, so it is smoothed first and wobbles below `noise` metres are ignored. */
export function ascent(heights: number[], noise = 5): number {
  let up = 0;
  let ref = Infinity;
  heights.forEach((_, i) => {
    const near = heights.slice(Math.max(0, i - 3), i + 4);
    const h = near.reduce((sum, v) => sum + v, 0) / near.length;
    if (h < ref) ref = h;
    else if (h - ref >= noise) { up += h - ref; ref = h; }
  });
  return up;
}

/** Google's polyline format at six decimals, as Valhalla returns it. */
export function decodePolyline(s: string, factor = 1e6): Pt[] {
  const out: Pt[] = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => {
    let shift = 0, result = 0, byte: number;
    do { byte = s.charCodeAt(i++) - 63; result |= (byte & 31) << shift; shift += 5; } while (byte >= 32);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < s.length) { lat += next(); lon += next(); out.push([lon / factor, lat / factor]); }
  return out;
}
