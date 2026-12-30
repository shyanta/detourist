import { cumulative, nearestOnLine } from './geo.ts';
import type { Maneuver, Pt, Route } from './types.ts';

export interface Progress {
  along: number;
  left: number;
  off: number;
  /** Where to rejoin the route. */
  back: Pt;
  offRoute: boolean;
  finished: boolean;
  next?: Maneuver & { in: number };
}

const OFF_METRES = 40;
const OFF_MS = 10_000;

/** Turns GPS fixes into progress. Runs on the device only. */
export class Navigator {
  private cum: number[];
  private route: Route;
  private along: number | null = null;
  private offSince: number | null = null;

  constructor(route: Route) { this.route = route; this.cum = cumulative(route.coords); }

  update(position: Pt, accuracy: number, now: number): Progress {
    const { coords, maneuvers } = this.route;
    const total = this.cum[this.cum.length - 1];
    // Look at the stretch ahead first, so a loop or crossing does not make us skip part of the route.
    let hit = this.along === null
      ? nearestOnLine(position, coords, this.cum, 0, Math.min(500, total / 3))
      : nearestOnLine(position, coords, this.cum, Math.max(0, this.along - 50), this.along + 400);
    if (hit.off > OFF_METRES) {
      const anywhere = nearestOnLine(position, coords, this.cum, this.along ?? 0);
      if (anywhere.off <= OFF_METRES || this.along === null) hit = anywhere;
    }
    // A vague fix says nothing about being off route.
    const strayed = hit.off > OFF_METRES + Math.min(accuracy, 60);
    if (!strayed) { this.offSince = null; this.along = hit.along; }
    else if (this.offSince === null) this.offSince = now;
    const along = this.along ?? hit.along;
    const next = maneuvers.find((m) => m.at > along + 5);
    return {
      along, left: total - along, off: hit.off, back: hit.point,
      offRoute: this.offSince !== null && now - this.offSince >= OFF_MS,
      finished: !strayed && total - along < 25,
      next: next && { ...next, in: next.at - along },
    };
  }
}
