// Health records: the saved answers under users/{uid}/health, and the current answer kept for a reload.
import { getPlant } from '../catalog/core';
import { paths } from '../data/core/paths';
import type { Photos, Store } from '../data/core/store';
import { newId } from '../domain/ids';
import type { DiagnoseResult, HealthRecord, IdentifyResult, Ms } from '../domain/types';
import type { VisionMode, VisionTask } from './client';

/** Saves an answer: the photo first (when there is one), then the record. */
export async function saveHealth(
  services: { store: Store; photos: Photos; uid: string | null; clock: { now(): Ms } },
  input: { plantId: string | null; kind: VisionTask; mode: VisionMode; result: IdentifyResult | DiagnoseResult; at?: Ms; blob?: Blob | null },
): Promise<HealthRecord> {
  if (!services.uid) throw new Error('Sign in to save photo help results');
  const rec: HealthRecord = { id: newId(), plantId: input.plantId, kind: input.kind, at: input.at ?? services.clock.now(), mode: input.mode, result: input.result };
  if (input.blob) {
    const { photoId, thumb } = await services.photos.save(input.blob, 'problem', 'private');
    rec.photoId = photoId;
    rec.thumb = thumb;
  }
  await services.store.put(paths.health(services.uid), rec);
  return rec;
}

/**
 * Removes a saved check (s42, requirements-5; order from s45): the record first, then its photo. When
 * the record cannot be removed the photo stays, so the record keeps naming its own photo. When the
 * photo removal then fails it stays in its slot with nothing pointing at it; Delete my account still
 * clears it.
 */
export async function removeHealth(
  services: { store: Store; photos: Pick<Photos, 'remove'>; uid: string | null },
  rec: Pick<HealthRecord, 'id' | 'photoId'>,
): Promise<void> {
  if (!services.uid) throw new Error('Sign in to remove photo help results');
  await services.store.remove(`${paths.health(services.uid)}/${rec.id}`);
  const c = loadCurrent();
  if (c?.recordId === rec.id) storeCurrent(null);
  if (rec.photoId) await services.photos.remove(rec.photoId).catch(() => undefined);
}

/** The answer on screen, kept in sessionStorage so a reload shows it again. No photo goes in here. */
export type Current = {
  task: VisionTask;
  mode: VisionMode;
  result: IdentifyResult | DiagnoseResult;
  plantId: string | null;
  at: Ms;
  recordId?: string;
};

const KEY = 'mal-e-photo-help';

function session(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

export function loadCurrent(): Current | null {
  try {
    const raw = session()?.getItem(KEY);
    if (!raw) return null;
    const c = JSON.parse(raw) as Current;
    return c && (c.task === 'identify' || c.task === 'diagnose') && c.result ? c : null;
  } catch {
    return null;
  }
}

export function storeCurrent(c: Current | null): void {
  try {
    const s = session();
    if (!s) return;
    if (c) s.setItem(KEY, JSON.stringify(c));
    else s.removeItem(KEY);
  } catch {
    // Private mode or a full store: the answer just does not survive a reload.
  }
}

export function isIdentify(r: IdentifyResult | DiagnoseResult): r is IdentifyResult {
  return Array.isArray((r as IdentifyResult).candidates);
}

/** A short title for a record in a list. */
export function recordTitle(rec: Pick<HealthRecord, 'kind' | 'result'>): string {
  const r = rec.result;
  if (!r.isPlant) return 'No plant seen';
  if (isIdentify(r)) {
    const first = r.candidates[0];
    if (!first) return 'Not sure what it is';
    // The catalogue's own name for a plant we know, as on the result card.
    return (first.catalogId ? getPlant(first.catalogId)?.english : undefined) ?? first.common;
  }
  return r.issue || 'Plant check';
}
