// Health records: the saved answers under users/{uid}/health, and the current answer kept for a reload.
import { paths } from '../data/core/paths';
import { hasCode, type Photos, type Store } from '../data/core/store';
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
 * Removes a saved check (s42, requirements-5): its photo first, then the record, so a failed photo
 * removal leaves the record in place to try again and never strands a photo slot with no record
 * pointing at it. A photo that is already gone does not stop the record going.
 */
export async function removeHealth(
  services: { store: Store; photos: Pick<Photos, 'remove'>; uid: string | null },
  rec: Pick<HealthRecord, 'id' | 'photoId'>,
): Promise<void> {
  if (!services.uid) throw new Error('Sign in to remove photo help results');
  if (rec.photoId) {
    try {
      await services.photos.remove(rec.photoId);
    } catch (e) {
      // The rules refuse a delete of a photo that no longer exists; any other failure keeps the record.
      if (!hasCode(e, 'permission-denied') && !hasCode(e, 'not-found')) throw e;
    }
  }
  await services.store.remove(`${paths.health(services.uid)}/${rec.id}`);
  const c = loadCurrent();
  if (c?.recordId === rec.id) storeCurrent(null);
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
  if (isIdentify(r)) return r.candidates[0]?.common ?? 'Not sure what it is';
  return r.issue || 'Plant check';
}
