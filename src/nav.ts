import type { Marker } from 'maplibre-gl';
import { bearing, cumulative, destination, resample } from './lib/geo.ts';
import { Heading, Navigator } from './lib/navigation.ts';
import type { Pt, Route } from './lib/types.ts';
import { map, pin, show } from './map.ts';

const $ = (id: string) => document.getElementById(id)!;
const metres = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.max(0, Math.round(m / 10) * 10)} m`);

/** Follows the route with the device's location. The location never leaves the device. */
export function startNavigation(route: Route, onStop: () => void) {
  const nav = new Navigator(route);
  const heading = new Heading();
  const cum = cumulative(route.coords);
  const total = cum.at(-1)!;
  // `?simulate` walks the route by itself, to try navigation from a desk.
  const simulate = new URLSearchParams(location.search).has('simulate');
  let me: Marker | undefined;
  let lock: WakeLockSentinel | undefined;
  let watch = 0;
  let timer = 0;
  let running = true;
  /** Off while the user looks around on the map, so it does not jump back under their finger. */
  let following = true;
  /** Up on the screen: the way you move, or until you move the way the route goes. */
  let forward = 0;
  // You are a bit below the middle, to see more of what is ahead.
  const ahead = (at: Pt) => ({ center: at, bearing: forward, offset: [0, innerHeight * 0.12] as [number, number] });
  const recenter = $('recenter');
  const planning = recenter.onclick;
  const lookAround = () => { if (me) { following = false; recenter.hidden = false; } };
  map.on('dragstart', lookAround);
  recenter.hidden = true;
  recenter.onclick = () => {
    following = true;
    recenter.hidden = true;
    const { lng, lat } = me!.getLngLat();
    map.easeTo({ ...ahead([lng, lat]), zoom: Math.max(16, map.getZoom()), duration: 600 });
  };

  // The map turns by itself, so zooming with two fingers should not turn it too.
  map.touchZoomRotate.disableRotation();
  map.dragRotate.disable();

  document.body.classList.add('navigating');
  $('nav').hidden = false;
  $('nav').classList.remove('off');
  $('nav-distance').textContent = '';
  $('nav-text').textContent = 'Waiting for your location...';
  $('nav-left').textContent = metres(total);
  $('nav-note').textContent = 'Watch the traffic, not the screen.';

  const keepAwake = async () => {
    if (!running || document.visibilityState !== 'visible') return;
    try { lock = await navigator.wakeLock.request('screen'); if (!running) void lock.release(); }
    catch { $('nav-note').textContent = 'Your screen may switch off. Navigation pauses when it does.'; }
  };

  const update = (at: Pt, accuracy: number, course?: number | null, speed?: number | null) => {
    const s = nav.update(at, accuracy, Date.now());
    const moving = heading.update(at, accuracy, course, speed);
    if (moving !== null) forward = moving;
    else {
      const next = route.coords.find((_, i) => cum[i] > s.along + 20);
      if (next) forward = bearing(s.off < 40 ? at : s.back, next);
    }
    // Jump in on the first fix, then follow at whatever zoom the user picks.
    if (me) {
      me.setLngLat(at);
      // Let a zoom or the way back finish first. The next position catches up.
      if (following && !map.isMoving()) map.easeTo({ ...ahead(at), duration: 400 });
    }
    else { me = pin(at, 'me', 'You are here'); map.easeTo({ ...ahead(at), zoom: 16, duration: 0 }); }
    $('nav').classList.toggle('off', s.offRoute);
    void show('back', s.offRoute ? [[at, s.back]] : []);
    $('nav-left').textContent = metres(s.left);
    if (s.finished) { $('nav-distance').textContent = ''; $('nav-text').textContent = 'You made it. Nice detour!'; }
    else if (s.offRoute) { $('nav-distance').textContent = metres(s.off); $('nav-text').textContent = 'Off route. Follow the dashed line back.'; }
    else if (s.next) { $('nav-distance').textContent = metres(s.next.in); $('nav-text').textContent = s.next.text; }
    else { $('nav-distance').textContent = ''; $('nav-text').textContent = 'Follow the yellow line.'; }
  };

  if (simulate) {
    const track = resample(route.coords, 15);
    let i = 0;
    timer = window.setInterval(() => {
      const p = track[Math.min(i++, track.length - 1)];
      // Wander off for a while, to show what that looks like.
      update(i > 40 && i < 70 ? destination(p, 45, 120) : p, 5);
    }, 500);
  } else {
    watch = navigator.geolocation.watchPosition(
      ({ coords }) => update([coords.longitude, coords.latitude], coords.accuracy, coords.heading, coords.speed),
      (error) => {
        $('nav-text').textContent = error.code === error.PERMISSION_DENIED
          ? 'Allow location for this site in your browser, then start again.'
          : 'No location signal. Still trying...';
      },
      { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 },
    );
  }
  document.addEventListener('visibilitychange', keepAwake);
  void keepAwake();

  $('nav-stop').onclick = () => {
    running = false;
    clearInterval(timer);
    navigator.geolocation.clearWatch(watch);
    document.removeEventListener('visibilitychange', keepAwake);
    void lock?.release();
    me?.remove();
    map.off('dragstart', lookAround);
    map.touchZoomRotate.enableRotation();
    map.dragRotate.enable();
    recenter.hidden = true;
    recenter.onclick = planning;
    void show('back', []);
    document.body.classList.remove('navigating');
    $('nav').hidden = true;
    onStop();
  };
}
