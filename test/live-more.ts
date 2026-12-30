// Asks the real routing server for more routes twice, for one trip. Under a minute.
import { generate, sharedShare } from '../src/lib/generator.ts';
import { fetchRoute } from '../src/lib/routing.ts';
import type { Pt, Route } from '../src/lib/types.ts';

const [start, finish]: Pt[] = [[5.1101, 52.0894], [5.3745, 52.1537]];
const all: Route[] = [];
let from = 0;
for (let round = 1; round <= 3; round++) {
  const res = await generate({ start, finish, target: 40000, from, known: [...all] }, (s, o) => fetchRoute(s, 'bike', { avoidHills: false, avoidUnpaved: false }, o?.noUTurns));
  if (res.kind !== 'ok') { console.log(`round ${round}: ${res.kind}`); if (res.kind === 'none') from = res.next; continue; }
  for (const { route } of res.options) {
    const overlap = Math.max(0, ...all.map((r) => sharedShare(route, r)));
    console.log(`round ${round}: ${(route.distance / 1000).toFixed(1)} km, shares at most ${(overlap * 100).toFixed(0)}% with an earlier one`);
    all.push(route);
  }
  from = res.next;
}
