// Draws shapes on real streets and writes them to an SVG to look at. About 30 seconds per shape.
// node test/live-shapes.ts out.svg heart:8 RUN:16   (capitals are drawn as text)
import { writeFileSync } from 'node:fs';
import { fetchRoute } from '../src/lib/routing.ts';
import { generateShape, SHAPES, shapeDesign, textDesign, type ShapeId } from '../src/lib/shapes.ts';
import type { Pt } from '../src/lib/types.ts';

const [file, ...wanted] = process.argv.slice(2);
const start: Pt = [5.1214, 52.0907];
let svg = '';
for (const [i, item] of wanted.entries()) {
  const [shape, km] = item.split(':');
  const design = shape in SHAPES ? shapeDesign(shape as ShapeId) : textDesign(shape)!;
  const t = Date.now();
  let calls = 0;
  const res = await generateShape({ design, start, target: Number(km) * 1000 }, (s, o) => { calls += Math.ceil((s.length - 1) / 9); return fetchRoute(s, 'run', { avoidHills: false, avoidUnpaved: false }, o); });
  if (!res) { console.log(item, 'nothing found'); continue; }
  const label = `${item} (min ${design.minKm}) > ${(res.route.distance / 1000).toFixed(1)} km, likeness ${res.likeness.toFixed(2)}`;
  console.log(`${label}, ${calls} calls, ${((Date.now() - t) / 1000).toFixed(0)}s`);
  const k = Math.cos((start[1] * Math.PI) / 180);
  const xs = res.route.coords.map((p) => p[0] * k);
  const ys = res.route.coords.map((p) => -p[1]);
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  const scale = 280 / Math.max(Math.max(...xs) - x0, Math.max(...ys) - y0);
  svg += `<g transform="translate(${(i % 4) * 300} ${Math.floor(i / 4) * 330})"><polyline fill="none" stroke="#111" stroke-width="3" points="${xs.map((x, j) => `${(x - x0) * scale + 10},${(ys[j] - y0) * scale + 10}`).join(' ')}"/><text x="10" y="315" font-size="14">${label}</text></g>`;
}
writeFileSync(file, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 1200" width="1200" height="1200"><rect width="1200" height="1200" fill="#fff"/>${svg}</svg>`);
