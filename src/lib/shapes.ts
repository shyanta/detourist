import { cumulative, destination, distance, nearestOnLine, resample } from './geo.ts';
import { cleanText, textOutline, type XY } from './letters.ts';
import type { Pt, Route, RouteFn } from './types.ts';

export type ShapeId = 'heart' | 'star' | 'cat' | 'smiley' | 'eggplant' | 'duck' | 'fish' | 'ghost' | 'house' | 'tree' | 'bolt';

const arc = (cx: number, cy: number, r: number, from: number, to: number, steps: number): XY[] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const t = ((from + ((to - from) * i) / steps) * Math.PI) / 180;
    return [cx + r * Math.cos(t), cy + r * Math.sin(t)];
  });

function smiley(): XY[] {
  // One line without lifting the pen. The smile runs from edge to edge and is walked out and back,
  // and each eye hangs from the edge on a short stalk.
  const smile = arc(0, 0.75, 1.32, 222, 318, 10);
  const [left, right] = [smile[0], smile[smile.length - 1]];
  const angle = (p: XY) => (Math.atan2(p[1], p[0]) * 180) / Math.PI;
  const r = Math.hypot(...left);
  const [a, b] = [angle(left) + 360, angle(right)];
  const eye = (x: number): XY[] => [[x, 0.5], ...arc(x, 0.34, 0.16, 90, -270, 8), [x, 0.5]];
  const top = arc(0, 0, r, a, b, 24);
  const at = (x: number) => top.findIndex((p) => p[0] >= x);
  const [i, j] = [at(-0.38), at(0.38)];
  return [
    ...smile, ...arc(0, 0, r, b, a - 360, 12),
    ...top.slice(0, i + 1), ...eye(-0.38), ...top.slice(i, j + 1), ...eye(0.38), ...top.slice(j),
    ...smile.slice().reverse(),
  ];
}

const mirrored = (half: XY[]): XY[] => [...half, ...half.slice().reverse().map(([x, y]): XY => [-x, y])];

function eggplant(): XY[] {
  // A round body, a leafy cap and a stem. The edge of the cap is walked twice to end where it began.
  const body: XY[] = [[-0.4, 0.55], [-0.5, 0.2], ...arc(0, -0.4, 0.64, 170, 370, 12), [0.5, 0.2], [0.4, 0.55]];
  const leaves: XY[] = [[0.4, 0.55], [0.26, 0.22], [0.12, 0.48], [0, 0.12], [-0.12, 0.48], [-0.26, 0.22], [-0.4, 0.55]];
  const cap: XY[] = [[-0.4, 0.55], [-0.12, 0.8], [-0.1, 1.15], [0.12, 1.2], [0.12, 0.8], [0.4, 0.55]];
  const [cos, sin] = [Math.cos(-0.6), Math.sin(-0.6)];
  return [...body, ...leaves, ...cap, ...leaves].map(([x, y]) => [x * cos - y * sin, x * sin + y * cos]);
}

export const SHAPES: Record<ShapeId, { label: string; outline: XY[]; minKm: number }> = {
  heart: {
    label: 'Heart', minKm: 4,
    outline: Array.from({ length: 49 }, (_, i) => {
      const t = (i / 48) * 2 * Math.PI;
      return [Math.sin(t) ** 3, (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) / 16] as XY;
    }),
  },
  star: {
    label: 'Star', minKm: 6,
    outline: Array.from({ length: 11 }, (_, i) => {
      const t = Math.PI / 2 - (i * Math.PI) / 5;
      const r = i % 2 ? 0.42 : 1;
      return [r * Math.cos(t), r * Math.sin(t)] as XY;
    }),
  },
  cat: {
    label: 'Cat', minKm: 6,
    outline: [[-0.35, 0.62], [0.35, 0.62], [0.8, 1.15], [0.95, 0.2], ...arc(0, 0, 0.97, 0, -180, 12), [-0.95, 0.2], [-0.8, 1.15], [-0.35, 0.62]],
  },
  smiley: { label: 'Smiley', minKm: 12, outline: smiley() },
  eggplant: { label: 'Eggplant', minKm: 10, outline: eggplant() },
  duck: {
    label: 'Duck', minKm: 8,
    outline: [
      [-1, 0.3], [-0.5, 0.05], [0, 0.1], [0.22, 0.3], ...arc(0.42, 0.72, 0.27, 200, 20, 8), [1, 0.66], [0.66, 0.56],
      [0.62, 0.35], [0.72, 0], [0.55, -0.35], [0.2, -0.5], [-0.4, -0.5], [-0.8, -0.25], [-1, 0.3],
    ],
  },
  fish: {
    label: 'Fish', minKm: 6,
    outline: [
      ...Array.from({ length: 13 }, (_, i): XY => [1 - (i / 12) * 1.5, 0.48 * Math.sin((i / 12) * Math.PI)]),
      [-1, -0.42], [-1, 0.42],
      ...Array.from({ length: 13 }, (_, i): XY => [-0.5 + (i / 12) * 1.5, -0.48 * Math.sin((i / 12) * Math.PI)]),
    ],
  },
  ghost: {
    label: 'Ghost', minKm: 6,
    outline: [...arc(0, 0.3, 0.7, 180, 0, 12), [0.7, -0.95], [0.35, -0.55], [0, -0.95], [-0.35, -0.55], [-0.7, -0.95], [-0.7, 0.3]],
  },
  house: {
    label: 'House', minKm: 8,
    outline: [
      [-0.75, -0.8], [-0.75, 0.15], [0, 0.9], [0.3, 0.6], [0.3, 0.95], [0.55, 0.95], [0.55, 0.35], [0.75, 0.15],
      [0.75, -0.8], [0.2, -0.8], [0.2, -0.2], [-0.2, -0.2], [-0.2, -0.8], [-0.75, -0.8],
    ],
  },
  tree: {
    label: 'Tree', minKm: 8,
    outline: [...mirrored([[0, 1], [0.45, 0.35], [0.2, 0.35], [0.8, -0.6], [0.16, -0.6], [0.16, -1]]).slice(0, -1), [0, 1]],
  },
  bolt: { label: 'Bolt', minKm: 5, outline: [[0.1, 1], [-0.5, -0.1], [0, -0.1], [-0.25, -1], [0.6, 0.25], [0.1, 0.25], [0.55, 1], [0.1, 1]] },
};

/** What to draw: one of the shapes, or a text. */
export interface Design {
  label: string;
  /** How it reads in a sentence: a star, "RUN". */
  named: string;
  outline: XY[];
  minKm: number;
  /** Side trips shorter than this share of the length are cut. */
  trim: number;
  /** Letters have strokes that are walked there and back. Those must survive the cutting. */
  strokes: boolean;
}

export const shapeDesign = (id: ShapeId): Design => ({ ...SHAPES[id], named: `${id === 'eggplant' ? 'an' : 'a'} ${id}`, trim: 0.05, strokes: false });

/** Null when there is nothing to write. */
export function textDesign(input: string): Design | null {
  const text = cleanText(input);
  if (!text) return null;
  const outline = textOutline(text);
  const total = outlineLength(outline);
  // Letters need to be about 700 m high to be readable in streets.
  return { label: text, named: `"${text}"`, outline, minKm: Math.ceil(total * 0.7 * 1.25), trim: 0.25 / total, strokes: true };
}

const outlineLength = (xy: XY[]) => xy.reduce((sum, p, i) => sum + (i ? Math.hypot(p[0] - xy[i - 1][0], p[1] - xy[i - 1][1]) : 0), 0);

/** The shape on the map, north up, starting and ending at `start`, which lies `offset` (0-1) along the outline. */
export function placeShape(xy: XY[], start: Pt, length: number, offset: number, tilt = 0): Pt[] {
  const steps = xy.map((p, i) => (i ? Math.hypot(p[0] - xy[i - 1][0], p[1] - xy[i - 1][1]) : 0));
  const total = steps.reduce((a, b) => a + b, 0);
  const scale = length / total;
  // Start somewhere along the outline, then go round once.
  let want = offset * total;
  let i = 1;
  while (i < xy.length - 1 && want > steps[i]) want -= steps[i++];
  const f = steps[i] ? want / steps[i] : 0;
  const s: XY = [xy[i - 1][0] + (xy[i][0] - xy[i - 1][0]) * f, xy[i - 1][1] + (xy[i][1] - xy[i - 1][1]) * f];
  const round = [s, ...xy.slice(i), ...xy.slice(1, i), s];
  return round.map(([x, y]): Pt => {
    const [dx, dy] = [x - s[0], y - s[1]];
    return destination(start, (Math.atan2(dx, dy) * 180) / Math.PI + tilt, Math.hypot(dx, dy) * scale);
  });
}

/** Points to route through: every sharp corner, and enough in between to hold the curves. */
export function shapeStops(line: Pt[], spacing: number): Pt[] {
  const out: Pt[] = [line[0]];
  let since = 0;
  for (let i = 1; i < line.length; i++) {
    const part = distance(line[i - 1], line[i]);
    const angle = (a: Pt, b: Pt) => Math.atan2((b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180), b[1] - a[1]);
    const turn = i < line.length - 1 ? Math.abs(((angle(line[i], line[i + 1]) - angle(line[i - 1], line[i])) * 180) / Math.PI) : 180;
    const sharp = Math.min(turn, 360 - turn) > 45;
    // Long straight pieces get points of their own.
    const extra = Math.floor((since + part) / spacing);
    for (let k = 1; k <= extra; k++) {
      const d = k * spacing - since;
      if (sharp && part - d < spacing * 0.5) break;
      const f = d / part;
      if (f > 0 && f < 1) out.push([line[i - 1][0] + (line[i][0] - line[i - 1][0]) * f, line[i - 1][1] + (line[i][1] - line[i - 1][1]) * f]);
    }
    since = (since + part) % spacing;
    if (sharp || i === line.length - 1) { out.push(line[i]); since = 0; }
  }
  return out;
}

/** 0-1: how much the route looks like the outline. Measured both ways, so missing parts and extra detours both count. For text the size of a letter matters, not of the word. */
export function likeness(route: Pt[], outline: Pt[], letters = false): number {
  const cumR = cumulative(route);
  const cumO = cumulative(outline);
  const lats = outline.map((p) => p[1]);
  const lons = outline.map((p) => p[0]);
  const height = distance([lons[0], Math.min(...lats)], [lons[0], Math.max(...lats)]);
  const width = distance([Math.min(...lons), lats[0]], [Math.max(...lons), lats[0]]);
  const size = letters ? height : Math.max(height, width);
  const mean = (a: Pt[], b: Pt[], cum: number[]) => {
    const pts = resample(a, size / 60);
    return pts.reduce((sum, p) => sum + nearestOnLine(p, b, cum).off, 0) / pts.length;
  };
  const off = Math.max(mean(route, outline, cumO), mean(outline, route, cumR));
  return Math.max(0, 1 - (off / size) * 8);
}

/**
 * Cuts out small detours: wherever the line returns to a spot it was at less than `limit` metres ago,
 * everything in between goes. With `strokes`, longer walks there and back stay. The rest still follows real roads, because both visits are the same crossing.
 */
export function trimDetours(coords: Pt[], limit: number, strokes = false): Pt[] {
  const key = (p: Pt) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`;
  const out: Pt[] = [];
  const at: number[] = [];
  const seen = new Map<string, number>();
  const walked = cumulative(coords);
  for (const [i, p] of coords.entries()) {
    const d = strokes ? walked[i] : out.length ? at[at.length - 1] + distance(out[out.length - 1], p) : 0;
    const before = seen.get(key(p));
    if (before !== undefined && d - at[before] < limit) {
      while (out.length > before + 1) {
        const gone = key(out.pop()!);
        if (seen.get(gone) === out.length) seen.delete(gone);
        at.pop();
      }
      continue;
    }
    seen.set(key(p), out.length);
    out.push(p);
    at.push(d);
  }
  return out;
}

export interface ShapeRequest {
  design: Design;
  start: Pt;
  target: number;
  /** Which positions to try. Go up by one for a different result. */
  round?: number;
  onProgress?: (done: number, total: number) => void;
}
export interface ShapeResult { route: Route; likeness: number; withinTolerance: boolean }

/** Streets decide the length here, so shapes get more room than normal detours. */
export const shapeTolerance = (target: number) => target * 0.1;

/** Evenly spread points plus every spot where the line turns back, so strokes keep their full length. */
function withTurningPoints(coords: Pt[], spacing: number): Pt[] {
  const out: Pt[] = [coords[0]];
  let since = 0;
  for (let i = 1; i < coords.length - 1; i++) {
    since += distance(coords[i - 1], coords[i]);
    const back = distance(coords[i - 1], coords[i + 1]) < 1;
    if (back || since >= spacing * 0.7) { out.push(coords[i]); since = 0; }
  }
  return [...out, coords[coords.length - 1]];
}

/**
 * Routes every stroke of a text once and puts the walk together from those pieces, backwards where needed.
 * That way a stroke that is walked there and back uses the same street both times.
 */
async function walkStrokes(outline: Pt[], spacing: number, route: RouteFn): Promise<Pt[]> {
  // Cut the line wherever another part of the drawing touches it, so shared pieces are recognised.
  const nodes: Pt[] = [];
  outline.forEach((to, i) => {
    if (!i) { nodes.push(to); return; }
    const from = outline[i - 1];
    const long = distance(from, to);
    if (long < 1) return;
    const cuts = outline
      .map((p) => nearestOnLine(p, [from, to], [0, long]))
      .filter((n) => n.off < 2 && n.along > 2 && n.along < long - 2)
      .map((n) => n.along).sort((a, b) => a - b);
    const marks = [0, ...cuts.filter((c, k) => !k || c - cuts[k - 1] > 2), long];
    for (let k = 1; k < marks.length; k++) {
      const parts = Math.max(1, Math.round((marks[k] - marks[k - 1]) / spacing));
      for (let n = 1; n <= parts; n++) {
        const f = (marks[k - 1] + ((marks[k] - marks[k - 1]) * n) / parts) / long;
        nodes.push([from[0] + (to[0] - from[0]) * f, from[1] + (to[1] - from[1]) * f]);
      }
    }
  });
  // Nodes within a few metres of each other are the same one.
  const unique: Pt[] = [];
  const walk = nodes.map((p) => {
    const known = unique.findIndex((q) => distance(p, q) < 5);
    return known >= 0 ? known : unique.push(p) - 1;
  });
  const edge = (a: number, b: number) => (a < b ? `${a}-${b}` : `${b}-${a}`);
  const asked = new Set<string>();
  const order: number[] = [];
  for (let i = 1; i < walk.length; i++) {
    const [a, b] = [walk[i - 1], walk[i]];
    if (a === b || asked.has(edge(a, b))) continue;
    asked.add(edge(a, b));
    if (order[order.length - 1] !== a) order.push(a);
    order.push(b);
  }
  const { legs } = await route(order.map((n) => unique[n]), { legs: true });
  if (!legs) throw new Error('The router returned no separate legs.');
  const pieces = new Map(legs.map((leg, i) => [`${order[i]}-${order[i + 1]}`, leg]));
  const out: Pt[] = [];
  for (let i = 1; i < walk.length; i++) {
    const [a, b] = [walk[i - 1], walk[i]];
    if (a === b) continue;
    const piece = pieces.get(`${a}-${b}`) ?? [...pieces.get(`${b}-${a}`)!].reverse();
    for (const p of piece) if (!out.length || distance(out[out.length - 1], p) > 0.5) out.push(p);
  }
  return out;
}

/** Enough points for the detail in the drawing: about three for every letter height or face radius. */
export const drawingDetail = (d: Design) => Math.max(24, Math.round(outlineLength(d.outline) * (d.strokes ? 2.5 : 3.2)));

interface Attempt { offset: number; tilt: number; coords: Pt[]; metres: number; like: number; outline: Pt[]; spacing: number }

/** Lays the shape over the streets in several positions and keeps the one that looks most like it. */
export async function generateShape(req: ShapeRequest, route: RouteFn): Promise<ShapeResult | null> {
  const { design, start, target, round = 0 } = req;
  const slack = shapeTolerance(target);
  const detail = drawingDetail(design);
  const stopsEach = shapeStops(placeShape(design.outline, start, target, 0), target / detail).length;
  const tries = Math.max(2, Math.min(5, Math.floor(20 / Math.ceil(stopsEach / 9))));
  const total = tries + 2;
  /** How much longer streets are than the outline. Learned along the way. */
  let stretch = 1.25;
  let done = 0;

  let best: Attempt | null = null;

  const attempt = async (offset: number, tilt: number): Promise<Attempt | null> => {
    // Aim a little long, because the last step straightens the route slightly.
    const length = (target * 1.04) / stretch;
    const outline = placeShape(design.outline, start, length, offset, tilt);
    const spacing = length / detail;
    try {
      const raw = design.strokes
        ? await walkStrokes(outline, spacing, route)
        : (await route(shapeStops(outline, spacing), { radius: Math.round(Math.min(100, spacing * 0.3)) })).coords;
      const coords = trimDetours(raw, length * design.trim, design.strokes);
      const metres = cumulative(coords).at(-1)!;
      stretch = Math.max(1, Math.min(2.5, metres / length));
      return { offset, tilt, coords, metres, like: likeness(coords, outline, design.strokes), outline, spacing };
    } catch (error) {
      // Water or closed land: another position may work. A busy server only matters while there is nothing yet.
      const { code } = error as { code?: string };
      if (code !== 'no_route' && !(code === 'busy' && best)) throw error;
      return null;
    } finally { req.onProgress?.(++done, total); }
  };

  const score = (a: Attempt) => a.like - Math.max(0, Math.abs(a.metres - target) - slack) / target;
  for (let i = 0; i < tries; i++) {
    const n = round * tries + i;
    const found = await attempt((0.1 + n * 0.382) % 1, [0, 8, -8][round % 3]);
    if (found && (!best || score(found) > score(best))) best = found;
  }
  if (!best) return null;
  if (Math.abs(best.metres - target) > slack) {
    stretch = best.metres / cumulative(best.outline).at(-1)!;
    const again = await attempt(best.offset, best.tilt);
    if (again && score(again) > score(best)) best = again;
  }

  // Route once more through points on the trimmed line, to get matching turn instructions.
  const points = design.strokes ? withTurningPoints(best.coords, best.spacing) : resample(best.coords, best.spacing * 0.6);
  const final = await route([start, ...points.slice(1, -1), start]).catch((): Route => (
    // Without this last step the line is still good, it only has no turn instructions.
    { coords: best!.coords, stops: [start, ...points.slice(1, -1), start], distance: best!.metres, elevation: [], maneuvers: [] }
  ));
  req.onProgress?.(total, total);
  return { route: final, likeness: likeness(final.coords, best.outline, design.strokes), withinTolerance: Math.abs(final.distance - target) <= slack };
}
