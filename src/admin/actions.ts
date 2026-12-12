// The admin's writes and the small pure helpers behind the Admin screen (s20). Everything goes through
// the Store; the rules are what really protect it (only an admin may make these writes). s53 adds the
// 12-month cleanup of enquiries and referral taps.
import { getPlant, isStub, registerExtra, searchPlants, validatePlant, type CatalogPlant } from '../catalog/core';
import { paths } from '../data/core/paths';
import { hasCode, type Store } from '../data/core/store';
import { addDays, dayString, epochDay } from '../domain/dates';
import type { Left, Ms, PlantRequest, Report, Stats, VisionState } from '../domain/types';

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

/**
 * Whose meters to clear: the `uid` on each members document (the Store lists documents without their
 * ids, so the join writes its own uid into the document), plus the admin's own uid, since an admin
 * may have no members document. `missing` counts members documents that carry no uid: their counts
 * cannot be found, and the Counts tab says so.
 */
export async function meterOwners(s: AdminServices & { uid?: string | null }): Promise<{ uids: string[]; missing: number }> {
  const rows = await s.store.list<{ uid?: unknown }>(paths.members, undefined, { source: 'server' });
  const seen = new Set<string>();
  let missing = 0;
  for (const r of rows) {
    if (typeof r.uid === 'string' && r.uid && r.uid !== '_all') seen.add(r.uid);
    else missing++;
  }
  if (s.uid) seen.add(s.uid);
  return { uids: [...seen], missing };
}

/**
 * The meter days of one owner that exist in [lo, hi). The Store lists documents without their ids and a
 * day holds only `{count}`, so this asks `count` with the `after` cursor on the document id and splits
 * the range in two until each day is pinned down: a few counts per old day, two when there is none.
 * The counts come from the server: a cached answer offline could name days that are not there.
 * Day ids are epoch days written as plain numbers; every day since METER_FLOOR_DAY has five digits, so
 * their order as text is their order as numbers.
 */
async function daysIn(store: Store, col: string, lo: number, hi: number): Promise<number[]> {
  const above = new Map<number, Promise<number>>();
  const countAbove = (d: number) => {
    let n = above.get(d);
    if (!n) {
      n = store.count(col, { after: String(d) }, { source: 'server' });
      above.set(d, n);
    }
    return n;
  };
  const between = async (a: number, b: number) => (await countAbove(a - 1)) - (await countAbove(b - 1));
  const out: number[] = [];
  async function walk(a: number, b: number, n: number) {
    if (n <= 0 || b <= a) return;
    if (n >= b - a) {
      for (let d = a; d < b; d++) out.push(d);
      return;
    }
    const mid = Math.floor((a + b) / 2);
    const left = await between(a, mid);
    await walk(a, mid, left);
    await walk(mid, b, n - left);
  }
  await walk(lo, hi, await between(lo, hi));
  return out;
}

/**
 * Deletes every meter day more than 60 days before today, for `_all` and each uid, from METER_FLOOR_DAY
 * on. Returns the number of days deleted.
 */
export async function clearOldMeters(s: AdminServices, uids: string[]): Promise<number> {
  const cutoff = epochDay(s.clock.now()) - METER_KEEP_DAYS; // days with id < cutoff go
  const owners = ['_all', ...new Set(uids.filter((u) => u && u !== '_all'))];
  let removed = 0;
  for (const uid of owners) {
    for (const d of await daysIn(s.store, paths.meterDays(uid), METER_FLOOR_DAY, cutoff)) {
      await s.store.remove(paths.meterDay(uid, d));
      removed++;
    }
  }
  return removed;
}

/**
 * s44, s48: the days of a person who deleted their account. Delete leaves `left/{uid}` = { uid, day }
 * and keeps that day's meter, since no one but the admin may delete today's count. The phone's clock
 * sets `day`, and the rules accept one day either side of the server's, so a marker waits until its day
 * plus one has passed. Then this deletes every meter day of that uid (from METER_FLOOR_DAY, found with
 * server counts, the marker's own day and any day it did not name), then the marker. A uid that is a
 * member again, or still one because a Delete stopped part way, keeps its days and its marker.
 * s61: it also removes the uid's feedback count (`feedbackRate/{uid}`), which Delete leaves while it is
 * under a day old; one already gone is fine.
 * Reads come from the server. Returns how many markers it cleared.
 */
export async function clearLeftDays(s: AdminServices): Promise<number> {
  const today = epochDay(s.clock.now());
  const rows = await s.store.list<Partial<Left>>(paths.left, undefined, { source: 'server' });
  let cleared = 0;
  for (const m of rows) {
    // The rules make uid the document id when the marker is written.
    if (typeof m.uid !== 'string' || !m.uid || m.uid === '_all' || typeof m.day !== 'string') continue;
    const day = Number(m.day);
    if (!Number.isInteger(day) || day + 1 >= today) continue;
    if (await s.store.get(paths.member(m.uid), { source: 'server' })) continue;
    // Up to tomorrow: a day the server may have counted after the marker, wherever the phone's clock was.
    for (const d of await daysIn(s.store, paths.meterDays(m.uid), METER_FLOOR_DAY, today + 2)) {
      await s.store.remove(paths.meterDay(m.uid, d));
    }
    // s61: the leaver's feedback count, which their Delete could not remove while it was under a day old.
    try {
      await s.store.remove(paths.feedbackRate(m.uid));
    } catch (e) {
      if (!hasCode(e, 'not-found')) throw e;
    }
    await s.store.remove(paths.leaver(m.uid));
    cleared++;
  }
  return cleared;
}

/* ---------- clearing what has been answered (s39) ---------- */

/** A request the admin has answered: accepted, declined or added. The rules let the admin delete only these. */
export const isDecided = (r: Pick<PlantRequest, 'status'>) => r.status !== 'new';

/**
 * Removes a decided request and the photo sent with it. The photo goes first, so a request is never
 * left pointing at nothing; a photo that is already gone (an earlier try that stopped part way) is fine.
 */
export async function clearRequest(s: AdminServices, r: Pick<PlantRequest, 'id' | 'status' | 'photoId'>): Promise<void> {
  if (!isDecided(r)) throw new Error('Answer the request before clearing it');
  if (r.photoId) {
    try {
      await s.store.remove(paths.photo(r.photoId));
    } catch (e) {
      if ((await s.store.get(paths.photo(r.photoId)).catch(() => 'unknown')) !== null) throw e;
    }
  }
  await s.store.remove(`${paths.plantRequests}/${r.id}`);
}

/** Removes a closed report. The rules let the admin delete only closed ones. */
export async function clearReport(s: AdminServices, r: Pick<Report, 'id' | 'status'>): Promise<void> {
  if (r.status !== 'closed') throw new Error('Close the report before clearing it');
  await s.store.remove(`${paths.reports}/${r.id}`);
}

/** How long answered requests and closed reports stay before "Clear old answered items" removes them. */
export const ANSWERED_KEEP_DAYS = 60;

/**
 * Clears every decided request last changed more than 60 days ago (with its photo) and every closed
 * report made more than 60 days ago. A report has no closing date, so its own date is used.
 */
export async function clearOldAnswered(s: AdminServices): Promise<{ requests: number; reports: number }> {
  const before = s.clock.now() - ANSWERED_KEEP_DAYS * 86_400_000;
  let requests = 0;
  let reports = 0;
  for (const r of await s.store.list<PlantRequest>(paths.plantRequests, { orderBy: ['createdAt', 'desc'] })) {
    if (!isDecided(r) || (r.updatedAt ?? r.createdAt) >= before) continue;
    await clearRequest(s, r);
    requests++;
  }
  for (const r of await s.store.list<Report>(paths.reports, { where: [['status', '==', 'closed']] })) {
    if (r.createdAt >= before) continue;
    await clearReport(s, r);
    reports++;
  }
  return { requests, reports };
}

/* ---------- enquiries and referral taps, kept 12 months (s53) ---------- */

/** Enquiries and referral taps are kept 12 months, the privacy row's promise (PRD section 7). */
export const REFERRAL_KEEP_DAYS = 365;
/**
 * The rules let the admin read and delete an enquiry or a tap only when its `at` is more than 365 days
 * before the server's time. The cleanup asks for one day further back, so an admin's phone clock that
 * runs a little ahead never asks for a document the rules would refuse (a list query fails whole).
 */
export const REFERRAL_MARGIN_DAYS = 1;

/** The instant at or before which the cleanup removes an enquiry or a tap. */
export function referralCutoff(now: Ms): Ms {
  return now - (REFERRAL_KEEP_DAYS + REFERRAL_MARGIN_DAYS) * 86_400_000;
}

/**
 * Deletes every enquiry and every referral tap whose `at` is older than 12 months, whoever made it:
 * this is the only step that removes taps others made on the posts of someone who deleted their
 * account. Lists from the server with one range filter on `at` (single-field index), and each delete
 * waits for the server. Returns how many of each went.
 */
export async function clearOldReferrals(s: AdminServices): Promise<{ enquiries: number; taps: number }> {
  const before = referralCutoff(s.clock.now());
  const q = { where: [['at', '<=', before]] as [string, '<=', number][] };
  const sweep = async (col: string) => {
    let n = 0;
    for (const d of await s.store.list<{ id?: unknown; at?: unknown }>(col, q, { source: 'server' })) {
      if (typeof d.id !== 'string' || !d.id || typeof d.at !== 'number' || d.at > before) continue;
      await s.store.remove(`${col}/${d.id}`, { confirm: 'server' });
      n++;
    }
    return n;
  };
  const enquiries = await sweep(paths.enquiries);
  const taps = await sweep(paths.taps);
  return { enquiries, taps };
}

/** The toast after the 12-month cleanup: how many enquiries and taps went. */
export function referralsToast(enquiries: number, taps: number): string {
  if (enquiries + taps === 0) return 'Nothing older than 12 months';
  const e = enquiries === 1 ? '1 enquiry' : `${enquiries} enquiries`;
  const t = taps === 1 ? '1 referral tap' : `${taps} referral taps`;
  return `Cleared ${e} and ${t} older than 12 months`;
}
