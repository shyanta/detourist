import './style.css';
import type { Marker } from 'maplibre-gl';
import { ascent, cumulative, distance, nearestOnLine } from './lib/geo.ts';
import { generate, type Option } from './lib/generator.ts';
import { toGoogle } from './lib/google.ts';
import { fromGpx, toGpx } from './lib/gpx.ts';
import { fetchRoute } from './lib/routing.ts';
import type { Preferences, Pt, Route, RouteFn, Sport } from './lib/types.ts';
import { fit, map, pin, show } from './map.ts';
import { startNavigation } from './nav.ts';
import { searchPlaces } from './places.ts';
import { getActive, loadRoutes, setActive, storeRoutes, type Saved } from './store.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const km = (m: number, digits = 1) => `${(m / 1000).toFixed(digits)} km`;
type Mode = 'distance' | 'draw' | 'saved';
type PlaceKey = 'start' | 'finish';

const PRESETS: Record<Sport, number[]> = { run: [5, 10, 21.1], bike: [20, 40, 80] };
let sport: Sport = 'run';
let mode: Mode = 'distance';
const places: Partial<Record<PlaceKey, Pt>> = {};
let armed: PlaceKey | null = null;
let drawn: Pt[] = [];
let history: Pt[][] = [];
let options: Option[] = [];
let current: { name: string; route: Route } | null = null;
let markers: Marker[] = [];
let seed = 0;
/** Goes up with every new request, so late answers to old ones are ignored. */
let ticket = 0;

const prefs = (): Preferences => ({
  avoidHills: $<HTMLInputElement>('avoid-hills').checked,
  avoidUnpaved: sport === 'bike' && $<HTMLInputElement>('avoid-unpaved').checked,
});
const router = (): RouteFn => {
  const [s, p] = [sport, prefs()];
  return (stops, o) => fetchRoute(stops, s, p, o?.noUTurns);
};

function say(text: string, error = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', error);
}
const fail = (error: unknown) => say(error instanceof Error ? error.message : 'Something went wrong. Try again.', true);

// ---------- Drawing the current state ----------

function render() {
  document.querySelectorAll<HTMLElement>('[data-sport]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sport === sport)));
  document.querySelectorAll<HTMLElement>('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  $('distance-form').hidden = mode !== 'distance';
  $('draw-tools').hidden = mode !== 'draw';
  $('saved').hidden = mode !== 'saved';
  $('unpaved-label').hidden = sport !== 'bike';
  $('clear-finish').hidden = !places.finish;
  $<HTMLButtonElement>('undo').disabled = !history.length;
  $<HTMLButtonElement>('close-loop').disabled = drawn.length < 2;
  $('generate').textContent = options.length ? 'Find other detours' : 'Find a detour';
  $('presets').replaceChildren(...PRESETS[sport].map((n) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = String(n);
    b.onclick = () => { $<HTMLInputElement>('km').value = String(n); changed(); };
    return b;
  }));
  renderPins();
  renderResult();
}

function renderPins() {
  markers.forEach((m) => m.remove());
  markers = [];
  if (mode === 'draw') {
    drawn.forEach((p, i) => {
      const kind = i === 0 ? 'start' : i === drawn.length - 1 ? 'finish' : 'via';
      markers.push(pin(p, kind, `Point ${i + 1}`, {
        drag: (to) => redraw(drawn.map((q, j) => (j === i ? to : q))),
        tap: () => redraw(drawn.filter((_, j) => j !== i)),
      }));
    });
  } else if (mode === 'distance') {
    for (const key of ['start', 'finish'] as const) {
      const at = places[key];
      if (at) markers.push(pin(at, key, key === 'start' ? 'Start' : 'Finish', { drag: (to) => setPlace(key, to) }));
    }
  } else if (current) {
    const { coords } = current.route;
    markers.push(pin(coords[0], 'start', 'Start'));
    if (distance(coords[0], coords[coords.length - 1]) > 50) markers.push(pin(coords[coords.length - 1], 'finish', 'Finish'));
  }
}

function renderResult() {
  $('result').hidden = !current;
  void show('route', current ? [current.route.coords] : []);
  void show('others', options.filter((o) => o.route !== current?.route).map((o) => o.route.coords));
  if (!current) return;
  const { route, name } = current;
  const climb = (r: Route) => (r.elevation.length ? `${Math.round(ascent(r.elevation))} m` : 'unknown');
  $('options').replaceChildren(...options.map((o, i) => {
    const b = document.createElement('button');
    const big = document.createElement('strong');
    const small = document.createElement('small');
    big.textContent = km(o.route.distance);
    small.textContent = `${climb(o.route)} climb`;
    b.type = 'button';
    b.append(big, small);
    b.setAttribute('aria-pressed', String(o.route === route));
    b.onclick = () => { current = { name: `Detour ${i + 1}, ${km(o.route.distance)}`, route: o.route }; render(); };
    return b;
  }));
  $('route-name').textContent = name;
  $('stats').replaceChildren(...[['Distance', km(route.distance, 2)], ['Climb', climb(route)]].map(([k, v]) => {
    const box = document.createElement('div');
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = k;
    dd.textContent = v;
    box.append(dt, dd);
    return box;
  }));
  const h = route.elevation;
  $('profile').toggleAttribute('hidden', h.length < 2);
  if (h.length > 1) {
    const low = h.reduce((a, b) => Math.min(a, b));
    // At least 40 m of scale, so flat country looks flat.
    const range = Math.max(40, h.reduce((a, b) => Math.max(a, b)) - low);
    const d = h.map((v, i) => `${((i / (h.length - 1)) * 300).toFixed(1)},${(45 - ((v - low) / range) * 40).toFixed(1)}`).join('L');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', `M0,49L${d}L300,49Z`);
    $('profile').replaceChildren(path);
  }
  $('edit').hidden = mode === 'draw';
}

/** Forget results that no longer match the form. */
function changed() {
  ticket++;
  options = [];
  current = null;
  $<HTMLButtonElement>('generate').disabled = false;
  say('');
  render();
}

// ---------- By distance ----------

function setPlace(key: PlaceKey, at: Pt | undefined, name = 'Point on the map') {
  if (at) places[key] = at; else delete places[key];
  $<HTMLInputElement>(key).value = at ? name : '';
  armed = null;
  changed();
}

for (const key of ['start', 'finish'] as const) {
  const input = $<HTMLInputElement>(key);
  const list = document.querySelector<HTMLUListElement>(`[data-place=${key}] .suggestions`)!;
  let timer = 0;
  let request: AbortController | undefined;
  input.addEventListener('focus', () => { armed = key; input.select(); });
  input.addEventListener('input', () => {
    clearTimeout(timer);
    request?.abort();
    delete places[key];
    const query = input.value.trim();
    if (query.length < 3) { list.hidden = true; if (!query) setPlace(key, undefined); return; }
    timer = window.setTimeout(async () => {
      request = new AbortController();
      try {
        const { lng, lat } = map.getCenter();
        const found = await searchPlaces(query, [lng, lat], request.signal);
        list.replaceChildren(...found.map((place) => {
          const li = document.createElement('li');
          const b = document.createElement('button');
          b.type = 'button';
          b.textContent = place.name;
          b.onclick = () => { list.hidden = true; setPlace(key, place.at, place.name); map.flyTo({ center: place.at, zoom: 13 }); };
          li.append(b);
          return li;
        }));
        list.hidden = !found.length;
        say(found.length ? '' : 'No place found. Try another name, or tap the map.');
      } catch (error) {
        if ((error as Error).name !== 'AbortError') say('Search is not available right now. Tap the map instead.', true);
      }
    }, 350);
  });
}

$('locate').onclick = () => {
  say('Finding your location...');
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      const at: Pt = [coords.longitude, coords.latitude];
      setPlace('start', at, 'My location');
      map.flyTo({ center: at, zoom: 14 });
    },
    () => say('Your location is not available. Allow it in the browser, or tap the map.', true),
    { enableHighAccuracy: true, timeout: 10000 },
  );
};
$('clear-finish').onclick = () => setPlace('finish', undefined);
$('km').addEventListener('input', changed);
$('avoid-hills').addEventListener('change', () => (mode === 'draw' ? void redraw(drawn, false) : changed()));
$('avoid-unpaved').addEventListener('change', changed);

$('distance-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const { start, finish } = places;
  const target = $<HTMLInputElement>('km').valueAsNumber * 1000;
  if (!start) return say('Choose a start first: search for a place or tap the map.', true);
  if (!finish && $<HTMLInputElement>('finish').value.trim()) return say('Pick the finish from the list, or empty the field for a loop.', true);
  const max = sport === 'run' ? 100 : 300;
  if (!(target >= 1000 && target <= max * 1000)) return say(`Choose a distance between 1 and ${max} km.`, true);

  seed = options.length ? seed + 1 : 0;
  changed();
  const mine = ticket;
  $<HTMLButtonElement>('generate').disabled = true;
  say('Looking for detours. This can take up to half a minute.');
  try {
    const result = await generate({
      start, finish, target, seed,
      onProgress: (n) => { if (mine === ticket) say(`Looking for detours. ${n} of 3 found.`); },
    }, (stops, o) => {
      if (mine !== ticket) throw new Error('cancelled');
      return router()(stops, o);
    });
    if (mine !== ticket) return;
    if (result.kind === 'none') say('No route found here. Try another start or distance.', true);
    else if (result.kind === 'too_short') {
      current = { name: 'Shortest route', route: result.shortest };
      say(`You need at least ${km(result.shortest.distance)} to get there. This is the shortest route.`);
    } else {
      options = result.options;
      const best = options[0].route;
      current = { name: `Detour 1, ${km(best.distance)}`, route: best };
      say(options[0].withinTolerance ? '' : `Nothing here is exactly ${km(target)}. This is the closest.`);
    }
    if (current) fit(current.route.coords);
  } catch (error) {
    if (mine === ticket) fail(error);
  } finally {
    if (mine === ticket) { $<HTMLButtonElement>('generate').disabled = false; render(); }
  }
});

// ---------- Drawing ----------

async function redraw(stops: Pt[], remember = true) {
  if (remember) history.push(drawn);
  drawn = stops;
  changed();
  if (drawn.length < 2) return;
  const mine = ticket;
  say('Updating the route...');
  try {
    const route = await router()(drawn);
    if (mine !== ticket) return;
    current = { name: 'My own route', route };
    say('');
    render();
  } catch (error) { if (mine === ticket) fail(error); }
}

map.on('click', (event) => {
  if (document.body.classList.contains('navigating')) return;
  const at: Pt = [event.lngLat.lng, event.lngLat.lat];
  if (mode === 'distance') {
    if (armed) setPlace(armed, at);
    else if (!places.start) setPlace('start', at);
    else if (!places.finish && !current) setPlace('finish', at);
    return;
  }
  if (mode !== 'draw') return;
  const { x, y } = event.point;
  const onLine = current && map.queryRenderedFeatures([[x - 6, y - 6], [x + 6, y + 6]], { layers: ['route-case'] }).length > 0;
  if (onLine && current) {
    // Put the new point between the two stops it falls between along the route.
    const { coords } = current.route;
    const cum = cumulative(coords);
    const along = nearestOnLine(at, coords, cum).along;
    let from = 0;
    const order = drawn.map((p, i) => (i === drawn.length - 1 ? Infinity : (from = nearestOnLine(p, coords, cum, from).along)));
    const index = Math.max(1, order.findIndex((a) => a > along));
    void redraw([...drawn.slice(0, index), at, ...drawn.slice(index)]);
  } else void redraw([...drawn, at]);
});

$('undo').onclick = () => { const before = history.pop(); if (before) void redraw(before, false); };
$('close-loop').onclick = () => void redraw([...drawn, drawn[0]]);
$('clear').onclick = () => void redraw([]);
$('edit').onclick = () => {
  if (!current) return;
  const { route, name } = current;
  const imported = !route.maneuvers.length;
  mode = 'draw';
  history = [];
  drawn = route.stops;
  options = [];
  current = { route, name };
  if (!imported) { say(''); render(); return; }
  // An imported line has no stops, so give it enough to hold its shape.
  const step = Math.max(1, Math.floor(route.coords.length / 15));
  const stops = route.coords.filter((_, i) => i % step === 0);
  void redraw([...stops, route.coords[route.coords.length - 1]], false).then(() => {
    if (current) say('To edit this route it now follows the nearest roads. The imported original is unchanged.');
  });
};

// ---------- Sport and mode ----------

document.querySelectorAll<HTMLElement>('[data-sport]').forEach((b) => (b.onclick = () => {
  if (sport === b.dataset.sport) return;
  sport = b.dataset.sport as Sport;
  $<HTMLInputElement>('km').value = String(PRESETS[sport][1]);
  if (mode === 'draw') void redraw(drawn, false);
  else if (mode === 'saved') render();
  else changed();
}));
document.querySelectorAll<HTMLElement>('[data-mode]').forEach((b) => (b.onclick = () => {
  if (mode === b.dataset.mode) return;
  mode = b.dataset.mode as Mode;
  armed = null;
  changed();
  if (mode === 'draw' && drawn.length > 1) void redraw(drawn, false);
  if (mode === 'saved') renderSaved();
}));

// ---------- My routes ----------

function open(saved: Pick<Saved, 'name' | 'route'>) {
  options = [];
  current = saved;
  render();
  fit(saved.route.coords);
}

function renderSaved() {
  const list = loadRoutes();
  if (!list.length) say('No saved routes yet. They are kept in this browser only.');
  $('saved-list').replaceChildren(...list.map((saved) => {
    const li = document.createElement('li');
    const main = document.createElement('button');
    const remove = document.createElement('button');
    main.textContent = `${saved.name} (${saved.sport}, ${km(saved.route.distance)})`;
    main.onclick = () => { sport = saved.sport; say(''); open(saved); };
    remove.textContent = 'Delete';
    remove.setAttribute('aria-label', `Delete ${saved.name}`);
    remove.onclick = () => {
      if (!confirm(`Delete "${saved.name}"?`)) return;
      storeRoutes(loadRoutes().filter((s) => s.id !== saved.id));
      changed();
      renderSaved();
    };
    li.append(main, remove);
    return li;
  }));
}

$('save').onclick = () => {
  if (!current) return;
  const name = prompt('Name this route', current.name)?.trim().slice(0, 120);
  if (!name) return;
  const saved: Saved = { id: crypto.randomUUID(), name, sport, route: current.route, savedAt: new Date().toISOString() };
  if (!storeRoutes([saved, ...loadRoutes()])) return say('This browser has no room to save the route. Download the GPX file instead.', true);
  current.name = name;
  render();
  if (mode === 'saved') renderSaved();
  say('Saved in this browser.');
};

$<HTMLInputElement>('import').onchange = async (event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    if (file.size > 10 * 1024 * 1024) throw new Error('This file is larger than 10 MB.');
    const imported = fromGpx(await file.text());
    open(imported);
    say(`Imported "${imported.name}". Check that Run or Bike is right, then save it or send it on.`);
  } catch (error) { fail(error); }
  input.value = '';
};

// ---------- Send to other apps ----------

function dialog(title: string, ...body: Node[]) {
  const el = $<HTMLDialogElement>('dialog');
  el.querySelector('h2')!.textContent = title;
  el.querySelector('.body')!.replaceChildren(...body);
  if (!el.open) el.showModal();
}
const p = (text: string) => Object.assign(document.createElement('p'), { textContent: text });
const link = (text: string, href: string) => Object.assign(document.createElement('a'), { textContent: text, href, target: '_blank', rel: 'noopener', className: 'go' });

function download() {
  if (!current) return;
  const url = URL.createObjectURL(new Blob([toGpx(current.name, current.route)], { type: 'application/gpx+xml' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `${current.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'route'}.gpx` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$('gpx').onclick = download;

$('google').onclick = async () => {
  if (!current) return;
  const phone = matchMedia('(pointer: coarse)').matches;
  dialog('Send to Google Maps', p('Choosing the stops that keep your route in shape. This can take half a minute.'));
  try {
    const { legs, match } = await toGoogle(current.route, sport, phone ? 3 : 9, router());
    dialog('Send to Google Maps',
      p('Google picks its own roads between the stops, so compare the line with yours before you leave.'),
      ...(match < 0.8 ? [p('This route has too many turns to keep its shape in Google Maps. Navigating here will follow it better.')] : []),
      ...legs.map((leg, i) => link(legs.length > 1 ? `Open leg ${i + 1} of ${legs.length}` : 'Open in Google Maps', leg.url)),
      p('Opening a link shares the route points with Google.'));
  } catch (error) { dialog('Send to Google Maps', p((error as Error).message)); }
};

$('strava').onclick = () => {
  const steps = document.createElement('ol');
  for (const text of ['Download the GPX file.', 'On the Strava website, open Dashboard, My Routes, Create New Route.', 'Choose the upload button, pick the file and save.']) {
    steps.append(Object.assign(document.createElement('li'), { textContent: text }));
  }
  const b = Object.assign(document.createElement('button'), { textContent: 'Download GPX file', className: 'primary', onclick: download });
  dialog('Send to Strava', p('Strava does not let other apps add routes, so this takes one upload.'), steps, b, link('Open Strava routes', 'https://www.strava.com/athlete/routes'));
};

$('navigate').onclick = () => {
  if (!current) return;
  setActive({ name: current.name, sport, route: current.route });
  say('');
  startNavigation(current.route, () => { setActive(null); render(); fit(current?.route.coords ?? []); });
};

$<HTMLInputElement>('km').value = String(PRESETS[sport][1]);
render();

const active = getActive();
if (active) {
  sport = active.sport;
  mode = 'saved';
  open(active);
  renderSaved();
  say('Your route is still here. Start navigation to carry on where you are.');
}
