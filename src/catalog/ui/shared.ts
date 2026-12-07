// Small pure pieces the Plants tab screens share: labels, filters, the search script and the add timer.
import { allPlants, getPlant, isStub, NAMES, type AnyPlant, type CatalogPlant, type PlantGroup } from '../core';
import type { LightClass, Ms } from '../../domain/types';

/** A path that keeps `?demo=1` while the demo is on (the same rule as the shell's withDemo). */
export function demoPath(path: string, demo: boolean): string {
  return demo ? `${path}${path.includes('?') ? '&' : '?'}demo=1` : path;
}

export const GROUP_LABELS: Record<PlantGroup, string> = {
  foliage: 'Foliage',
  flowering: 'Flowering',
  edible: 'Edible',
  balcony: 'Balcony',
  indoor: 'Indoor',
};
export const GROUP_ORDER: PlantGroup[] = ['foliage', 'flowering', 'edible', 'balcony', 'indoor'];

export const LIGHT_LABELS: Record<LightClass, string> = {
  'full-sun': 'Full sun',
  'part-sun': 'Part sun',
  'bright-indirect': 'Bright indirect',
  low: 'Low light',
};
export const LIGHT_ORDER: LightClass[] = ['full-sun', 'part-sun', 'bright-indirect', 'low'];

export const EASE_LABELS: Record<1 | 2 | 3, string> = { 1: 'Hard to kill', 2: 'Needs some attention', 3: 'Fussy' };
export const TOX_LABELS = { toxic: 'Toxic', caution: 'Keep out of reach', 'no-known': 'No known toxicity' } as const;
export const WHERE_LABELS = { indoor: 'Indoors', balcony: 'Balcony', terrace: 'Terrace' } as const;

/** The types "Add it for now" offers; the value is the customGroup the care engine reads. */
export const CUSTOM_TYPES: { value: string; label: string }[] = [
  { value: 'indoor', label: 'Indoor foliage' },
  { value: 'flowering', label: 'Flowering' },
  { value: 'herb', label: 'Herb or vegetable' },
  { value: 'succulent', label: 'Succulent' },
  { value: 'fruit', label: 'Fruit' },
];

export type FilterKey = 'easy' | 'pets' | 'flowers' | 'edible';
export const FILTER_LABELS: Record<FilterKey, string> = { easy: 'Easy', pets: 'Pet caution', flowers: 'Flowers', edible: 'Edible' };
export const FILTER_ORDER: FilterKey[] = ['easy', 'pets', 'flowers', 'edible'];

export type Browse = { group: PlantGroup | null; light: LightClass | null; filters: FilterKey[] };

const EDIBLE_KINDS = new Set(['herb', 'vegetable', 'fruit']);

/** Every plant the tab can show: the 200 listed (stubs included) in list order, then admin extras. */
export function browseList(): AnyPlant[] {
  const out: AnyPlant[] = [];
  const seen = new Set<string>();
  for (const n of NAMES) {
    const p = getPlant(n.id);
    if (p) {
      out.push(p);
      seen.add(p.id);
    }
  }
  for (const p of allPlants()) if (!seen.has(p.id)) out.push(p);
  return out;
}

/** True when a plant with data matches one filter. */
export function matchesFilter(p: CatalogPlant, f: FilterKey): boolean {
  switch (f) {
    case 'easy':
      return p.easy === 1;
    case 'pets':
      return p.toxicity.pets === 'toxic' || p.toxicity.pets === 'caution';
    case 'flowers':
      return p.maturity.flowers === true;
    case 'edible':
      return p.group === 'edible' || EDIBLE_KINDS.has(p.kind);
  }
}

export function matchesLight(p: CatalogPlant, cls: LightClass): boolean {
  return p.light.need === cls || p.light.ok.includes(cls);
}

/** The plants a browse state lists. A light or data filter leaves out stubs, which have no data to match. */
export function applyBrowse(list: readonly AnyPlant[], b: Browse): AnyPlant[] {
  return list.filter((p) => {
    if (b.group && p.group !== b.group) return false;
    if (!b.light && b.filters.length === 0) return true;
    if (isStub(p)) return false;
    if (b.light && !matchesLight(p, b.light)) return false;
    return b.filters.every((f) => matchesFilter(p, f));
  });
}

/** Counts per group under the light and data filters (the group itself not applied). */
export function groupCounts(list: readonly AnyPlant[], b: Browse): Record<PlantGroup, number> {
  const out: Record<PlantGroup, number> = { foliage: 0, flowering: 0, edible: 0, balcony: 0, indoor: 0 };
  for (const p of applyBrowse(list, { ...b, group: null })) if (p.group in out) out[p.group]++;
  return out;
}

const DEVANAGARI = /[ऀ-ॿ]/;
export function scriptOf(q: string): 'latin' | 'devanagari' {
  return DEVANAGARI.test(q) ? 'devanagari' : 'latin';
}

/* ---------- the add timer: ms from opening the Plants tab to an add ---------- */

const OPENED_KEY = 'mal-e-plants-opened';
let openedAt: Ms | null = null;

function readStored(): Ms | null {
  try {
    const v = typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(OPENED_KEY);
    const n = v === null ? NaN : Number(v);
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

/** The Plants tab (or a plant page reached from Photo help) opened now. */
export function markPlantsOpened(now: Ms): void {
  openedAt = now;
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(OPENED_KEY, String(now));
  } catch {
    // private mode: the in-memory value still works for this page
  }
}

/** Marks only when nothing is marked yet (a plant page opened straight from a link). */
export function markIfUnmarked(now: Ms): void {
  if (openedAt === null && readStored() === null) markPlantsOpened(now);
}

export function msSincePlants(now: Ms): number {
  const at = openedAt ?? readStored();
  return at === null ? 0 : Math.max(0, Math.round(now - at));
}

/* ---------- the way back: the Plants list address, search text and filters included ---------- */

const LIST_KEY = 'mal-e-plants-list';
let listSearch: string | null = null;

/** The Plants tab keeps its search and filters in the address; this remembers that address for Back. */
export function rememberPlantsList(search: string): void {
  const p = new URLSearchParams(search);
  p.delete('demo');
  listSearch = p.toString();
  try {
    if (typeof sessionStorage !== 'undefined') sessionStorage.setItem(LIST_KEY, listSearch);
  } catch {
    // private mode: the in-memory value still works for this page
  }
}

/** `/plants` with the last search text and filters, so Back and a reload both bring them back. */
export function plantsListPath(demo: boolean): string {
  let s = listSearch;
  if (s === null) {
    try {
      s = typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(LIST_KEY);
    } catch {
      s = null;
    }
  }
  return demoPath(s ? `/plants?${s}` : '/plants', demo);
}

/** The state a Plants list link carries, so the plant page knows the list is one step back. */
export const FROM_LIST_STATE = { back: 'plants' } as const;
export function cameFromList(state: unknown): boolean {
  return typeof state === 'object' && state !== null && (state as { back?: unknown }).back === 'plants';
}

/** Tests: forget the add timer mark and the remembered list address. */
export function __resetTimerForTest(): void {
  openedAt = null;
  listSearch = null;
  try {
    sessionStorage.removeItem(OPENED_KEY);
    sessionStorage.removeItem(LIST_KEY);
  } catch {
    // nothing to do
  }
}

export type OpenedFrom = 'search' | 'browse' | 'photo';
export function fromParam(v: string | null): OpenedFrom | null {
  return v === 'search' || v === 'browse' || v === 'photo' ? v : null;
}
