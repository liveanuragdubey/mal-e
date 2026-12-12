// Small pieces both garden screens use.
import { getPlant, guidePlant } from '../catalog/core';
import type { PlantEntry, Zone } from '../domain/types';

export const DEFAULT_ZONE: Zone = 'north-plains';

/** A path that keeps `?demo=1` while the demo is on (the same rule as the shell's withDemo). */
export function demoPath(path: string, demo: boolean): string {
  return demo ? `${path}${path.includes('?') ? '&' : '?'}demo=1` : path;
}

/** Nickname, catalogue name or custom name, with the Hindi name and botanical name when known. */
export function namesOf(entry: PlantEntry): { name: string; hindi?: string; botanical?: string; english?: string } {
  // A plant outside the catalogue that Photo help named has its botanical and Hindi names in its own guide.
  const p = entry.catalogId ? getPlant(entry.catalogId) : entry.guide ? guidePlant(entry) : null;
  const name = entry.nickname || p?.english || entry.customName || 'Your plant';
  return { name, hindi: p?.hindi || undefined, botanical: p?.botanical || undefined, english: entry.nickname ? p?.english || entry.customName : undefined };
}

export const BOUGHT_TOAST = 'Welcome home. Its care now shows on Today.';
export const GONE_KIND = 'It happens to everyone. Thanks for telling us; it helps the next one.';
