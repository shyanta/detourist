// Runs the generator against the real routing server. Not part of `pnpm test`.
// Default: four quick cases, under a minute. Use --all for every case.
// Sequential on purpose: the shared server allows about one request per second.
import { generate } from '../src/lib/generator.ts';
import { fetchRoute } from '../src/lib/routing.ts';
import type { Pt, Sport } from '../src/lib/types.ts';

const cases: [string, Sport, Pt, Pt | undefined, number][] = [
  ['Utrecht > Amersfoort 40', 'bike', [5.1101, 52.0894], [5.3745, 52.1537], 40],
  ['Utrecht loop 10', 'run', [5.1101, 52.0894], undefined, 10],
  ['Amsterdam > Haarlem 30', 'bike', [4.9003, 52.3791], [4.6383, 52.3874], 30],
  ['Zandvoort loop 15 (coast)', 'run', [4.5331, 52.3752], undefined, 15],
  ['Sydney loop 12 (harbour)', 'run', [151.2093, -33.8688], undefined, 12],
  ['New York > Brooklyn 21', 'run', [-73.9712, 40.7831], [-73.969, 40.6602], 21],
  ['Innsbruck loop 60 (Alps)', 'bike', [11.4041, 47.2692], undefined, 60],
  ['Utrecht > Amersfoort 10 (impossible)', 'bike', [5.1101, 52.0894], [5.3745, 52.1537], 10],
];
const quick = /loop 10|Haarlem|Sydney|impossible/;
for (const [name, sport, start, finish, km] of cases.filter(([n]) => process.argv.includes('--all') || quick.test(n))) {
  const t = Date.now();
  let calls = 0;
  try {
    const res = await generate({ start, finish, target: km * 1000 }, (stops, o) => {
      calls++;
      return fetchRoute(stops, sport, { avoidHills: false, avoidUnpaved: false }, o?.noUTurns);
    });
    const text = res.kind === 'ok'
      ? res.options.map((o) => `${(o.route.distance / 1000).toFixed(1)}km rep ${(o.repeated * 100).toFixed(0)}%${o.withinTolerance ? '' : ' MISS'}`).join(' | ')
      : res.kind === 'too_short' ? `too short, shortest ${(res.shortest.distance / 1000).toFixed(1)}km` : 'none';
    console.log(`${name}: ${text}  [${calls} calls, ${((Date.now() - t) / 1000).toFixed(1)}s]`);
  } catch (error) { console.log(`${name}: ERROR ${(error as Error).message} [${calls} calls]`); }
}
