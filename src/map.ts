import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import type { Pt } from './lib/types.ts';

// Vite moves files around, so MapLibre has to be told where its worker is.
maplibregl.setWorkerUrl(workerUrl);

export const map = new maplibregl.Map({
  container: 'map',
  style: 'https://tiles.openfreemap.org/styles/liberty',
  center: [5.12, 52.09],
  zoom: 11,
  attributionControl: { compact: true },
});
map.addControl(new maplibregl.NavigationControl({ visualizePitch: false }), 'top-right');

const line = (coords: Pt[], index = 0) => ({ type: 'Feature' as const, properties: { index }, geometry: { type: 'LineString' as const, coordinates: coords } });
const many = (lines: Pt[][]) => ({ type: 'FeatureCollection' as const, features: lines.filter((l) => l.length > 1).map(line) });

export const ready = new Promise<void>((resolve) => {
  map.on('load', () => {
    for (const id of ['others', 'route', 'back']) map.addSource(id, { type: 'geojson', data: many([]) });
    const layout = { 'line-cap': 'round' as const, 'line-join': 'round' as const };
    map.addLayer({ id: 'others', type: 'line', source: 'others', layout, paint: { 'line-color': '#5b5e63', 'line-width': 4, 'line-opacity': 0.55 } });
    map.addLayer({ id: 'route-case', type: 'line', source: 'route', layout, paint: { 'line-color': '#17181a', 'line-width': 10 } });
    map.addLayer({ id: 'route', type: 'line', source: 'route', layout, paint: { 'line-color': '#ffcc00', 'line-width': 5 } });
    map.addLayer({
      id: 'arrows', type: 'symbol', source: 'route',
      layout: { 'symbol-placement': 'line', 'symbol-spacing': 90, 'text-field': '›', 'text-font': ['Noto Sans Bold'], 'text-size': 26, 'text-keep-upright': false, 'text-allow-overlap': true, 'text-ignore-placement': true },
      paint: { 'text-color': '#17181a', 'text-halo-color': '#ffcc00', 'text-halo-width': 1 },
    });
    map.addLayer({ id: 'back', type: 'line', source: 'back', paint: { 'line-color': '#b3261e', 'line-width': 4, 'line-dasharray': [1.5, 1.5] } });
    resolve();
  });
});

export async function show(id: 'others' | 'route' | 'back', lines: Pt[][]) {
  await ready;
  (map.getSource(id) as maplibregl.GeoJSONSource).setData(many(lines));
}

export function fit(coords: Pt[]) {
  if (!coords.length) return;
  const box = new maplibregl.LngLatBounds(coords[0], coords[0]);
  coords.forEach((c) => box.extend(c));
  const phone = innerWidth <= 760;
  map.fitBounds(box, { padding: phone ? { top: 40, bottom: innerHeight * 0.58 + 20, left: 40, right: 50 } : { top: 60, bottom: 60, left: 430, right: 60 }, maxZoom: 16 });
}

export function pin(at: Pt, kind: 'start' | 'finish' | 'via' | 'me', label: string, handlers: { drag?: (p: Pt) => void; tap?: () => void } = {}) {
  const el = document.createElement('div');
  el.className = kind === 'me' ? 'me' : `pin ${kind}`;
  if (kind === 'start') el.textContent = 'A';
  if (kind === 'finish') el.textContent = 'B';
  const marker = new maplibregl.Marker({ element: el, draggable: !!handlers.drag }).setLngLat(at).addTo(map);
  el.setAttribute('aria-label', label);
  let dragged = false;
  marker.on('dragstart', () => { dragged = true; });
  marker.on('dragend', () => {
    const { lng, lat } = marker.getLngLat();
    handlers.drag?.([lng, lat]);
    setTimeout(() => { dragged = false; });
  });
  el.addEventListener('click', (event) => { event.stopPropagation(); if (!dragged) handlers.tap?.(); });
  return marker;
}
