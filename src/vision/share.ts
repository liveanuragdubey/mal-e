// Grows the catalogue from Photo help (owner, 12 Dec 2026: "the organic way to grow the catalogue"). When
// the person confirms a plant the catalogue does not hold, the plant built from the answer's record is
// written to catalogExtra, where every member's app picks it up, and merged into this phone's catalogue
// at once. A plant that is already there (the same id or botanical name) is used as it is: the first
// record stays, and the rules let no member overwrite one.
import { allPlants, getPlant, registerExtra, validatePlant, type CatalogPlant } from '../catalog/core';
import { paths } from '../data/core/paths';
import type { Store } from '../data/core/store';
import type { Ms } from '../domain/types';

export type ShareServices = { store: Store; uid: string | null; clock: { now(): Ms } };

const key = (v: string) => v.toLowerCase().replace(/[^a-z]/g, '');

/** The catalogue plant that is already this one: the same id, or the same botanical name. */
export function knownPlantId(plant: Pick<CatalogPlant, 'id' | 'botanical'>): string | null {
  const byId = getPlant(plant.id);
  if (byId) return byId.id;
  const k = key(plant.botanical);
  const same = k ? allPlants().find((p) => key(p.botanical) === k) : undefined;
  return same ? same.id : null;
}

/** Adds the confirmed plant to the shared catalogue and answers its catalogue id. */
export async function sharePlant(services: ShareServices, plant: CatalogPlant): Promise<string> {
  const known = knownPlantId(plant);
  if (known) return known;
  if (!services.uid) throw new Error('Sign in to add this plant.');
  const record = { ...plant, by: services.uid, source: 'photo-ai' as const, addedAt: services.clock.now() };
  try {
    await services.store.put(paths.catalogExtra, record);
  } catch (e) {
    // Another member added the same plant since this phone last read the catalogue: use theirs.
    const theirs = await services.store.get<CatalogPlant>(`${paths.catalogExtra}/${plant.id}`).catch(() => null);
    if (!theirs || validatePlant(theirs).length > 0) throw e;
    registerExtra([theirs]);
    return theirs.id;
  }
  registerExtra([plant]);
  return plant.id;
}
