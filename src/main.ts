import './style.css';
import type { Marker } from 'maplibre-gl';
import { isBackup, lengthen, merge, pack, shorten, unpack } from './lib/backup.ts';
import { ascent, cumulative, distance, nearestOnLine } from './lib/geo.ts';
import { generate, repeatedShare, type Option } from './lib/generator.ts';
import { toGoogle } from './lib/google.ts';
import { fromGpx, toGpx } from './lib/gpx.ts';
import { routeName } from './lib/names.ts';
import { fetchRoute } from './lib/routing.ts';
import { generateShape, SHAPES, shapeDesign, textDesign, type ShapeId } from './lib/shapes.ts';
import type { Preferences, Pt, Route, RouteFn, Sport } from './lib/types.ts';
import { fit, map, pin, show } from './map.ts';
import { startNavigation } from './nav.ts';
import { addressOf, remember, searchPlaces, type Place } from './places.ts';
import { getActive, keepData, loadAddresses, loadRoutes, setActive, storeAddresses, storeRoutes, type Address, type Saved } from './store.ts';
import { RELEASE, newerVersion, refresh } from './version.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const km = (m: number, digits = 1) => `${(m / 1000).toFixed(digits)} km`;
type Mode = 'distance' | 'shape' | 'draw' | 'saved';
type PlaceKey = 'start' | 'finish';

const PRESETS: Record<Sport, number[]> = { run: [5, 10, 21.1], bike: [20, 40, 80] };
let sport: Sport = 'run';
let mode: Mode = 'distance';
let shape: ShapeId | 'text' = 'heart';
/** Null while there is no text yet. */
const design = () => (shape === 'text' ? textDesign($<HTMLInputElement>('text').value) : shapeDesign(shape));
/** Both modes that search for routes from a form. */
const finding = () => mode === 'distance' || mode === 'shape';
const places: Partial<Record<PlaceKey, Pt>> = {};
let armed: PlaceKey | null = null;
let drawn: Pt[] = [];
let history: Pt[][] = [];
let options: Option[] = [];
/** `id` when it is one of the saved routes. */
let current: { name: string; route: Route; id?: string } | null = null;
let markers: Marker[] = [];
/** Where the generator continues when asked for more. */
let searchFrom = 0;
let searching = false;
/** Goes up with every new request, so late answers to old ones are ignored. */
let ticket = 0;

const prefs = (): Preferences => ({
  avoidHills: $<HTMLInputElement>('avoid-hills').checked,
  avoidUnpaved: sport === 'bike' && $<HTMLInputElement>('avoid-unpaved').checked,
});
const router = (): RouteFn => {
  const [s, p] = [sport, prefs()];
  return (stops, o) => fetchRoute(stops, s, p, o);
};

function say(text: string, error = false) {
  const status = $('status');
  const appears = text && (error || !status.textContent);
  status.textContent = text;
  status.classList.toggle('error', error);
  if (appears && isFull()) status.scrollIntoView({ block: 'nearest' });
}
const climb = (r: Route) => (r.elevation.length ? `${Math.round(ascent(r.elevation))} m climb` : 'climb unknown');

function button(text: string, onclick: () => void, label = text) {
  const b = Object.assign(document.createElement('button'), { type: 'button', textContent: text, onclick });
  b.setAttribute('aria-label', label);
  return b;
}

/** Small drawing of the route's shape, so routes can be told apart at a glance. */
function thumbnail({ coords }: Pick<Route, 'coords'>, start = true) {
  const NS = 'http://www.w3.org/2000/svg';
  const step = Math.max(1, Math.ceil(coords.length / 120));
  const pts = coords.filter((_, i) => i % step === 0 || i === coords.length - 1);
  const k = Math.cos((coords[0][1] * Math.PI) / 180);
  const xs = pts.map((c) => c[0] * k);
  const ys = pts.map((c) => -c[1]);
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  const [w, h] = [Math.max(...xs) - x0, Math.max(...ys) - y0];
  const scale = 44 / Math.max(w, h, 1e-9);
  const at = pts.map((_, i) => [28 + (xs[i] - x0 - w / 2) * scale, 28 + (ys[i] - y0 - h / 2) * scale].map((v) => v.toFixed(1)));
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 56 56');
  svg.setAttribute('aria-hidden', 'true');
  for (const width of ['6', '2.5']) {
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', `M${at.map((a) => a.join(',')).join('L')}`);
    path.setAttribute('stroke-width', width);
    svg.append(path);
  }
  const dot = document.createElementNS(NS, 'circle');
  dot.setAttribute('cx', at[0][0]);
  dot.setAttribute('cy', at[0][1]);
  dot.setAttribute('r', '4');
  if (start) svg.append(dot);
  return svg;
}

function card(route: Route, title: string, detail: string, selected: boolean, onclick: () => void) {
  const b = Object.assign(document.createElement('button'), { type: 'button', className: 'card', onclick });
  const text = document.createElement('span');
  text.append(Object.assign(document.createElement('strong'), { textContent: title }), Object.assign(document.createElement('small'), { textContent: detail }));
  b.append(thumbnail(route), text);
  b.setAttribute('aria-pressed', String(selected));
  return b;
}

/** Asks for a name in the app itself. Resolves to null when cancelled. */
function askName(title: string, value: string): Promise<string | null> {
  const el = $<HTMLDialogElement>('name-dialog');
  const input = $<HTMLInputElement>('name-input');
  el.querySelector('h2')!.textContent = title;
  input.value = value;
  el.returnValue = '';
  $('name-cancel').onclick = () => el.close('');
  el.showModal();
  input.select();
  return new Promise((resolve) => el.addEventListener('close', () => resolve(el.returnValue === 'ok' ? input.value.trim() || null : null), { once: true }));
}

/** Shows a route, and names it after its start, finish and length. */
function choose(route: Route, shaped = options.find((o) => o.route === route)?.shape) {
  const mine = { name: `Route, ${km(route.distance)}`, route };
  current = mine;
  const [a, b] = [route.stops[0], route.stops[route.stops.length - 1]];
  const loop = distance(a, b) < 100;
  void Promise.all([addressOf(a), loop ? null : addressOf(b)]).then(([start, finish]) => {
    mine.name = shaped ? `${shaped.label} from ${start}, ${km(route.distance)}` : routeName(start, finish, route.distance);
    if (current === mine) $('route-name').textContent = mine.name;
  });
}

/** On a phone the panel can cover the whole screen, map included. */
function setFull(full: boolean) {
  $('panel').classList.toggle('full', full);
  $('expand').setAttribute('aria-expanded', String(full));
  $('expand').textContent = full ? 'Show map' : 'Full screen';
}
const isFull = () => $('panel').classList.contains('full');

/** True once the user has moved or zoomed the map away from the route. */
let offCentre = false;
const renderRecenter = () => { $('recenter').hidden = !(offCentre && current); };
$('recenter').onclick = () => reveal(current?.route.coords ?? []);
map.on('movestart', (e) => {
  // Only moves by hand have an original event. Navigation has its own way of following.
  if (!e.originalEvent || document.body.classList.contains('navigating')) return;
  offCentre = true;
  renderRecenter();
});

/** Brings the map back and zooms to the route. */
function reveal(coords: Pt[]) {
  const wasFull = isFull();
  setFull(false);
  offCentre = false;
  fit(coords);
  renderRecenter();
  if (wasFull && mode !== 'saved') requestAnimationFrame(() => $('result').scrollIntoView({ block: 'start' }));
}

let swipeFrom: number | null = null;
let swiped = false;
$('expand').onpointerdown = (e) => { swipeFrom = e.clientY; swiped = false; $('expand').setPointerCapture(e.pointerId); };
$('expand').onpointerup = (e) => {
  const moved = e.clientY - (swipeFrom ?? e.clientY);
  swiped = Math.abs(moved) > 20;
  if (swiped) setFull(moved < 0);
};
$('expand').onclick = () => { if (!swiped) setFull(!isFull()); swiped = false; };

const fail = (error: unknown) => say(error instanceof Error ? error.message : 'Something went wrong. Try again.', true);

// ---------- Drawing the current state ----------

function render() {
  document.querySelectorAll<HTMLElement>('[data-sport]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.sport === sport)));
  document.querySelectorAll<HTMLElement>('[data-mode]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
  $('distance-form').hidden = !finding();
  $('finish-row').hidden = mode === 'shape';
  $('shapes').hidden = $('shape-hint').hidden = mode !== 'shape';
  $('text-row').hidden = !(mode === 'shape' && shape === 'text');
  const drawing = design();
  $('shape-hint').textContent = !drawing
    ? 'Letters and digits work. Short words are the easiest to read.'
    : shape === 'text'
      ? `${drawing.named} needs at least ${drawing.minKm} km. The letters stand on a line, and longer is easier to read.`
      : `${drawing.named[0].toUpperCase()}${drawing.named.slice(1)} needs at least ${drawing.minKm} km, and works best where there are many streets.`;
  $('shapes').replaceChildren(...([...Object.keys(SHAPES), 'text'] as (ShapeId | 'text')[]).map((id) => {
    const { label, outline } = id === 'text' ? { label: 'Text', outline: textDesign('ABC')!.outline } : SHAPES[id];
    const b = button('', () => {
      shape = id;
      suggestLength();
      changed();
      if (id === 'text') $('text').focus();
    }, label);
    b.append(thumbnail({ coords: outline }, false), label);
    b.setAttribute('aria-pressed', String(id === shape));
    return b;
  }));
  $('draw-tools').hidden = mode !== 'draw';
  // A route opened under Saved takes the place of the list.
  $('saved').hidden = mode !== 'saved' || !!current;
  $('back').hidden = mode !== 'saved' || !current;
  $('unpaved-label').hidden = sport !== 'bike';
  $('clear-finish').hidden = !places.finish;
  $<HTMLButtonElement>('undo').disabled = !history.length;
  $<HTMLButtonElement>('close-loop').disabled = drawn.length < 2;
  $('generate').hidden = options.length > 0;
  $<HTMLButtonElement>('generate').disabled = searching;
  $<HTMLButtonElement>('more').disabled = searching;
  $('generate').textContent = mode === 'shape' ? (drawing ? `Find ${drawing.named}` : 'Find the text') : 'Find a detour';
  $('more').textContent = searching ? 'Looking...' : mode === 'shape' ? 'Try another position' : 'Find 3 more';
  $('presets').replaceChildren(...PRESETS[sport].map((n) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = String(n);
    b.onclick = () => { $<HTMLInputElement>('km').value = String(n); changed(); };
    return b;
  }));
  renderChips();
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
  } else if (finding()) {
    for (const key of mode === 'shape' ? ['start'] as const : ['start', 'finish'] as const) {
      const at = places[key];
      if (at) markers.push(pin(at, key, key === 'start' ? 'Start' : 'Finish', { drag: (to) => setPlace(key, to) }));
    }
  } else if (current) {
    const { coords } = current.route;
    markers.push(pin(coords[0], 'start', 'Start'));
    if (distance(coords[0], coords[coords.length - 1]) > 50) markers.push(pin(coords[coords.length - 1], 'finish', 'Finish'));
  }
}

const others = () => options.filter((o) => o.route !== current?.route);

function renderResult() {
  $('result').hidden = !current;
  renderRecenter();
  void show('route', current ? [current.route.coords] : []);
  void show('others', others().map((o) => o.route.coords));
  if (!current) return;
  const { route, name } = current;
  $('found').hidden = !options.length;
  const made = options[0]?.shape;
  const noun = !made ? 'detour' : made.text ? 'route' : made.label.toLowerCase();
  $('options-title').textContent = `${options.length} ${options.length === 1 || noun === 'fish' ? noun : `${noun}s`} found`;
  $('options').replaceChildren(...options.map((o) => card(
    o.route, km(o.route.distance),
    o.shape
      ? `${climb(o.route)}, ${o.shape.text
        ? o.shape.likeness >= 0.87 ? 'easy to read' : o.shape.likeness >= 0.55 ? 'readable' : 'hard to read'
        : o.shape.likeness >= 0.8 ? 'clear shape' : o.shape.likeness >= 0.72 ? 'recognisable shape' : 'vague shape'}`
      : `${climb(o.route)}, ${o.repeated < 0.01 ? 'no road twice' : `${Math.round(o.repeated * 100)}% of the road twice`}`,
    o.route === route, () => { choose(o.route); render(); },
  )));
  $('route-name').textContent = name;
  $('stats').replaceChildren(...[['Distance', km(route.distance, 2)], ['Climb', climb(route).replace(/ climb$|^climb /, '')]].map(([k, v]) => {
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
  const isSaved = mode === 'saved' && !!current.id;
  $('save').hidden = isSaved;
  $('rename').hidden = $('delete').hidden = !isSaved;
}

/** Forget results that no longer match the form. */
function changed() {
  ticket++;
  options = [];
  current = null;
  searchFrom = 0;
  searching = false;
  say('');
  render();
}

// ---------- By distance ----------

/** Without a name, the address is looked up and filled in when it arrives. */
function setPlace(key: PlaceKey, at: Pt | undefined, name?: string) {
  if (at) places[key] = at; else delete places[key];
  const input = $<HTMLInputElement>(key);
  input.value = at ? name ?? 'Point on the map' : '';
  armed = null;
  if (at && !name) void addressOf(at).then((found) => { if (places[key] === at) input.value = found; });
  changed();
}

function useAddress(key: PlaceKey, address: Address) {
  remember(address.at, address.name);
  setPlace(key, address.at, address.name);
  map.flyTo({ center: address.at, zoom: 13 });
}

const same = (a: Pt | undefined, b: Pt) => !!a && distance(a, b) < 5;

function renderChips() {
  const list = loadAddresses();
  for (const key of ['start', 'finish'] as const) {
    const at = places[key];
    const chips = at ? [] : list.map((a) => button(a.name, () => useAddress(key, a), `Use ${a.name} as ${key}`));
    if (at && !list.some((a) => same(at, a.at))) {
      chips.push(button('Save this address', () => void addAddress(at, $<HTMLInputElement>(key).value), `Save this ${key} address`));
    }
    document.querySelector(`[data-place=${key}] .chips`)!.replaceChildren(...chips);
  }
  $('draw-chips').replaceChildren(...list.map((a) => button(`+ ${a.name}`, () => {
    remember(a.at, a.name);
    if (!drawn.length) map.flyTo({ center: a.at, zoom: 13 });
    void redraw([...drawn, a.at]);
  }, `Add ${a.name} to the route`)));
}

async function addAddress(at: Pt, full: string) {
  const list = loadAddresses();
  const name = await askName('Save this address', list.length ? full.split(',')[0] : 'Home');
  if (!name) return;
  // The first address becomes the default start, since that is usually home.
  if (!storeAddresses([...list, { id: crypto.randomUUID(), name, full, at, isStart: !list.length }])) {
    return say('This browser has no room to save the address.', true);
  }
  keepData();
  remember(at, name);
  for (const key of ['start', 'finish'] as const) if (same(places[key], at)) $<HTMLInputElement>(key).value = name;
  if (current && mode !== 'saved') choose(current.route);
  render();
  if (mode === 'saved') renderSaved();
  say(`Saved "${name}".`);
}

function applyDefaultStart() {
  const home = loadAddresses().find((a) => a.isStart);
  if (home && !places.start && !$<HTMLInputElement>('start').value) { useAddress('start', home); return true; }
  return false;
}

function attachSearch(id: string, onPick: (place: Place) => void, onType: (empty: boolean) => void = () => {}) {
  const input = $<HTMLInputElement>(id);
  const list = document.querySelector<HTMLUListElement>(`[data-place=${id}] .suggestions`)!;
  let timer = 0;
  let request: AbortController | undefined;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    request?.abort();
    const query = input.value.trim();
    onType(!query);
    if (query.length < 3) { list.hidden = true; return; }
    timer = window.setTimeout(async () => {
      request = new AbortController();
      try {
        const { lng, lat } = map.getCenter();
        const found = await searchPlaces(query, [lng, lat], request.signal);
        list.replaceChildren(...found.map((place) => {
          const li = document.createElement('li');
          li.append(button(place.name, () => { list.hidden = true; onPick(place); }));
          return li;
        }));
        list.hidden = !found.length;
        say(found.length ? '' : 'No place found. Try another name.');
      } catch (error) {
        if ((error as Error).name !== 'AbortError') say('Search is not available right now. Try again in a moment.', true);
      }
    }, 350);
  });
}

for (const key of ['start', 'finish'] as const) {
  $<HTMLInputElement>(key).addEventListener('focus', (event) => { armed = key; (event.target as HTMLInputElement).select(); });
  attachSearch(key, (place) => {
    const saved = loadAddresses().find((a) => same(place.at, a.at));
    remember(place.at, saved?.name ?? place.short);
    setPlace(key, place.at, saved?.name ?? place.name);
    map.flyTo({ center: place.at, zoom: 13 });
  }, (empty) => { if (empty) setPlace(key, undefined); else if (places[key]) { delete places[key]; changed(); } });
}
attachSearch('address', (place) => {
  $<HTMLInputElement>('address').value = '';
  void addAddress(place.at, place.name);
});

$('locate').onclick = () => {
  say('Finding your location...');
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => {
      const at: Pt = [coords.longitude, coords.latitude];
      setPlace('start', at);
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

$('distance-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (!places.start) return say('Choose a start first: search for a place or tap the map.', true);
  if (mode === 'distance' && !places.finish && $<HTMLInputElement>('finish').value.trim()) return say('Pick the finish from the list, or empty the field for a loop.', true);
  const max = sport === 'run' ? 100 : 300;
  const wanted = $<HTMLInputElement>('km').valueAsNumber;
  if (!(wanted >= 1 && wanted <= max)) return say(`Choose a distance between 1 and ${max} km.`, true);
  if (mode === 'shape') {
    const drawing = design();
    if (!drawing) return say('Type a text first, with letters or digits.', true);
    if (wanted < drawing.minKm) return say(`${drawing.named[0].toUpperCase()}${drawing.named.slice(1)} needs at least ${drawing.minKm} km to be recognisable.`, true);
  }
  changed();
  void search();
});

/** Raises the distance when it is too short for the shape. */
function suggestLength() {
  const input = $<HTMLInputElement>('km');
  const least = design()?.minKm ?? 0;
  if (!(input.valueAsNumber >= least)) input.value = String(least);
}
$('text').addEventListener('input', changed);
$('text').addEventListener('change', () => { suggestLength(); render(); });
$('more').onclick = () => void search();

/** Finds detours, and adds to the ones already on screen. */
async function search() {
  const { start, finish } = places;
  if (!start || searching) return;
  if (mode === 'shape') return searchShape(start);
  const target = $<HTMLInputElement>('km').valueAsNumber * 1000;
  const before = options;
  const mine = ++ticket;
  searching = true;
  render();
  say('Looking for detours. This can take up to half a minute.');
  try {
    const go = router();
    const result = await generate({
      start, finish, target, from: searchFrom, known: before.map((o) => o.route),
      onProgress: (n) => { if (mine === ticket) say(`Looking for detours. ${n} of 3 found.`); },
    }, (stops, o) => {
      if (mine !== ticket) throw new Error('cancelled');
      return go(stops, o);
    });
    if (mine !== ticket) return;
    if (result.kind === 'too_short') {
      choose(result.shortest);
      say(`You need at least ${km(result.shortest.distance)} to get there. This is the shortest route.`);
    } else {
      searchFrom = result.next;
      if (result.kind === 'none') {
        if (before.length) say('No clearly different detours this time. Try again, or change the distance a little.');
        else say('No route found here. Try another start or distance.', true);
      } else {
        options = [...before, ...result.options];
        choose(result.options[0].route);
        say(result.options[0].withinTolerance ? '' : `Nothing here is exactly ${km(target)}. This is the closest.`);
      }
    }
    if (current && result.kind !== 'none') reveal(current.route.coords);
  } catch (error) {
    if (mine === ticket) fail(error);
  } finally {
    if (mine === ticket) {
      searching = false;
      render();
      if (current && !before.length) $('result').scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  }
}

async function searchShape(start: Pt) {
  const drawing = design();
  if (!drawing) return;
  const { label, named } = drawing;
  const target = $<HTMLInputElement>('km').valueAsNumber * 1000;
  const before = options;
  const mine = ++ticket;
  searching = true;
  render();
  say(`Laying ${named} over the streets. This takes about half a minute.`);
  try {
    const go = router();
    const found = await generateShape({
      design: drawing, start, target, round: searchFrom,
      onProgress: (done, total) => { if (mine === ticket) say(`Laying ${named} over the streets. ${Math.round((done / total) * 100)}% done.`); },
    }, (stops, o) => {
      if (mine !== ticket) throw new Error('cancelled');
      return go(stops, o);
    });
    if (mine !== ticket) return;
    searchFrom++;
    if (!found) return say(`There is no room for ${named} here. Try again, or choose another start or distance.`, true);
    const option: Option = { ...found, repeated: repeatedShare(found.route), shape: { label, text: drawing.strokes, likeness: found.likeness } };
    options = [...before, option];
    choose(option.route);
    reveal(option.route.coords);
    say(found.withinTolerance ? '' : `The streets here make this route ${km(found.route.distance)} instead of ${km(target)}.`);
  } catch (error) {
    if (mine === ticket) fail(error);
  } finally {
    if (mine === ticket) {
      searching = false;
      render();
      if (current && !before.length) $('result').scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
  }
}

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
    choose(route);
    say('');
    render();
  } catch (error) { if (mine === ticket) fail(error); }
}

map.on('click', (event) => {
  if (document.body.classList.contains('navigating')) return;
  const at: Pt = [event.lngLat.lng, event.lngLat.lat];
  if (finding()) {
    const { x, y } = event.point;
    const hit = options.length ? map.queryRenderedFeatures([[x - 8, y - 8], [x + 8, y + 8]], { layers: ['others'] })[0] : undefined;
    const option = hit && others()[hit.properties.index as number];
    if (option && !armed) { choose(option.route); render(); return; }
    if (armed) setPlace(armed, at);
    else if (!places.start) setPlace('start', at);
    else if (mode === 'distance' && !places.finish && !current) setPlace('finish', at);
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
  setFull(false);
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
  if (mode === b.dataset.mode) {
    if (mode === 'saved' && current) backToList();
    return;
  }
  mode = b.dataset.mode as Mode;
  if (mode === 'draw') setFull(false); // Drawing happens on the map.
  armed = null;
  changed();
  if (mode === 'draw' && drawn.length > 1) void redraw(drawn, false);
  if (mode === 'saved') renderSaved();
  if (mode === 'shape') { suggestLength(); render(); }
  if (finding()) applyDefaultStart();
}));

/** Swiping sideways over the panel goes to the tab next to this one. */
let touch: { x: number; y: number; at: number } | null = null;
$('panel').addEventListener('touchstart', (e) => {
  const { clientX: x, clientY: y } = e.touches[0];
  const edge = x < 24 || x > innerWidth - 24; // There the phone itself listens, to go back.
  const busy = (e.target as Element).closest('#expand, input, select, textarea');
  touch = e.touches.length > 1 || edge || busy ? null : { x, y, at: e.timeStamp };
}, { passive: true });
$('panel').addEventListener('touchcancel', () => { touch = null; });
$('panel').addEventListener('touchend', (e) => {
  if (!touch) return;
  const [dx, dy, ms] = [e.changedTouches[0].clientX - touch.x, e.changedTouches[0].clientY - touch.y, e.timeStamp - touch.at];
  touch = null;
  if (ms > 700 || Math.abs(dx) < 60 || Math.abs(dx) < 2 * Math.abs(dy)) return;
  if (mode === 'saved' && current?.id && dx > 0) return backToList();
  const tabs = [...document.querySelectorAll<HTMLElement>('[data-mode]')];
  const next = tabs[tabs.findIndex((b) => b.dataset.mode === mode) + (dx < 0 ? 1 : -1)];
  if (!next) return;
  // Another tab forgets an unsaved route. That should not happen by accident.
  if (mode !== 'draw' && searching) return;
  if (mode !== 'draw' && current && !current.id) return say('Save this route first, or tap a tab to leave it.');
  next.click();
  $('panel').scrollTop = 0;
});

// ---------- My routes ----------

/** Where the list was, to return to the same spot. */
let listAt = { scroll: 0, full: false };

function open(saved: Pick<Saved, 'name' | 'route'> & { id?: string }) {
  if (!$('saved').hidden) listAt = { scroll: $('panel').scrollTop, full: isFull() };
  options = [];
  current = { name: saved.name, route: saved.route, id: saved.id };
  render();
  reveal(saved.route.coords);
  $('panel').scrollTop = 0;
  $('back').focus({ preventScroll: true });
}

function backToList() {
  changed();
  renderSaved();
  setFull(listAt.full);
  $('panel').scrollTop = listAt.scroll;
}
$('back').onclick = backToList;

async function rename(id: string, old: string) {
  const name = await askName('Rename route', old);
  if (!name) return;
  storeRoutes(loadRoutes().map((r) => (r.id === id ? { ...r, name } : r)));
  if (current?.id === id) { current.name = name; renderResult(); }
  renderSaved();
}

function remove(id: string, name: string) {
  if (!confirm(`Delete "${name}"?`)) return;
  storeRoutes(loadRoutes().filter((r) => r.id !== id));
  if (current) backToList(); else renderSaved();
}
$('rename').onclick = () => { if (current?.id) void rename(current.id, current.name); };
$('delete').onclick = () => { if (current?.id) remove(current.id, current.name); };

function renderSaved() {
  const all = loadRoutes();
  const show = $<HTMLSelectElement>('filter').value;
  const order = $<HTMLSelectElement>('sort').value;
  const list = all.filter((r) => show === 'all' || r.sport === show);
  if (order !== 'new') list.sort((a, b) => (a.route.distance - b.route.distance) * (order === 'short' ? 1 : -1));
  $('saved-tools').hidden = all.length < 2;
  const items = list.map((saved) => {
    const li = document.createElement('li');
    const date = new Date(saved.savedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    const actions = document.createElement('div');
    actions.className = 'actions';
    actions.append(
      button('Rename', () => void rename(saved.id, saved.name), `Rename ${saved.name}`),
      button('Delete', () => remove(saved.id, saved.name), `Delete ${saved.name}`),
    );
    li.append(card(saved.route, saved.name, `${saved.sport === 'run' ? 'Run' : 'Bike'}, ${km(saved.route.distance)}, ${climb(saved.route)}, ${date}`, false, () => {
      sport = saved.sport;
      say('');
      open(saved);
    }), actions);
    return li;
  });
  if (!items.length) items.push(Object.assign(document.createElement('li'), { textContent: all.length ? 'No routes of this kind.' : 'No saved routes yet. Plan one and tap Save.' }));
  $('saved-list').replaceChildren(...items);

  const addresses = loadAddresses();
  $('address-list').replaceChildren(...addresses.map((a) => {
    const li = document.createElement('li');
    const text = document.createElement('span');
    text.append(Object.assign(document.createElement('strong'), { textContent: a.name }), Object.assign(document.createElement('small'), { textContent: a.full }));
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: a.isStart });
    box.onchange = () => { storeAddresses(loadAddresses().map((b) => ({ ...b, isStart: b.id === a.id && box.checked }))); renderSaved(); };
    const label = document.createElement('label');
    label.append(box, ' Always start here');
    li.append(text, label, button('Delete', () => {
      if (!confirm(`Delete "${a.name}"?`)) return;
      storeAddresses(loadAddresses().filter((b) => b.id !== a.id));
      renderSaved();
    }, `Delete ${a.name}`));
    return li;
  }));
}
$('filter').onchange = $('sort').onchange = renderSaved;

$('save').onclick = async () => {
  if (!current) return;
  const mine = current;
  const name = await askName('Save this route', mine.name);
  if (!name) return;
  const saved: Saved = { id: crypto.randomUUID(), name, sport, route: mine.route, savedAt: new Date().toISOString() };
  if (!storeRoutes([saved, ...loadRoutes()])) return say('This browser has no room to save the route. Download the GPX file instead.', true);
  keepData();
  mine.name = name;
  if (mode === 'saved') mine.id = saved.id;
  render();
  if (mode === 'saved') renderSaved();
  say('Saved. You can find it under Saved.');
};

$<HTMLInputElement>('import').onchange = async (event) => {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  try {
    if (file.size > 10 * 1024 * 1024) throw new Error('This file is larger than 10 MB.');
    const text = await file.text();
    if (isBackup(text)) report(await receive(text));
    else {
      const imported = fromGpx(text);
      open(imported);
      say(`Imported "${imported.name}". Check that Run or Bike is right, then save it or send it on.`);
    }
  } catch (error) { fail(error); }
  input.value = '';
};

// ---------- To another device ----------

const count = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** Adds routes and addresses from another device, and tells what happened. */
async function receive(text: string): Promise<string> {
  const { routes, addresses, broken } = unpack(await lengthen(text));
  const r = merge(loadRoutes(), routes);
  const mine = loadAddresses();
  const hasStart = mine.some((a) => a.isStart);
  const a = merge(mine, addresses.map((x) => ({ ...x, isStart: x.isStart && !hasStart })));
  r.all.sort((x, y) => y.savedAt.localeCompare(x.savedAt));
  const noRoom = new Error('This browser has no room to save these routes.');
  if (r.added && !storeRoutes(r.all)) throw noRoom;
  if (a.added && !storeAddresses(a.all)) throw noRoom;
  addresses.forEach((x) => remember(x.at, x.name));
  if (r.added || a.added) keepData();
  const known = routes.length - r.added;
  return [
    `${count(r.added, 'route')}${a.added ? ` and ${count(a.added, 'address', 'addresses')}` : ''} added.`,
    known ? `${count(known, 'route was', 'routes were')} already here.` : '',
    broken ? `${count(broken, 'item')} could not be read.` : '',
  ].filter(Boolean).join(' ');
}

function report(result: string) {
  renderSaved();
  dialog('Your routes', p(result));
}

$('send').onclick = () => {
  const routes = loadRoutes();
  const addresses = loadAddresses();
  if (!routes.length && !addresses.length) return dialog('Send my routes', p('There is nothing to send yet. Save a route first.'));
  const withAddresses = Object.assign(document.createElement('input'), { type: 'checkbox', checked: !routes.length });
  const label = document.createElement('label');
  label.append(withAddresses, ` Also send ${count(addresses.length, 'saved address', 'saved addresses')}`);
  const text = () => pack(routes, withAddresses.checked ? addresses : []);
  // Made in advance, because browsers only open mail or copy right after a tap.
  let short = '';
  const prepare = async () => {
    mail.disabled = copy.disabled = true;
    const full = text();
    const made = await shorten(full).catch(() => full);
    if (full !== text()) return; // The box was ticked in the meantime.
    short = made;
    mail.disabled = copy.disabled = false;
  };
  withAddresses.onchange = () => void prepare();
  // Browsers do not let every kind of file be shared. Plain text always works, also in mail.
  const file = () => new File([text()], `detourist-routes-${new Date().toISOString().slice(0, 10)}.txt`, { type: 'text/plain' });
  const note = p('');
  note.setAttribute('role', 'status');
  const share = button('Share as .txt file', async () => {
    try { await navigator.share({ files: [file()], title: 'My Detourist routes' }); }
    catch (error) { if ((error as Error).name !== 'AbortError') note.textContent = 'Sharing did not work here. Download the file and attach it to a mail.'; }
  });
  const mail = button('Mail as text', () => {
    const intro = 'My Detourist routes. On the other device, open Detourist, go to Saved, tap "Paste routes" and paste this whole mail.';
    // Too much text makes some mail apps refuse the mail, computers sooner than phones.
    const fits = short.length < (matchMedia('(pointer: coarse)').matches ? 60_000 : 8_000);
    if (!fits) navigator.clipboard.writeText(short).catch(() => { note.textContent = 'These routes are too long for this mail, and copying did not work here. Use the .txt file instead.'; });
    const body = `${intro}\r\n\r\n${fits ? short : '(Paste the copied text here.)'}\r\n`;
    const href = `mailto:?subject=${encodeURIComponent('My Detourist routes')}&body=${encodeURIComponent(body)}`;
    Object.assign(document.createElement('a'), { href }).click();
    note.textContent = fits
      ? 'Your mail app should open now. If it does not, use "Copy as text".'
      : 'These routes are too long to fill in for you. They are copied, so paste them in the mail that opens.';
  });
  const save = button('Download .txt file', () => { downloadFile(file()); note.textContent = 'Downloaded. Attach the file to a mail to yourself.'; });
  const copy = button('Copy as text', async () => {
    try { await navigator.clipboard.writeText(short); note.textContent = 'Copied. Paste it in a mail, then use "Paste routes" on the other device.'; }
    catch { note.textContent = 'Copying did not work here. Download the file instead.'; }
  });
  const canShare = !!navigator.canShare?.({ files: [file()] });
  mail.className = 'primary';
  void prepare();
  dialog('Send my routes',
    p(`${count(routes.length, 'route')} to send. On the other device, open Detourist, go to Saved and paste the text or open the file.`),
    ...(addresses.length ? [label] : []),
    p('Routes and addresses can show where you live, so only send them to people you trust.'),
    mail, copy, ...(canShare ? [share] : []), save, note);
};

$('paste').onclick = () => {
  const area = Object.assign(document.createElement('textarea'), { placeholder: 'Paste the copied text here' });
  area.setAttribute('aria-label', 'Copied routes');
  const note = p('');
  note.setAttribute('role', 'alert');
  const add = button('Add routes', async () => {
    try { report(await receive(area.value)); } catch (error) { note.textContent = (error as Error).message; }
  });
  add.className = 'primary';
  dialog('Paste routes', p('Paste the text from the mail, or the text you copied on the other device. The whole mail is fine too.'), area, add, note);
  area.focus();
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
  const file = `${current.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') || 'route'}.gpx`;
  downloadFile(new File([toGpx(current.name, current.route)], file, { type: 'application/gpx+xml' }));
}
function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  Object.assign(document.createElement('a'), { href: url, download: file.name }).click();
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
  startNavigation(current.route, () => { setActive(null); render(); reveal(current?.route.coords ?? []); });
};

// ---------- App version ----------

$('version').textContent = `Version ${RELEASE.version}`;
async function checkVersion() {
  if (!RELEASE.built) return; // Not published, so there is nothing to compare with.
  try {
    const newer = await newerVersion();
    $('version-state').textContent = newer ? `Version ${newer} is ready.` : 'This is the newest version.';
    $('refresh').classList.toggle('primary', !!newer);
    $('refresh').textContent = newer ? 'Update' : 'Refresh';
  } catch { $('version-state').textContent = 'Could not check for a newer version.'; }
}
$('refresh').onclick = async () => {
  if (current && !current.id && !confirm('The route on the map is not saved and will be gone. Refresh anyway?')) return;
  const button = $<HTMLButtonElement>('refresh');
  button.disabled = true;
  $('version-state').textContent = 'Refreshing...';
  // Only reload when the site answers, because the app does not open without a connection.
  try { await refresh(); } catch { $('version-state').textContent = 'No connection. Try again later.'; button.disabled = false; }
};
// An app on a home screen can stay open for days, so also check when it comes back.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void checkVersion(); });
void checkVersion();

$<HTMLInputElement>('km').value = String(PRESETS[sport][1]);
for (const a of loadAddresses()) remember(a.at, a.name);
render();

const active = getActive();
if (active) {
  sport = active.sport;
  mode = 'saved';
  open(active);
  renderSaved();
  say('Your route is still here. Start navigation to carry on where you are.');
} else applyDefaultStart();
