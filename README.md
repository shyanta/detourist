# Detourist

Plan running and cycling routes that are exactly as long as you want, anywhere in the world.
Pick a start, a different finish if you like, and a distance. **Proof of concept, not production-ready.**

Try it: https://shyanta.github.io/detourist/

## Run it

```bash
pnpm install --ignore-scripts
```

```bash
pnpm dev
```

Add `?simulate` to the address to try navigation from your desk, including going off route.

| Command | Does |
|---|---|
| `pnpm test` | Unit tests, no network |
| `pnpm try:more` | Asks for more routes three times on real roads |
| `node test/live-shapes.ts out.svg heart:8` | Draws shapes on real streets to look at |
| `pnpm try:generator` | Real routes in four places (`--all` for eight) |
| `pnpm build` | Type check and production build in `dist`, which is published from the `gh-pages` branch |

Before publishing, raise `version` in `package.json` ([semver](https://semver.org)): the last number for a fix, the middle one for something new. The app shows it at the bottom of the panel, and offers an update when the site has a newer build.

## What it does

- **Distance:** loops or start-to-finish, three options within 5% (or 300 m), and three more as often as you like
- **Shape:** a heart, star, cat, eggplant and more, or a short text, laid over real streets, within about 10% of the distance
- **Other devices:** mail your saved routes as text, or send them as a file, and open or paste them on your phone or laptop
- **Recenter:** after moving the map, one tap shows the whole route again, or your position while navigating
- **On a phone:** the panel opens full screen, the map comes back when a route is found, and swiping sideways changes tabs
- **Draw:** tap, drag, insert, remove, undo
- **Navigate:** the map turns with you so forward is up, turn instructions, distance left, off-route alert
- **Import and export:** GPX in and out, Google Maps links, steps for Strava
- **Saved:** routes and addresses, kept in this browser (localStorage). One address can be your default start.

## How it works

| Need | Service | Key |
|---|---|---|
| Map | OpenFreeMap (OpenStreetMap data) with MapLibre | None |
| Routes | Public Valhalla server by FOSSGIS | None |
| Address search | Photon by Komoot | None |

There is no server of our own. The generator is in `src/lib/generator.ts`: it places stops on a circle (loop) or
an ellipse (different finish), routes through them, and resizes the shape until the distance fits.

**Privacy:** route points and searches go to the services above, including your location if you choose it as the start. Your live location during navigation stays on
your device. Google receives route points only when you open a Google Maps link.

## Shortcuts to fix before other people use it

- The routing server is a shared demo: about one request per second, 10 points per request, no guarantees.
  Finding routes took 5 to 30 seconds. Its maintainers ask to be told about apps published to end users.
  Production needs our own routing server.
- No accounts or sync. Clearing the browser deletes the saved routes.
- Navigation pauses when the screen locks. No offline mode, no voice.
- Road works and temporary closures are not considered, by choice.
- Google Maps may choose other roads between the stops.
- Real GPS, real phones and other browsers have not been tested.
