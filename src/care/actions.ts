// Writes for care: log a task, "still wet, skip", a note, and a guide report. Each fires its event after the write.
import { track } from '../analytics/core';
import { touchActive } from '../data/core/stats';
import { paths } from '../data/core/paths';
import type { Store } from '../data/core/store';
import { newId } from '../domain/ids';
import type { CareEvent, Ms, PlantEntry, Report, TaskKind } from '../domain/types';
import { LATER_DAYS, MAX_WATER_ADJ } from './engine';

export type CareServices = { store: Store; uid: string | null; clock: { now(): Ms } };

function needUid(s: CareServices): string {
  if (!s.uid) throw new Error('Sign in to log care');
  return s.uid;
}

async function writeEvent(s: CareServices, plantId: string, kind: CareEvent['kind'], note?: string): Promise<CareEvent> {
  const uid = needUid(s);
  const e: CareEvent = { id: newId(), plantId, kind, at: s.clock.now() };
  if (note) e.note = note;
  await s.store.put(paths.events(uid), e);
  return e;
}

/** "Dry, watered" or Done: writes the event, marks the day active, reports task_done "done". */
export async function logTask(s: CareServices, entryId: string, kind: TaskKind): Promise<CareEvent> {
  const e = await writeEvent(s, entryId, kind);
  await touchActive(s);
  track('task_done', { kind, result: 'done' });
  return e;
}

/** "Still wet, skip": a skip-wet event, the water task 2 days on, and the plant's gap one day longer (at most 7). */
export async function skipWet(s: CareServices, entry: Pick<PlantEntry, 'id' | 'waterAdjDays'>): Promise<CareEvent> {
  const uid = needUid(s);
  const e = await writeEvent(s, entry.id, 'skip-wet');
  const adj = Math.min(MAX_WATER_ADJ, (entry.waterAdjDays ?? 0) + 1);
  if (adj !== entry.waterAdjDays) {
    await s.store.patch(`${paths.plants(uid)}/${entry.id}`, { waterAdjDays: adj, updatedAt: s.clock.now() });
  }
  await touchActive(s);
  track('task_done', { kind: 'water', result: 'skipped' });
  return e;
}

/** A note on the plant's log. */
export async function addNote(s: CareServices, entryId: string, text: string): Promise<CareEvent | null> {
  const t = text.trim();
  if (!t) return null;
  const e = await writeEvent(s, entryId, 'note', t.slice(0, 500));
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
