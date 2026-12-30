import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isBackup, lengthen, merge, pack, shorten, unpack } from '../src/lib/backup.ts';
import { ascent, bearing, cumulative, decodePolyline, destination, distance, resample } from '../src/lib/geo.ts';
import { generate, placeStops, repeatedShare, sharedShare, tolerance } from '../src/lib/generator.ts';
import { directionsUrl, fillStops, matchShare, toGoogle } from '../src/lib/google.ts';
import { toGpx } from '../src/lib/gpx.ts';
import { cleanText, LETTERS, textOutline } from '../src/lib/letters.ts';
import { fullAddress, routeName, shortAddress } from '../src/lib/names.ts';
import { Heading, Navigator } from '../src/lib/navigation.ts';
import { chunk, fetchRoute, join, requestBody } from '../src/lib/routing.ts';
import { generateShape, likeness, placeShape, SHAPES, drawingDetail, shapeDesign, shapeStops, shapeTolerance, textDesign, trimDetours, type ShapeId } from '../src/lib/shapes.ts';
import type { Pt, Route } from '../src/lib/types.ts';

const utrecht: Pt = [5.1101, 52.0894];
const amersfoort: Pt = [5.3745, 52.1537];
const line = (coords: Pt[], factor = 1): Route => ({ coords, stops: coords, distance: cumulative(coords).at(-1)! * factor, elevation: [], maneuvers: [] });
/** A pretend router: straight lines, but roads are 25% longer. */
const fake = async (stops: Pt[]) => line(stops, 1.25);

test('distance, bearing and destination agree', () => {
  for (const p of [utrecht, [151.2, -33.87] as Pt, [-70, 64] as Pt]) {
    const q = destination(p, 73, 5000);
    assert.ok(Math.abs(distance(p, q) - 5000) < 1);
    assert.ok(Math.abs(bearing(p, q) - 73) < 0.1);
  }
});

test('destination wraps around the date line', () => {
  const p = destination([179.99, 0], 90, 5000);
  assert.ok(p[0] < -179.9);
});

test('decodes the documented polyline example', () => {
  assert.deepEqual(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 1e5), [[-120.2, 38.5], [-120.95, 40.7], [-126.453, 43.252]]);
});

test('ascent ignores sensor wobble', () => {
  assert.equal(ascent([10, 13, 9, 14, 10, 12, 9, 13]), 0);
  const hill = Array.from({ length: 101 }, (_, i) => 50 - Math.abs(i - 50) + (i % 2) * 3);
  assert.ok(Math.abs(ascent(hill) - 50) < 8);
});

test('ellipse stops give the requested straight-line length', () => {
  const [a, b] = placeStops(utrecht, amersfoort, 30000, 0);
  for (const p of [a, b]) assert.ok(Math.abs(distance(utrecht, p) + distance(p, amersfoort) - 30000) < 150);
});

for (const [name, finish, target] of [['start to finish', amersfoort, 40000], ['loop', undefined, 10000]] as const) {
  test(`generator hits the distance: ${name}`, async () => {
    const result = await generate({ start: utrecht, finish, target }, fake);
    assert.equal(result.kind, 'ok');
    if (result.kind !== 'ok') return;
    assert.equal(result.options.length, 3);
    for (const { route } of result.options) {
      assert.ok(Math.abs(route.distance - target) <= tolerance(target));
      assert.deepEqual(route.coords[0], utrecht);
      assert.deepEqual(route.coords.at(-1), finish ?? utrecht);
    }
  });
}

test('generator reports a distance shorter than the shortest route', async () => {
  const result = await generate({ start: utrecht, finish: amersfoort, target: 10000 }, fake);
  assert.equal(result.kind, 'too_short');
});

test('generator survives unroutable areas and stops on outages', async () => {
  const fail = (code: string) => async () => { throw Object.assign(new Error('x'), { code }); };
  assert.equal((await generate({ start: utrecht, target: 10000 }, fail('no_route'))).kind, 'none');
  await assert.rejects(generate({ start: utrecht, target: 10000 }, fail('busy')));
});

test('there and back counts as repeated', () => {
  assert.ok(repeatedShare(line([utrecht, amersfoort, utrecht])) > 0.45);
  assert.ok(repeatedShare(line([utrecht, amersfoort])) < 0.01);
});

test('Google links use lat,lon and stay within the stop and length limits', async () => {
  const coords = Array.from({ length: 25 }, (_, i) => destination(utrecht, i * 15, 4000 + (i % 3) * 900));
  for (const max of [3, 9]) {
    const { legs } = await toGoogle({ coords }, 'bike', max, fake);
    for (const leg of legs) {
      assert.ok(leg.stops.length - 2 <= max);
      assert.ok(leg.url.length <= 2048);
    }
  }
  const url = new URL(directionsUrl([utrecht, amersfoort], 'run'));
  assert.equal(url.searchParams.get('origin'), '52.08940,5.11010');
  assert.equal(url.searchParams.get('travelmode'), 'walking');
});

test('match share is 1 for the same line and 0 for a distant one', () => {
  assert.equal(matchShare([utrecht, amersfoort], [utrecht, amersfoort]), 1);
  assert.equal(matchShare([utrecht, destination(utrecht, 0, 2000)], [amersfoort, destination(amersfoort, 0, 2000)]), 0);
});

test('GPX escapes names', () => {
  assert.ok(!toGpx('<script>&"', line([utrecht, amersfoort])).includes('<script>'));
});

test('hills and surfaces reach the router', () => {
  const body = requestBody([utrecht, amersfoort], 'bike', { avoidHills: true, avoidUnpaved: true }) as any;
  assert.equal(body.costing_options.bicycle.use_hills, 0);
  assert.equal(body.costing_options.bicycle.avoid_bad_surfaces, 0.9);
});

test('navigation follows a loop in order', () => {
  const loop = resample([0, 90, 180, 270, 360].map((h) => destination(utrecht, h, 1000)), 20);
  const nav = new Navigator(line(loop));
  let last = -1;
  loop.forEach((p, i) => {
    const { along, offRoute } = nav.update(p, 5, i * 5000);
    assert.ok(along >= last - 1, `went back at ${i}`);
    assert.ok(!offRoute);
    last = along;
  });
  assert.ok(nav.update(loop.at(-1)!, 5, 1e9).finished);
});

test('off route only after ten seconds, and not on a vague fix', () => {
  const nav = new Navigator(line([utrecht, destination(utrecht, 0, 3000)]));
  const aside = destination(utrecht, 90, 90);
  nav.update(utrecht, 5, 0);
  assert.equal(nav.update(aside, 5, 1000).offRoute, false);
  assert.equal(nav.update(aside, 5, 12000).offRoute, true);
  assert.equal(nav.update(aside, 60, 30000).offRoute, false);
});

test('heading follows real movement only', () => {
  const near = (a: number | null, b: number, within = 5) => assert.ok(a !== null && Math.abs(((a - b + 540) % 360) - 180) < within, `${a} is not ${b}`);
  const h = new Heading();
  assert.equal(h.update(utrecht, 5), null);
  let at = utrecht;
  let value: number | null = null;
  const walk = (way: number, steps: number) => { for (let i = 0; i < steps; i++) { at = destination(at, way, 3); value = h.update(at, 5); } };
  walk(90, 10); near(value, 90);
  walk(355, 10); near(value, 355); // Through north.
  // Waiting at a crossing with a wobbling location: still when the device knows its speed, else nearly.
  const still = value;
  for (let i = 0; i < 20; i++) assert.equal(h.update(destination(at, i * 77, 4), 8, null, 0), still);
  for (let i = 0; i < 20; i++) near(h.update(destination(at, i * 77, 4), 8), 355, 20);
  // The device knows better in a corner, but not when it stands still.
  near(h.update(at, 5, 180, 3), 180);
  near(new Heading().update(at, 5, 180, 3), 180);
  assert.equal(new Heading().update(at, 5, 180, 0), null);
  assert.equal(new Heading().update(at, 5, NaN, 3), null);
});

test('more than ten stops are split, and joined without early arrivals', () => {
  const stops = Array.from({ length: 23 }, (_, i) => destination(utrecht, 0, i * 500));
  const groups = chunk(stops);
  assert.ok(groups.every((g) => g.length >= 2 && g.length <= 10));
  groups.slice(1).forEach((g, i) => assert.equal(g[0], groups[i].at(-1)));
  assert.equal(groups.at(-1)!.at(-1), stops.at(-1));
  assert.equal(chunk(stops.slice(0, 10)).length, 1);
  const parts = groups.map((g) => ({ ...line(g), maneuvers: [{ text: 'go', at: 0 }, { text: 'arrived', at: 1 }] }));
  const all = join(parts, stops);
  assert.ok(Math.abs(all.distance - 11000) < 1);
  assert.equal(all.maneuvers.filter((m) => m.text === 'arrived').length, 1);
  assert.ok(all.maneuvers.at(-2)!.at > 8000);
});

test('spare Google stops fill the gaps in route order', () => {
  const road = [utrecht, destination(utrecht, 0, 10000)];
  const stops = fillStops(road, road, 3);
  assert.equal(stops.length, 5);
  const far = stops.map((p) => distance(utrecht, p));
  assert.deepEqual(far, [...far].sort((a, b) => a - b));
});

for (const [name, finish, target] of [['start to finish', amersfoort, 40000], ['loop', undefined, 10000]] as const) {
  test(`asking for more gives new routes: ${name}`, async () => {
    const all: Route[] = [];
    let from = 0;
    for (let round = 0; round < 2; round++) {
      const result = await generate({ start: utrecht, finish, target, from, known: [...all] }, fake);
      assert.equal(result.kind, 'ok', `round ${round}`);
      if (result.kind !== 'ok') return;
      assert.ok(result.next > from);
      from = result.next;
      for (const { route } of result.options) {
        assert.ok(all.every((r) => sharedShare(route, r) < 0.6));
        all.push(route);
      }
    }
    assert.ok(all.length > 3);
  });
}

test('route names use the addresses and the length', () => {
  assert.equal(routeName('Home', 'Work', 12345), 'Home to Work, 12.3 km');
  assert.equal(routeName('Vondelpark', null, 4960), 'Vondelpark loop, 5.0 km');
  const house = { street: 'Van Sijpesteijnkade', housenumber: '601', city: 'Utrecht' };
  assert.equal(shortAddress(house), 'Van Sijpesteijnkade 601, Utrecht');
  assert.equal(shortAddress({ ...house, name: 'Utrecht Centraal' }), 'Utrecht Centraal');
  assert.equal(fullAddress({ name: 'Utrecht', city: 'Utrecht', country: 'Nederland' }), 'Utrecht, Nederland');
  assert.equal(shortAddress({}), 'Unnamed place');
});

for (const id of Object.keys(SHAPES) as ShapeId[]) {
  test(`shape ${id}: closed, the right size, and found by the generator`, async () => {
    for (const offset of [0, 0.3, 0.77]) {
      const outline = placeShape(SHAPES[id].outline, utrecht, 10000, offset);
      assert.ok(distance(outline[0], utrecht) < 1 && distance(outline.at(-1)!, utrecht) < 1);
      assert.ok(Math.abs(cumulative(outline).at(-1)! - 10000) < 60);
      const stops = shapeStops(outline, 10000 / drawingDetail(shapeDesign(id)));
      assert.ok(likeness(stops, outline) > 0.85, `stops keep the shape at ${offset}`);
    }
    const result = await generateShape({ design: shapeDesign(id), start: utrecht, target: 12000 }, fakeTrue);
    assert.ok(result && result.withinTolerance && result.likeness > 0.75);
    assert.ok(Math.abs(result.route.distance - 12000) <= shapeTolerance(12000));
  });
}
/** Straight lines without the extra length, since shapes measure the drawn line itself. */
const fakeTrue = async (stops: Pt[]): Promise<Route> => ({ ...line(stops), legs: stops.slice(1).map((p, i) => [stops[i], p]) });

test('small detours are cut, the main loop is not', () => {
  const at = (h: number, d: number) => destination(utrecht, h, d);
  const spike = [utrecht, at(0, 500), at(0, 700), at(0, 500), at(45, 900), utrecht];
  assert.deepEqual(trimDetours(spike, 600), [utrecht, at(0, 500), at(45, 900), utrecht]);
});

test('with a radius, parts connect where the last one ended', () => {
  const body = requestBody([utrecht, amersfoort, utrecht], 'run', { avoidHills: false, avoidUnpaved: false }, { radius: 80 }) as any;
  assert.deepEqual(body.locations.map((l: any) => l.radius), [undefined, 80, undefined]);
});

test('a refused request is tried again', async (t) => {
  let calls = 0;
  const trip = { legs: [{ shape: '_p~iF~ps|U_ulLnnqC', maneuvers: [], elevation: [] }] };
  t.mock.method(globalThis, 'fetch', async () => (++calls === 1 ? new Response('slow down', { status: 429 }) : Response.json({ trip })));
  const route = await fetchRoute([utrecht, amersfoort], 'run', { avoidHills: false, avoidUnpaved: false });
  assert.equal(calls, 2);
  assert.equal(route.coords.length, 2);
});

test('the server bug with in-between points is worked around with separate legs', async (t) => {
  const types: string[][] = [];
  const leg = { shape: '_p~iF~ps|U_ulLnnqC', maneuvers: [{ instruction: 'go', begin_shape_index: 0 }, { instruction: 'arrived', begin_shape_index: 1 }] };
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    types.push(JSON.parse(String(init.body)).locations.map((l: { type: string }) => l.type));
    return types.length === 1 ? Response.json({ error_code: 499 }, { status: 500 }) : Response.json({ trip: { legs: [leg, leg] } });
  });
  const route = await fetchRoute([utrecht, amersfoort, utrecht], 'run', { avoidHills: false, avoidUnpaved: false });
  assert.deepEqual(types, [['break', 'via', 'break'], ['break', 'break', 'break']]);
  assert.deepEqual(route.maneuvers.map((m) => m.text), ['go', 'go', 'arrived']);
});

test('a server hiccup halfway keeps what was found', async () => {
  const breaksAfter = (n: number, router: typeof fake) => {
    let calls = 0;
    return async (stops: Pt[]) => { if (++calls > n) throw Object.assign(new Error('x'), { code: 'busy' }); return router(stops); };
  };
  const detours = await generate({ start: utrecht, target: 10000 }, breaksAfter(4, fake));
  assert.ok(detours.kind === 'ok' && detours.options.length >= 1);
  const star = await generateShape({ design: shapeDesign('star'), start: utrecht, target: 10000 }, breaksAfter(2, fakeTrue));
  assert.ok(star && star.likeness > 0.75);
  await assert.rejects(generateShape({ design: shapeDesign('star'), start: utrecht, target: 10000 }, breaksAfter(0, fakeTrue)));
});

test('letters start and end at the same foot, so text is one line', () => {
  assert.equal(Object.keys(LETTERS).length, 36);
  for (const [char, path] of Object.entries(LETTERS)) {
    const points = path.split(' ');
    assert.equal(points[0], points.at(-1), char);
    assert.equal(points[0][1], '0', char);
    assert.ok(points.every((p) => /^[0-4]{2}$/.test(p)), char);
  }
  const outline = textOutline('Go 10');
  assert.deepEqual(outline[0], outline.at(-1));
});

test('text is cleaned before drawing', () => {
  assert.equal(cleanText(' Caf\u00e9 <b>! '), 'CAFE B');
  assert.equal(cleanText('abcdefghijk').length, 8);
  assert.equal(textDesign('!?'), null);
});

test('text route keeps its strokes', async () => {
  const design = textDesign('EF')!;
  const result = await generateShape({ design, start: utrecht, target: 15000 }, fakeTrue);
  assert.ok(result && result.withinTolerance, `${result?.route.distance} m, ${result?.likeness}`);
  assert.ok(result.likeness > 0.8, `likeness ${result.likeness}`);
});

const savedRoute = (id: string) => ({
  id, name: 'Caf\u00e9 "loop"', sport: 'run' as const, savedAt: '2026-12-30T10:00:00.000Z',
  route: { ...line([utrecht, amersfoort]), distance: 12345.6, elevation: [1, 2], maneuvers: [{ text: 'Turn left.', at: 10 }] },
});
const home = { id: 'h', name: 'Home', full: 'Street 1', at: utrecht, isStart: true };

test('routes and addresses survive the trip to another device', () => {
  const text = pack([savedRoute('a')], [home]);
  assert.ok(isBackup(text));
  assert.deepEqual(unpack(text), { routes: [savedRoute('a')], addresses: [home], broken: 0 });
  // A mail app wraps lines and adds a signature.
  const mailed = `Hi!\n${text.replace(/(.{76})/g, '$1\r\n')}\n\nSent from my phone`;
  assert.deepEqual(unpack(mailed).routes, [savedRoute('a')]);
});

test('a damaged or strange backup is refused or cleaned', () => {
  const text = pack([savedRoute('a')]);
  assert.throws(() => unpack(text.slice(0, -40)), /not complete/);
  assert.throws(() => unpack('hello'), /not complete/);
  assert.throws(() => unpack('{"kind":"other"}'), /not Detourist/);
  assert.throws(() => unpack(text.replace('"version":1', '"version":2')), /newer version/);
  const odd = JSON.parse(text);
  odd.routes.push({ ...savedRoute('b'), route: { ...savedRoute('b').route, coords: [[999, 0], [1, 1]] } }, null, { id: 'c' });
  odd.routes[0].extra = 'x';
  const result = unpack(JSON.stringify(odd));
  assert.equal(result.broken, 3);
  assert.deepEqual(result.routes, [savedRoute('a')]);
});

test('merging adds only what is new', () => {
  const mine = [{ ...savedRoute('a'), name: 'Renamed here' }];
  const { all, added } = merge(mine, [savedRoute('a'), savedRoute('b'), savedRoute('b')]);
  assert.equal(added, 1);
  assert.deepEqual(all.map((r) => r.name), ['Renamed here', 'Caf\u00e9 "loop"']);
});

test('the short text holds the same routes, also after a trip by mail', async () => {
  // A wavy 10 km line, with about as many points as a real route.
  const coords = Array.from({ length: 600 }, (_, i) => destination(utrecht, i * 0.6, 1500 + 40 * Math.sin(i * 1.7)).map((v) => Number(v.toFixed(6))) as Pt);
  const real = { ...savedRoute('a'), route: { ...savedRoute('a').route, coords } };
  const full = pack([real], [home]);
  const short = await shorten(full);
  assert.ok(isBackup(short));
  assert.ok(short.length < full.length / 3, `${short.length} of ${full.length}`);
  assert.deepEqual(unpack(await lengthen(short)), unpack(full));
  const mailed = `Routes [see below]:\r\n${short.replace(/(.{70})/g, '$1\r\n> ')}\r\nSent from my phone [x]`;
  assert.deepEqual(unpack(await lengthen(mailed)), unpack(full));
});

test('a cut or damaged short text is refused, the long text still works', async () => {
  const full = pack([savedRoute('a')]);
  const short = await shorten(full);
  await assert.rejects(lengthen(short.slice(0, -20)), /not complete/);
  await assert.rejects(lengthen(short.replace(/.{30}\]$/, ']')), /not complete/);
  assert.equal(await lengthen(full), full);
});
