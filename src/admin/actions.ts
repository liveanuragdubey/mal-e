// The admin's writes and the small pure helpers behind the Admin screen (s20). Everything goes through
// the Store; the rules are what really protect it (only an admin may make these writes).
import { getPlant, isStub, registerExtra, searchPlants, validatePlant, type CatalogPlant } from '../catalog/core';
import { paths } from '../data/core/paths';
import type { Store } from '../data/core/store';
import { addDays, dayString, epochDay } from '../domain/dates';
import type { Ms, PlantRequest, Report, Stats, VisionState } from '../domain/types';

export type AdminServices = { store: Store; clock: { now(): Ms } };

/* ---------- invites ---------- */

/** Invite code letters: no 0, O, 1, I or L, so a code read aloud or typed from a screenshot is not misread. */
export const INVITE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const INVITE_LENGTH = 8;

export type Invite = { code: string; active: boolean; note?: string; createdAt?: Ms };

function randomInts(n: number): number[] {
  const a = new Uint32Array(n);
  globalThis.crypto.getRandomValues(a);
  return Array.from(a);
}

/** A fresh 8-character code from INVITE_ALPHABET. */
export function newInviteCode(rand: (n: number) => number[] = randomInts): string {
  return rand(INVITE_LENGTH)
    .map((r) => INVITE_ALPHABET[r % INVITE_ALPHABET.length])
    .join('');
}

/** Writes invites/{code} with active true and the admin's note; tries again on the rare clash. */
export async function createInvite(s: AdminServices, note: string, rand?: (n: number) => number[]): Promise<Invite> {
  for (let i = 0; i < 5; i++) {
    const code = newInviteCode(rand);
    if (await s.store.get(paths.invite(code))) continue;
    const inv: Invite = { code, active: true, createdAt: s.clock.now() };
    const n = note.trim().slice(0, 80);
    if (n) inv.note = n;
    await s.store.set(paths.invite(code), inv);
    return inv;
  }
  throw new Error('Could not find a free invite code');
}

export async function setInviteActive(s: AdminServices, code: string, active: boolean): Promise<void> {
  await s.store.patch(paths.invite(code), { active });
}

/* ---------- plant requests ---------- */

export async function decideRequest(s: AdminServices, id: string, status: 'accepted' | 'declined', note: string): Promise<void> {
  const fields: Record<string, unknown> = { status, updatedAt: s.clock.now() };
  const n = note.trim().slice(0, 1000);
  if (n) fields.adminNote = n;
  await s.store.patch(`${paths.plantRequests}/${id}`, fields);
}

/** Links an accepted request to the plant that now exists in the catalogue. */
export async function markAdded(s: AdminServices, id: string, catalogId: string): Promise<void> {
  await s.store.patch(`${paths.plantRequests}/${id}`, { status: 'added', catalogId, updatedAt: s.clock.now() });
}

/** Catalogue plants with full guides whose names match the request's name, best first. */
export function matchingPlants(req: Pick<PlantRequest, 'name'>, limit = 5): CatalogPlant[] {
  const out: CatalogPlant[] = [];
  for (const hit of searchPlants(req.name, 20)) {
    const p = getPlant(hit.id);
    if (p && !isStub(p) && !out.some((o) => o.id === p.id)) out.push(p);
    if (out.length >= limit) break;
  }
  return out;
}

/* ---------- pasted plant records (catalogExtra) ---------- */

export type DraftCheck = { plant: CatalogPlant | null; faults: { field: string; lines: string[] }[] };

/** Parses a pasted JSON record and runs validatePlant; faults are grouped by their field. */
export function checkDraft(text: string): DraftCheck {
  let obj: unknown;
  try {
    obj = JSON.parse(text);
  } catch {
    return { plant: null, faults: [{ field: 'JSON', lines: ['This is not valid JSON. Paste one plant object, from { to }.'] }] };
  }
  const lines = validatePlant(obj);
  if (lines.length === 0) return { plant: obj as CatalogPlant, faults: [] };
  const groups = new Map<string, string[]>();
  for (const line of lines) {
    const i = line.indexOf(':');
    const field = i > 0 ? line.slice(0, i).split('.')[0]! : 'record';
    const rest = i > 0 ? line.slice(i + 1).trim() : line;
    const prefix = i > 0 ? line.slice(0, i) : '';
    const text = prefix && prefix !== field ? `${prefix}: ${rest}` : rest;
    groups.set(field, [...(groups.get(field) ?? []), text]);
  }
  return { plant: null, faults: [...groups].map(([field, l]) => ({ field, lines: l })) };
}

/** Writes catalogExtra/{id} and merges it into this phone's catalogue at once. */
export async function saveExtra(s: AdminServices, plant: CatalogPlant): Promise<void> {
  await s.store.put(paths.catalogExtra, plant);
  registerExtra([plant]);
}

/**
 * Reads catalogExtra and merges every valid record into the catalogue (registerExtra). The mount file
 * calls it once the services are up; a refused read (a signed-out or non-member caller) merges nothing.
 */
export async function loadExtra(store: Store): Promise<number> {
  try {
    const rows = await store.list<CatalogPlant>(paths.catalogExtra);
    const ok = rows.filter((p) => validatePlant(p).length === 0);
    if (ok.length) registerExtra(ok);
    return ok.length;
  } catch {
    return 0;
  }
}

/* ---------- reports ---------- */

/**
 * The document a report points at, or null for a guide report. A comment's targetId is
 * `${postId}/${commentId}` (a full `posts/{p}/comments/{c}` path is also accepted).
 */
export function targetPath(r: Pick<Report, 'targetType' | 'targetId'>): string | null {
  switch (r.targetType) {
    case 'post':
      return paths.post(r.targetId);
    case 'listing':
      return `${paths.listings}/${r.targetId}`;
    case 'comment': {
      if (r.targetId.startsWith('posts/')) return r.targetId;
      const [postId, commentId] = r.targetId.split('/');
      return postId && commentId ? `${paths.comments(postId)}/${commentId}` : null;
    }
    default:
      return null;
  }
}

/** A guide report's topic: the reason's text before the first colon (care's reportGuide writes "Topic: detail"). */
export function guideTopic(reason: string): { topic: string; detail: string } {
  const i = reason.indexOf(':');
  if (i < 0) return { topic: reason.trim(), detail: '' };
  return { topic: reason.slice(0, i).trim(), detail: reason.slice(i + 1).trim() };
}

export async function setHidden(s: AdminServices, r: Report, hidden: boolean): Promise<void> {
  const path = targetPath(r);
  if (!path) throw new Error('This report has nothing to hide');
  await s.store.patch(path, { hidden });
}

export async function closeReport(s: AdminServices, id: string): Promise<void> {
  await s.store.patch(`${paths.reports}/${id}`, { status: 'closed' });
}

/* ---------- counts ---------- */

export type Totals = { people: number; active7: number; have: number; planned: number; gone: number };

/** Sums the stats documents; "active" means lastActiveDay within the last 7 days, today included. */
export function sumStats(rows: Stats[], now: Ms): Totals {
  const since = addDays(dayString(now), -6);
  const t: Totals = { people: rows.length, active7: 0, have: 0, planned: 0, gone: 0 };
  for (const r of rows) {
    t.have += num(r.have);
    t.planned += num(r.planned);
    t.gone += num(r.gone);
    if (typeof r.lastActiveDay === 'string' && r.lastActiveDay >= since) t.active7++;
  }
  return t;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

export async function clearVisionPause(s: AdminServices): Promise<void> {
  const v: VisionState = { paused: null, at: s.clock.now() };
  await s.store.set(paths.appStateVision, v);
}

/** Meter days are kept 60 days (the PRD's promise). */
export const METER_KEEP_DAYS = 60;
/** No meter day can be older than this: 1 Sep 2026, UTC, before the app existed. */
export const METER_FLOOR_DAY = epochDay(Date.UTC(2026, 8, 1));
const CLEARED_KEY = 'mal-e-admin-meters-cleared';

/** A store that can list document ids (requested from the spine; neither adapter has it yet). */
export type StoreWithIds = Store & { listIds?: (colPath: string) => Promise<string[]> };

/**
 * Whose meters to clear. With `listIds` these are the ids of stats/{uid}; without it the stats documents
 * carry no uid, so this falls back to the people seen in plant requests and reports (complete: false).
 */
export async function meterOwners(s: AdminServices): Promise<{ uids: string[]; complete: boolean }> {
  const store = s.store as StoreWithIds;
  if (typeof store.listIds === 'function') return { uids: await store.listIds(paths.stats), complete: true };
  const seen = new Set<string>();
  for (const col of [paths.plantRequests, paths.reports]) {
    try {
      for (const r of await s.store.list<{ by?: string }>(col)) if (typeof r.by === 'string' && r.by) seen.add(r.by);
    } catch {
      /* refused: nothing to add */
    }
  }
  return { uids: [...seen], complete: false };
}

function readCleared(): number {
  try {
    const v = Number(globalThis.localStorage?.getItem(CLEARED_KEY));
    return Number.isInteger(v) && v > METER_FLOOR_DAY ? v : METER_FLOOR_DAY;
  } catch {
    return METER_FLOOR_DAY;
  }
}

function writeCleared(day: number) {
  try {
    globalThis.localStorage?.setItem(CLEARED_KEY, String(day));
  } catch {
    /* private mode: the next run scans from the floor again */
  }
}

/**
 * Deletes meter days more than 60 days before today, for `_all` and each uid. The Store's list gives
 * documents without their ids and a meter day holds only `{count}`, so this probes each day from the
 * last cleared day (kept on this phone) up to the cutoff, unless the store offers `listIds`.
 * Returns the number of days deleted.
 */
export async function clearOldMeters(s: AdminServices, uids: string[]): Promise<number> {
  const today = epochDay(s.clock.now());
  const cutoff = today - METER_KEEP_DAYS; // days with id < cutoff go
  const owners = ['_all', ...uids.filter((u) => u && u !== '_all')];
  const store = s.store as StoreWithIds;
  let removed = 0;
  for (const uid of owners) {
    let days: number[];
    if (typeof store.listIds === 'function') {
      days = (await store.listIds(paths.meterDays(uid))).map(Number).filter((d) => Number.isInteger(d) && d < cutoff);
    } else {
      days = [];
      for (let d = Math.max(readCleared() - 7, METER_FLOOR_DAY); d < cutoff; d++) {
        if (await s.store.get(paths.meterDay(uid, d))) days.push(d);
      }
    }
    for (const d of days) {
      await s.store.remove(paths.meterDay(uid, d));
      removed++;
    }
  }
  writeCleared(cutoff);
  return removed;
}
