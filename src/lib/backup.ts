import type { Address, Saved } from '../store.ts';
import type { Maneuver, Pt } from './types.ts';

/** Moves saved routes between devices as one piece of text, in a file or pasted. */
const KIND = 'detourist-backup';
const round = (n: number, digits: number) => Number(n.toFixed(digits));
const roundPt = ([lon, lat]: Pt): Pt => [round(lon, 6), round(lat, 6)];

export function pack(routes: Saved[], addresses: Address[] = []): string {
  return JSON.stringify({
    kind: KIND,
    version: 1,
    routes: routes.map(({ id, name, sport, savedAt, route }) => ({
      id, name, sport, savedAt,
      route: {
        coords: route.coords.map(roundPt), stops: route.stops.map(roundPt), distance: round(route.distance, 1),
        elevation: route.elevation.map((h) => round(h, 1)), maneuvers: route.maneuvers.map((m) => ({ text: m.text, at: round(m.at, 1) })),
      },
    })),
    addresses,
  });
}

export const isBackup = (text: string) => text.includes(`"${KIND}"`);

const MAX_ITEMS = 2000;
const MAX_POINTS = 100_000;
type Loose = Record<string, unknown>;
const object = (v: unknown): Loose => (v && typeof v === 'object' ? v as Loose : {});
const list = (v: unknown, max: number) => (Array.isArray(v) && v.length <= max ? v as unknown[] : null);
const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const positive = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const point = (v: unknown): v is Pt => Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number') && Math.abs(v[0]) <= 180 && Math.abs(v[1]) <= 90;

/** The file comes from outside, so every field is checked. Only known fields are kept. */
function readRoute(v: unknown): Saved | null {
  const s = object(v);
  const r = object(s.route);
  const [id, name] = [text(s.id, 60), text(s.name, 120)];
  const coords = list(r.coords, MAX_POINTS);
  const stops = list(r.stops, MAX_POINTS);
  if (!id || !name || (s.sport !== 'run' && s.sport !== 'bike') || !positive(r.distance)) return null;
  if (!coords || coords.length < 2 || !coords.every(point) || !stops || stops.length < 2 || !stops.every(point)) return null;
  const heights = list(r.elevation, MAX_POINTS) ?? [];
  const elevation = heights.every((h): h is number => typeof h === 'number' && Number.isFinite(h)) ? heights : [];
  const maneuvers = (list(r.maneuvers, MAX_POINTS) ?? []).flatMap((m): Maneuver[] => {
    const { text: words, at } = object(m);
    const said = text(words, 300);
    return said && positive(at) ? [{ text: said, at }] : [];
  });
  const saved = typeof s.savedAt === 'string' ? new Date(s.savedAt) : new Date(NaN);
  const savedAt = (Number.isNaN(saved.getTime()) ? new Date() : saved).toISOString();
  return { id, name, sport: s.sport, savedAt, route: { coords, stops, distance: r.distance, elevation, maneuvers } };
}

function readAddress(v: unknown): Address | null {
  const a = object(v);
  const [id, name] = [text(a.id, 60), text(a.name, 120)];
  if (!id || !name || !point(a.at)) return null;
  return { id, name, full: text(a.full, 300) ?? name, at: a.at, isStart: a.isStart === true };
}

export interface Backup { routes: Saved[]; addresses: Address[]; /** Items that could not be read. */ broken: number }

/** Reads a file or pasted text. Text around it, such as a mail signature, and line breaks added by mail apps are ignored. */
export function unpack(input: string): Backup {
  let data: Loose;
  try {
    data = object(JSON.parse(input.slice(input.indexOf('{'), input.lastIndexOf('}') + 1).replace(/\r?\n/g, '').replace(/\u00a0/g, ' ')));
  } catch { throw new Error('This text is not complete. Copy all of it, or use the file.'); }
  if (data.kind !== KIND) throw new Error('These are not Detourist routes.');
  if (data.version !== 1) throw new Error('This file comes from a newer version of Detourist. Reload this page and try again.');
  const all = [list(data.routes, MAX_ITEMS), list(data.addresses, MAX_ITEMS)];
  const routes = (all[0] ?? []).map(readRoute);
  const addresses = (all[1] ?? []).map(readAddress);
  const good = <T>(items: (T | null)[]) => items.filter((x): x is T => x !== null);
  return { routes: good(routes), addresses: good(addresses), broken: [...routes, ...addresses].filter((x) => !x).length };
}

/** Adds what is not there yet. What this device already has stays as it is. */
export function merge<T extends { id: string }>(mine: T[], theirs: T[]): { all: T[]; added: number } {
  const known = new Set(mine.map((x) => x.id));
  const fresh = theirs.filter((x) => !known.has(x.id) && known.add(x.id));
  return { all: [...mine, ...fresh], added: fresh.length };
}
