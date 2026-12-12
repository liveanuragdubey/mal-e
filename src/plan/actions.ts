// Floor plan writes: the plan picture on the profile, a space's marked area, and a plant's space.
// `floor_plan_set` is fired after the new picture is saved and the profile points at it.
import { track } from '../analytics/core';
import { paths } from '../data/core/paths';
import { replacePhoto } from '../data/core/photos';
import type { Photos, Store } from '../data/core/store';
import type { Ms, PlanArea, Profile } from '../domain/types';
import { updateEntry } from '../garden/actions';
import { areaCentre, clampArea, nearestArea } from './areas';
import type { PlanPos } from './geometry';

export type PlanServices = { store: Store; uid: string | null; clock: { now(): Ms }; photos: Photos };

function needUid(s: { uid: string | null }): string {
  if (!s.uid) throw new Error('Sign in to keep a floor plan');
  return s.uid;
}

/**
 * Saves the picture as a private photo of kind "plan" through Photos.replace (s36), and moves the
 * profile's pointer inside it (s45): below the cap the new picture is on the server, the profile points
 * at it, then the older one is removed; at 60 photos the profile lets go of the older picture before it
 * is removed to free its slot, and points at the new one once it is saved. With no connection nothing
 * changes. Returns the new photo id.
 */
export async function setPlanPhoto(services: PlanServices, file: Blob): Promise<string> {
  const uid = needUid(services);
  const profile = await services.store.get<Profile>(paths.user(uid));
  const old = profile?.planPhotoId;
  const repoint = (saved: { photoId: string } | null) => services.store.patch(paths.user(uid), { planPhotoId: saved ? saved.photoId : undefined });
  const { photoId } = await replacePhoto(services.photos, old, { file, kind: 'plan', visibility: 'private' }, repoint);
  // At the cap the new picture can take the old one's slot, so the same id still counts as replaced.
  track('floor_plan_set', { replaced: !!old });
  return photoId;
}

/** Marks where a space is on the plan: its area, with `planPos` kept as the area's centre, in one patch. */
export async function placeArea(services: Omit<PlanServices, 'photos'>, id: string, area: PlanArea): Promise<PlanArea> {
  const uid = needUid(services);
  const a = clampArea(area);
  await services.store.patch(`${paths.spaces(uid)}/${id}`, { planArea: { x: a.x, y: a.y, w: a.w, h: a.h }, planPos: areaCentre(a), updatedAt: services.clock.now() });
  return a;
}

/** Puts a plant into a space: it joins that space's area, and loses the position of its own it had before s56. */
export async function putInSpace(services: Omit<PlanServices, 'photos'>, plantId: string, spaceId: string): Promise<void> {
  await updateEntry(services, plantId, { spaceId, planPos: undefined });
}

/**
 * Puts each loose plant (one with an old position of its own and no space on the plan) into the area
 * nearest to that position, one write each. Stops at the first failed write and throws; the plants
 * moved before it stay moved. Returns how many were moved.
 */
export async function adoptLoose(
  services: Omit<PlanServices, 'photos'>,
  loose: { id: string; pos: PlanPos }[],
  areas: { id: string; area: PlanArea }[],
  aspect = 1,
): Promise<number> {
  let moved = 0;
  for (const { id, pos } of loose) {
    const spaceId = nearestArea(pos, areas, aspect);
    if (!spaceId) break;
    await putInSpace(services, id, spaceId);
    moved++;
  }
  return moved;
}
