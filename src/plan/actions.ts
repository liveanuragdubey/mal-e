// Floor plan writes: the plan picture on the profile, and positions on spaces and plants.
// `floor_plan_set` is fired after the new picture is saved and the profile points at it.
import { track } from '../analytics/core';
import { paths } from '../data/core/paths';
import { replacePhoto } from '../data/core/photos';
import type { Photos, Store } from '../data/core/store';
import type { Ms, Profile } from '../domain/types';
import { updateEntry } from '../garden/actions';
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

/** Puts a space's pin at a position on the plan. */
export async function placeSpace(services: Omit<PlanServices, 'photos'>, id: string, pos: PlanPos): Promise<void> {
  const uid = needUid(services);
  await services.store.patch(`${paths.spaces(uid)}/${id}`, { planPos: { x: pos.x, y: pos.y }, updatedAt: services.clock.now() });
}

/** Puts a plant's marker at a position on the plan. */
export async function placePlant(services: Omit<PlanServices, 'photos'>, id: string, pos: PlanPos): Promise<void> {
  await updateEntry(services, id, { planPos: { x: pos.x, y: pos.y } });
}

export type PlanItem = { type: 'space' | 'plant'; id: string };

/** Places a space or a plant. */
export function placeItem(services: Omit<PlanServices, 'photos'>, item: PlanItem, pos: PlanPos): Promise<void> {
  return item.type === 'space' ? placeSpace(services, item.id, pos) : placePlant(services, item.id, pos);
}
