import type { Route, Sport } from './lib/types.ts';

export interface Saved { id: string; name: string; sport: Sport; route: Route; savedAt: string }
const KEY = 'detourist.routes.v1';

export function loadRoutes(): Saved[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

/** False when the browser has no room left or blocks storage. */
export function storeRoutes(list: Saved[]): boolean {
  try { localStorage.setItem(KEY, JSON.stringify(list)); return true; } catch { return false; }
}

const ACTIVE = 'detourist.active.v1';
export type Active = Pick<Saved, 'name' | 'sport' | 'route'>;

/** Remembers the route being followed, because phones may reload a page that was in the background. */
export function setActive(active: Active | null) {
  try {
    if (active) localStorage.setItem(ACTIVE, JSON.stringify(active)); else localStorage.removeItem(ACTIVE);
  } catch { /* Navigation works without it. */ }
}

export function getActive(): Active | null {
  try {
    const active = JSON.parse(localStorage.getItem(ACTIVE) ?? 'null');
    return active?.route?.coords?.length > 1 ? active : null;
  } catch { return null; }
}
