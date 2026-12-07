// Space writes for the light screens. Each reports its event after the write succeeded.
import { track } from '../../analytics/core';
import { paths } from '../../data/core/paths';
import type { Photos, Store } from '../../data/core/store';
import { newId } from '../../domain/ids';
import type { LightObs, Ms, PlantEntry, Space } from '../../domain/types';
import { updateEntry } from '../../garden/actions';

export type LightServices = { store: Store; uid: string | null; clock: { now(): Ms }; photos: Photos };

export type NewSpace = { name: string; kind: Space['kind']; facing: Space['facing']; openness: Space['openness'] };

function needUid(s: { uid: string | null }): string {
  if (!s.uid) throw new Error('Sign in to keep spaces');
  return s.uid;
}

/** A new space with its facing and openness; fires `space_created`. */
export async function saveNewSpace(services: Omit<LightServices, 'photos'>, input: NewSpace): Promise<Space> {
  const uid = needUid(services);
  const name = input.name.trim().slice(0, 40);
  if (!name) throw new Error('A space needs a name');
  const now = services.clock.now();
  const space: Space = { id: newId(), name, kind: input.kind, facing: input.facing, openness: input.openness, createdAt: now, updatedAt: now };
  await services.store.put(paths.spaces(uid), space);
  track('space_created', { kind: space.kind, facing: space.facing ?? 'unknown' });
  return space;
}

/** Changes a space's name, kind, facing or openness. */
export async function patchSpace(services: Omit<LightServices, 'photos'>, id: string, fields: Partial<Pick<Space, 'name' | 'kind' | 'facing' | 'openness'>>): Promise<void> {
  const uid = needUid(services);
  await services.store.patch(`${paths.spaces(uid)}/${id}`, { ...fields, updatedAt: services.clock.now() });
}

/** Deletes a space: its plants go back to "No space yet", its light photos and their files go too. */
export async function deleteSpace(services: LightServices, id: string): Promise<void> {
  const uid = needUid(services);
  const plants = await services.store.list<PlantEntry>(paths.plants(uid), { where: [['spaceId', '==', id]] });
  for (const p of plants) await updateEntry(services, p.id, { spaceId: null });
  const obs = await services.store.list<LightObs>(paths.observations(uid), { where: [['spaceId', '==', id]] });
  // s45: each observation goes before its photo, so no observation names a freed slot.
  for (const o of obs) {
    await services.store.remove(`${paths.observations(uid)}/${o.id}`);
    if (o.photoId) await services.photos.remove(o.photoId).catch(() => undefined);
  }
  await services.store.remove(`${paths.spaces(uid)}/${id}`);
}

/**
 * Deletes one light photo (s45): the observation first, then its picture, which frees the photo slot.
 * When the observation cannot be removed the picture stays, so the observation keeps naming its own
 * photo. When the picture removal then fails it stays in its slot with nothing pointing at it;
 * Delete my account still clears it.
 */
export async function removeLightPhoto(services: Pick<LightServices, 'store' | 'uid' | 'photos'>, obs: LightObs): Promise<void> {
  const uid = needUid(services);
  await services.store.remove(`${paths.observations(uid)}/${obs.id}`);
  if (obs.photoId) await services.photos.remove(obs.photoId).catch(() => undefined);
}
