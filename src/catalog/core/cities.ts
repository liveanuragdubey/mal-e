// The city list with climate zones, search over names and old names, and the nearest city to a point.
import type { City } from '../../domain/types';
import { normalize } from './search';
import raw from './cities.json';

export type CatalogCity = City & { aka?: string[] };
export const CITIES: readonly CatalogCity[] = raw as CatalogCity[];

const keys = CITIES.map((c) => ({ c, names: [c.name, ...(c.aka ?? [])].map(normalize), state: normalize(c.state) }));

/** Cities whose name or old name matches: exact first, then prefix, then word prefix, then state. At most `limit`. */
export function searchCities(q: string, limit = 10): CatalogCity[] {
  const n = normalize(q);
  if (!n) return [];
  const scored: { c: CatalogCity; s: number; i: number }[] = [];
  keys.forEach(({ c, names, state }, i) => {
    let s = 0;
    for (const k of names) {
      if (k === n) s = Math.max(s, 4);
      else if (k.startsWith(n)) s = Math.max(s, 3);
      else if (k.includes(' ' + n) || k.includes(n) && n.length >= 3) s = Math.max(s, 2);
    }
    if (!s && n.length >= 3 && state.startsWith(n)) s = 1;
    if (s) scored.push({ c, s, i });
  });
  scored.sort((a, b) => b.s - a.s || a.i - b.i);
  return scored.slice(0, limit).map((x) => x.c);
}

/** Great-circle distance in km. */
export function distanceKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const r = Math.PI / 180;
  const dLat = (lat2 - lat1) * r, dLng = (lng2 - lng1) * r;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(a));
}

/** The listed city closest to a point. */
export function nearestCity(lat: number, lng: number): CatalogCity {
  let best = CITIES[0]!;
  let bestD = Infinity;
  for (const c of CITIES) {
    const d = distanceKm(lat, lng, c.lat, c.lng);
    if (d < bestD) { bestD = d; best = c; }
  }
  return best;
}
