/** The address fields we use from Photon. */
export interface Address { name?: string; street?: string; housenumber?: string; city?: string; county?: string; country?: string }

/** Short enough for a route name: a place's own name, or street, number and city. */
export function shortAddress(a: Address): string {
  if (a.name) return a.name; // A shop or station is best known by its name.
  const street = [a.street, a.housenumber].filter(Boolean).join(' ');
  return [street, a.city ?? a.county].filter(Boolean).join(', ') || 'Unnamed place';
}

export function fullAddress(a: Address): string {
  const street = [a.street, a.housenumber].filter(Boolean).join(' ');
  return [...new Set([a.name, street, a.city ?? a.county, a.country].filter(Boolean))].join(', ');
}

/** "Home to Work, 12.3 km", or "Home loop, 5.0 km" when the route ends where it starts. */
export function routeName(start: string, finish: string | null, metres: number): string {
  const km = `${(metres / 1000).toFixed(1)} km`;
  return finish === null ? `${start} loop, ${km}` : `${start} to ${finish}, ${km}`;
}
