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
  /** The line between each pair of stops. Only when asked for. */
  legs?: Pt[][];
}

export interface Preferences {
  avoidHills: boolean;
  avoidUnpaved: boolean;
}

export interface RouteOptions {
  noUTurns?: boolean;
  /** Lets the router use any road within this many metres of the stops in between. */
  radius?: number;
  /** Also return every stretch between two stops separately. */
  legs?: boolean;
}

export type RouteFn = (stops: Pt[], opts?: RouteOptions) => Promise<Route>;
