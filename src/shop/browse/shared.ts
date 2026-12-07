// Small pieces the Shop screens and the listing card share: labels, the query, search and links.
import { CITIES, getPlant, normalize } from '../../catalog/core';
import type { Query } from '../../data/core/store';
import type { Listing } from '../../domain/types';
import { refParam, type Ref } from './docs';

export type Category = Listing['category'];

export const CATEGORIES: { value: Category; label: string }[] = [
  { value: 'plant', label: 'Plants' },
  { value: 'pot', label: 'Pots' },
  { value: 'soil', label: 'Soil' },
  { value: 'fertiliser', label: 'Fertiliser' },
  { value: 'tool', label: 'Tools' },
  { value: 'seed', label: 'Seeds' },
  { value: 'other', label: 'Other' },
];

export function isCategory(v: string | null): v is Category {
  return CATEGORIES.some((c) => c.value === v);
}

export const FULFIL_TEXT: Record<Listing['fulfil'], string> = {
  pickup: 'Pickup only',
  delivery: 'Delivery only',
  both: 'Pickup or delivery',
};

export const UNAVAILABLE = 'No longer available';

/** The Shop query, exactly as tests-rules/QUERIES.md lists it: city, then category, after status. */
export function shopQuery(cityId: string | null, category: Category | null): Query {
  const where: Query['where'] = [
    ['hidden', '==', false],
    ['status', '==', 'active'],
  ];
  if (cityId) where.push(['cityId', '==', cityId]);
  if (category) where.push(['category', '==', category]);
  return { where, orderBy: ['createdAt', 'desc'] };
}

/** A listing a buyer can act on: active and not hidden. */
export function isAvailable(l: Listing | null | undefined): l is Listing {
  return !!l && l.status === 'active' && l.hidden === false;
}

/** The words a listing is found by: its title and its linked plant's names. */
export function searchText(l: Listing): string {
  const parts = [l.title];
  const p = l.catalogId ? getPlant(l.catalogId) : null;
  if (p) parts.push(p.english, p.hindi, p.botanical, ...(p.hinglish ?? []), ...(p.aliases ?? []));
  return normalize(parts.filter(Boolean).join(' '));
}

/** Listings whose title or linked plant's names hold every word of the search. */
export function searchListings(rows: Listing[], q: string): Listing[] {
  const words = normalize(q).split(' ').filter(Boolean);
  if (words.length === 0) return rows;
  return rows.filter((l) => {
    const text = searchText(l);
    return words.every((w) => text.includes(w));
  });
}

export function cityName(cityId: string): string {
  return CITIES.find((c) => c.id === cityId)?.name ?? cityId;
}

/** A path that keeps `?demo=1` while the demo is on, joined with `&` when the path has a query already. */
export function demoPath(path: string, demo: boolean): string {
  return demo ? `${path}${path.includes('?') ? '&' : '?'}demo=1` : path;
}

/** The listing page's address, with `?ref=<postId>.<by>` when the card was opened from a post. */
export function listingPath(listingId: string, via: Ref | null | undefined, demo: boolean): string {
  const base = `/shop/${encodeURIComponent(listingId)}`;
  return demoPath(via ? `${base}?ref=${encodeURIComponent(refParam(via))}` : base, demo);
}
