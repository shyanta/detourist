/** [longitude, latitude], the order GeoJSON and MapLibre use. */
export type Pt = [number, number];
export type Sport = 'run' | 'bike';

export interface Maneuver {
  text: string;
  /** Metres from the start of the route. */
  at: number;
}

export interface Route {
  coords: Pt[];
  /** Points the route was planned through, start and finish included. */
  stops: Pt[];
  distance: number;
  /** Evenly spaced heights in metres. Empty when unknown. */
  elevation: number[];
  maneuvers: Maneuver[];
}

export interface Preferences {
  avoidHills: boolean;
  avoidUnpaved: boolean;
}

export type RouteFn = (stops: Pt[], opts?: { noUTurns?: boolean }) => Promise<Route>;
