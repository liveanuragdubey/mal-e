// Writes for care: log a task, "still wet, skip", a note, and a guide report. Each fires its event after the write.
import { track } from '../analytics/core';
import { touchActive } from '../data/core/stats';
import { paths } from '../data/core/paths';
import type { Store } from '../data/core/store';
import { newId } from '../domain/ids';
import type { CareEvent, Ms, PlantEntry, Report, TaskKind, Zone } from '../domain/types';
import { seasonFor } from '../catalog/core';
import { LATER_DAYS, MAX_WATER_ADJ, adjAfterDryLate, adjAfterSkip, readAdj, sameAdj, seasonAdj, writeAdj } from './engine';

export type CareServices = { store: Store; uid: string | null; clock: { now(): Ms } };

/**
 * A care event with the change it made to its season's watering adjustment: +1 for "Still wet, skip",
 * -1 for an overdue "Dry, watered", 0 when the cap held it. Deleting the event reverses it.
 * Local until `adj?: number` is on CareEvent in src/domain/types.ts (requested from the integrator).
 */
export type CareEventAdj = CareEvent & { adj?: number };

function needUid(s: CareServices): string {
  if (!s.uid) throw new Error('Sign in to log care');
  return s.uid;
}

async function writeEvent(s: CareServices, plantId: string, kind: CareEvent['kind'], extra: { note?: string; at?: Ms; adj?: number } = {}): Promise<CareEventAdj> {
  const uid = needUid(s);
  const e: CareEventAdj = { id: newId(), plantId, kind, at: extra.at ?? s.clock.now() };
  if (extra.note) e.note = extra.note;
  if (typeof extra.adj === 'number') e.adj = extra.adj;
  await s.store.put(paths.events(uid), e);
  return e;
}

async function patchAdj(s: CareServices, uid: string, entryId: string, before: number | undefined, after: number): Promise<void> {
  if (before === after) return;
  await s.store.patch(`${paths.plants(uid)}/${entryId}`, { waterAdjDays: after, updatedAt: s.clock.now() });
}

export type LogOpts = {
  /** The entry as Today saw it; with overdueDays of 1 or more, "Dry, watered" takes a day off this season's gap. */
  entry?: Pick<PlantEntry, 'id' | 'waterAdjDays'>;
  overdueDays?: number;
  zone?: Zone;
};

/** "Dry, watered" or Done: writes the event, marks the day active, reports task_done "done". */
export async function logTask(s: CareServices, entryId: string, kind: TaskKind, opts: LogOpts = {}): Promise<CareEvent> {
  const uid = needUid(s);
  const at = s.clock.now();
  if (kind === 'water' && opts.entry && (opts.overdueDays ?? 0) >= 1) {
    const season = seasonFor(opts.zone ?? 'north-plains', at);
    const before = opts.entry.waterAdjDays;
    const after = adjAfterDryLate(before, season);
    // The event records what it took off (or 0), so deleting it from the log can put that back.
    const e = await writeEvent(s, entryId, kind, { at, adj: seasonAdj(after, season) - seasonAdj(before, season) });
    if (!sameAdj(before, after)) await patchAdj(s, uid, entryId, before, after);
    await touchActive(s);
    track('task_done', { kind, result: 'done' });
    return e;
  }
  const e = await writeEvent(s, entryId, kind, { at });
  await touchActive(s);
  track('task_done', { kind, result: 'done' });
  return e;
}

/**
 * "Still wet, skip": a skip-wet event, the water task 2 days on, and this season's gap one day longer
 * (at most +2). Other seasons keep their own adjustment, so a wet monsoon never stretches May.
 */
export async function skipWet(s: CareServices, entry: Pick<PlantEntry, 'id' | 'waterAdjDays'>, zone: Zone = 'north-plains'): Promise<CareEvent> {
  const uid = needUid(s);
  const at = s.clock.now();
  const season = seasonFor(zone, at);
  const after = adjAfterSkip(entry.waterAdjDays, season);
  // +1, or 0 when the season was already at the cap: deleting the row from the log takes exactly this back.
  const e = await writeEvent(s, entry.id, 'skip-wet', { at, adj: seasonAdj(after, season) - seasonAdj(entry.waterAdjDays, season) });
  if (after !== entry.waterAdjDays) await patchAdj(s, uid, entry.id, entry.waterAdjDays, after);
  await touchActive(s);
  track('task_done', { kind: 'water', result: 'skipped' });
  return e;
}

/**
 * Undo a care log: deletes the event and, when given, puts the plant's adjustment back.
 * The task it cleared comes back on Today by itself, since Today reads the events live.
 */
export async function undoCare(s: CareServices, event: Pick<CareEvent, 'id' | 'plantId'>, restoreAdj?: number): Promise<void> {
  const uid = needUid(s);
  await s.store.remove(`${paths.events(uid)}/${event.id}`);
  if (typeof restoreAdj === 'number') {
    await s.store.patch(`${paths.plants(uid)}/${event.plantId}`, { waterAdjDays: restoreAdj, updatedAt: s.clock.now() });
  }
}

/**
 * Deletes one row of a plant's log. A "Still wet, skip" or an overdue "Dry, watered" also takes back the
 * change it made to its season's gap (the `adj` it recorded), the way Undo does, in the season it was logged.
 * The adjustment is read fresh, so a change made since (another phone, a later skip) is kept.
 */
export async function deleteEvent(s: CareServices, event: Pick<CareEvent, 'id'> & Partial<Pick<CareEventAdj, 'plantId' | 'at' | 'adj'>>, zone: Zone = 'north-plains'): Promise<void> {
  const uid = needUid(s);
  const path = `${paths.events(uid)}/${event.id}`;
  // The caller may pass only the id: the stored event carries the change.
  const stored = typeof event.plantId === 'string' && typeof event.at === 'number' ? event : await s.store.get<CareEventAdj>(path);
  await s.store.remove(path);
  const adj = stored?.adj;
  if (!stored || typeof adj !== 'number' || adj === 0 || typeof stored.plantId !== 'string' || typeof stored.at !== 'number') return;
  const entryPath = `${paths.plants(uid)}/${stored.plantId}`;
  const entry = await s.store.get<PlantEntry>(entryPath);
  if (!entry) return;
  const season = seasonFor(zone, stored.at);
  const a = readAdj(entry.waterAdjDays);
  const cur = a[season];
  // A skip comes off without going below zero (or below where it already is); a lowered gap goes back up to the cap.
  a[season] = adj > 0 ? Math.max(Math.min(0, cur), cur - adj) : Math.min(MAX_WATER_ADJ, cur - adj);
  const after = writeAdj(a);
  if (!sameAdj(entry.waterAdjDays, after)) await s.store.patch(entryPath, { waterAdjDays: after, updatedAt: s.clock.now() });
}

/** A note on the plant's log. */
export async function addNote(s: CareServices, entryId: string, text: string): Promise<CareEvent | null> {
  const t = text.trim();
  if (!t) return null;
  const e = await writeEvent(s, entryId, 'note', { note: t.slice(0, 500) });
  await touchActive(s);
  return e;
}

/** Report a mistake on a guide: the plant is the target, the topic leads the reason. */
export async function reportGuide(s: CareServices, catalogId: string, topic: string, text: string, topicTitle: string = topic): Promise<Report> {
  const uid = needUid(s);
  const detail = text.trim().slice(0, 1000);
  const r: Report = {
    id: newId(),
    by: uid,
    targetType: 'guide',
    targetId: catalogId,
    reason: detail ? `${topicTitle}: ${detail}` : topicTitle,
    status: 'open',
    createdAt: s.clock.now(),
  };
  await s.store.put(paths.reports, r);
  track('report_mistake', { where: 'guide', topic });
  return r;
}

/* ---------- "Later": kept on this phone only ---------- */

const LATER_KEY = 'mal-e-care-later';
type LaterMap = Record<string, Ms>;

function readLater(): LaterMap {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(LATER_KEY) : null;
    const v = raw ? (JSON.parse(raw) as unknown) : {};
    return v && typeof v === 'object' ? (v as LaterMap) : {};
  } catch {
    return {};
  }
}

const laterKey = (entryId: string, kind: TaskKind) => `${entryId}:${kind}`;

/** Puts a task off for 3 days on this phone. */
export function putOffTask(entryId: string, kind: TaskKind, now: Ms): void {
  const map = readLater();
  for (const [k, until] of Object.entries(map)) if (until <= now) delete map[k];
  map[laterKey(entryId, kind)] = now + LATER_DAYS * 86_400_000;
  try {
    localStorage.setItem(LATER_KEY, JSON.stringify(map));
  } catch {
    // storage full or blocked: the task simply shows again
  }
}

/** True while a task is put off. */
export function isPutOff(entryId: string, kind: TaskKind, now: Ms, map: LaterMap = readLater()): boolean {
  const until = map[laterKey(entryId, kind)];
  return typeof until === 'number' && until > now;
}

export function laterMap(): LaterMap {
  return readLater();
}
