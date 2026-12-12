// Small rules about spaces that several screens share.
import type { Space } from './types';

/**
 * The openness a new space starts with, by its kind. A flat's balcony has another flat's slab above
 * it, so it starts as covered; a terrace is open to the sky.
 */
export function defaultOpenness(kind: Space['kind']): Space['openness'] {
  if (kind === 'window') return 'window';
  if (kind === 'room') return 'inside';
  if (kind === 'terrace') return 'open';
  return 'covered';
}

const LAST_SPACE = 'mal-e:last-space';

/** Remembers the space the person last chose for a plant, for this visit only, so the next add starts there. */
export function rememberSpace(id: string | null): void {
  try {
    if (id) sessionStorage.setItem(LAST_SPACE, id);
    else sessionStorage.removeItem(LAST_SPACE);
  } catch {
    // Private mode or no storage: nothing is remembered.
  }
}

/** The space remembered by `rememberSpace`, or null. Callers check that it still exists. */
export function rememberedSpace(): string | null {
  try {
    return sessionStorage.getItem(LAST_SPACE);
  } catch {
    return null;
  }
}
