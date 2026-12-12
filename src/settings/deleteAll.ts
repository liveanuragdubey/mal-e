// Delete my account (R-33, PRD section 7). The order survives a cut-off: children before parents,
// the profile and `members/{uid}` last of the documents (the rules need membership for every other
// delete), then the sign-in record. Every step lists what is still there, so running it again after a
// failure picks up where it stopped.
//
// Firebase deletes a sign-in record only for a recent sign-in. So before anything is removed the run
// checks the sign-in is fresh; if it is not, it leaves a pending-delete marker on this phone (the uid
// and the time, nothing else) and signs in again. On the live site that is a redirect: the page leaves,
// and on return Settings (or the gate, once the membership is gone) offers "Finish deleting your
// account" and runs every step while the sign-in is fresh.
//
// s44: every read asks the server (`{ source: 'server' }`) and every delete waits for the server
// (`{ confirm: 'server' }`), so a run on a weak or absent connection never works from this phone's
// cache or leaves deletes queued here. A read or delete that cannot reach the server, or a write still
// waiting before the member or account step, stops the run before the membership goes, with
// CONNECTION_TEXT. Today's photo count stays (no one but the admin may delete it, or a person could
// leave, clear it and rejoin); the run leaves a `left/{uid}` marker for the admin's next cleanup.
import { setAnalyticsAllowed } from '../analytics/core';
import { signOut } from '../onboarding/actions';
import { epochDay } from '../domain/dates';
import { paths } from '../data/core/paths';
import type { Services } from '../data/core/services';
import { hasCode, type Auth, type Query } from '../data/core/store';
import type { Comment, Enquiry, Left, Like, Listing, Ms, Photo, PlantRequest, Post, Report, Tap } from '../domain/types';

export type DeleteServices = Pick<Services, 'store' | 'auth' | 'clock'> & { uid?: string | null };

/**
 * What an Auth may add for Delete (the Firebase adapter has both): when the current sign-in happened,
 * and a sign-in again that keeps the same account. Without `signedInAt` the sign-in counts as old.
 */
export type ReauthAuth = Auth & {
  signedInAt?(): Promise<Ms | null>;
  reauthenticate?(): Promise<void>;
};

/** The steps, in order. Labels are what the screen shows as done or still left. */
export const DELETE_STEPS = [
  { key: 'posts', label: 'Your posts, with the comments and likes under them' },
  { key: 'comments', label: 'Your comments and likes on other posts' },
  { key: 'taps', label: 'Your referral taps' },
  { key: 'enquiries', label: 'Your enquiries, and your name on enquiries you referred' },
  { key: 'listings', label: 'Your listings and seller profile' },
  { key: 'requests', label: 'Your plant requests and mistake reports' },
  { key: 'garden', label: 'Your spaces, plants, care log, light notes and photo help results' },
  { key: 'photos', label: 'Your photos' },
  { key: 'meters', label: 'Your past daily photo counts' },
  { key: 'feedback', label: 'Messages you sent as feedback, with their files' },
  { key: 'profile', label: 'Your counts and profile' },
  { key: 'member', label: 'Your membership' },
  { key: 'account', label: 'Your sign-in record (Google name, email and picture)' },
] as const;

export type DeleteStepKey = (typeof DELETE_STEPS)[number]['key'];

export type DeleteProgress =
  | { kind: 'step'; key: DeleteStepKey; label: string; index: number; total: number }
  | { kind: 'reauth'; text: string };

/**
 * reason: 'sign-in' when signing in again did not finish, 'other-account' when a different account came
 * back, 'connection' when the server could not be reached (s44).
 */
export type DeleteOutcome =
  | { ok: true }
  | { ok: false; failedAt: DeleteStepKey; left: string[]; error: string; reason?: 'sign-in' | 'other-account' | 'connection' };

export const REAUTH_TEXT = 'For your safety, sign in once more to finish';
export const FINISH_TITLE = 'Finish deleting your account';
/** s44: what the screens say when the run stopped for want of a connection. */
export const CONNECTION_TEXT = 'Deleting needs a connection. Part of your data may already be gone. Your account stays until you finish online.';

/** Firebase wants a sign-in from the last 5 minutes; 3 leaves room for the steps themselves. */
export const FRESH_MS = 3 * 60_000;
/** A marker this young, with a fresh sign-in, means the person just came back from signing in: finish at once. */
export const AUTO_FINISH_MS = 10 * 60_000;
/** No meter day is older than this: 1 Sep 2026 (UTC), before the app existed. Same floor as the admin's cleanup. */
export const METER_FLOOR_DAY = epochDay(Date.UTC(2026, 8, 1));

const by = (field: string, uid: string): Query => ({ where: [[field, '==', uid]] });
/** s44: reads come from the server, never this phone's cache. */
const SERVER = { source: 'server' } as const;
/** s44: a delete resolves only once the server has it; offline it refuses before anything is queued. */
const CONFIRM = { confirm: 'server' } as const;

// ---------- the pending-delete marker (localStorage: the uid and the time only) ----------

export const PENDING_DELETE_KEY = 'mal-e-pending-delete';
export type PendingDelete = { uid: string; at: Ms };

function local(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

export function readPendingDelete(): PendingDelete | null {
  try {
    const raw = local()?.getItem(PENDING_DELETE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<PendingDelete>;
    return typeof v.uid === 'string' && v.uid && typeof v.at === 'number' ? { uid: v.uid, at: v.at } : null;
  } catch {
    return null;
  }
}

/** The marker, when it belongs to this person. */
export function pendingDeleteFor(uid: string | null | undefined): PendingDelete | null {
  const m = readPendingDelete();
  return m && uid && m.uid === uid ? m : null;
}

export function markPendingDelete(uid: string, at: Ms): void {
  try {
    local()?.setItem(PENDING_DELETE_KEY, JSON.stringify({ uid, at } satisfies PendingDelete));
  } catch {
    // storage blocked: the run still works on this page, only the return trip loses its reminder
  }
}

export function clearPendingDelete(): void {
  try {
    local()?.removeItem(PENDING_DELETE_KEY);
  } catch {
    // nothing to do
  }
}

// ---------- the run, shared by Settings and the gate ----------

export type DeleteRunState = { running: boolean; progress: DeleteProgress | null; outcome: DeleteOutcome | null };
const IDLE: DeleteRunState = { running: false, progress: null, outcome: null };
let runState: DeleteRunState = IDLE;
let active: Promise<DeleteOutcome> | null = null;
const subscribers = new Set<() => void>();

function setRun(next: Partial<DeleteRunState>): void {
  runState = { ...runState, ...next };
  for (const fn of [...subscribers]) fn();
}

/** For useSyncExternalStore: the current run, and a way to hear about changes. */
export function deleteRunState(): DeleteRunState {
  return runState;
}
export function subscribeDeleteRun(cb: () => void): () => void {
  subscribers.add(cb);
  return () => {
    subscribers.delete(cb);
  };
}
/** Clears a finished run's outcome (the gate's "deleted" screen is done with it). */
export function forgetDeleteOutcome(): void {
  if (!runState.running) setRun(IDLE);
}
export function __resetDeleteForTest(): void {
  active = null;
  runState = IDLE;
  clearPendingDelete();
  for (const fn of [...subscribers]) fn();
}

/** True when the adapter says the sign-in is recent enough for Firebase to delete the account. */
export async function signInIsFresh(s: DeleteServices): Promise<boolean> {
  const auth = s.auth as ReauthAuth;
  if (typeof auth.signedInAt !== 'function') return false;
  try {
    const t = await auth.signedInAt();
    return t !== null && s.clock.now() - t < FRESH_MS;
  } catch {
    return false;
  }
}

/** True when this person came back from signing in to delete: a young marker and a fresh sign-in. */
export async function shouldFinishNow(s: DeleteServices, uid: string | null): Promise<boolean> {
  const m = pendingDeleteFor(uid);
  if (!m || s.clock.now() - m.at >= AUTO_FINISH_MS) return false;
  return signInIsFresh(s);
}

// ---------- the steps ----------

/** Removes every one of the paths, a few at a time, each confirmed by the server. */
async function removeAll(s: DeleteServices, docPaths: string[]): Promise<void> {
  const CHUNK = 10;
  for (let i = 0; i < docPaths.length; i += CHUNK) {
    await Promise.all(docPaths.slice(i, i + CHUNK).map((p) => s.store.remove(p, CONFIRM)));
  }
}

/** s44: the run could not reach the server, or a write of this phone is still waiting for it. */
class NeedsConnection extends Error {
  readonly code = 'unavailable';
  constructor() {
    super(CONNECTION_TEXT);
  }
}

/** Throws NeedsConnection while the store holds a write the server has not confirmed. */
function nothingPending(s: DeleteServices): void {
  if ((s.store.pendingWrites?.() ?? 0) > 0) throw new NeedsConnection();
}

function message(e: unknown): string {
  if (e && typeof e === 'object' && 'code' in e) return String((e as { code: unknown }).code);
  return e instanceof Error ? e.message : String(e);
}

/**
 * Every past meter day of the person. A day holds only `{count}` and the store lists documents without
 * their ids, so the list gives how many there are and the days are found by probing back from
 * yesterday to the floor, stopping once all of them are found.
 */
async function pastMeterDays(s: DeleteServices, uid: string): Promise<string[]> {
  const today = epochDay(s.clock.now());
  const total = (await s.store.list<{ count?: number }>(paths.meterDays(uid), undefined, SERVER)).length;
  if (!total) return [];
  const todayHas = (await s.store.get(paths.meterDay(uid, today), SERVER)) !== null;
  const want = total - (todayHas ? 1 : 0);
  const found: string[] = [];
  const CHUNK = 10;
  for (let d = today - 1; d >= METER_FLOOR_DAY && found.length < want; d -= CHUNK) {
    const days: number[] = [];
    for (let x = d; x > d - CHUNK && x >= METER_FLOOR_DAY; x--) days.push(x);
    const hits = await Promise.all(days.map((x) => s.store.get(paths.meterDay(uid, x), SERVER)));
    days.forEach((x, i) => {
      if (hits[i] !== null) found.push(paths.meterDay(uid, x));
    });
  }
  return found;
}

/** The most chunks one message can name: 3 files of at most 5 chunks. A larger stored number is not believed. */
const MAX_CHUNKS_PER_FILE = 5;
const MAX_FILES_PER_MESSAGE = 3;

/** s61: every chunk document a stored message names, `feedback/{id}/files/{file}-{chunk}`. */
export function feedbackChunkPaths(id: string, files: unknown): string[] {
  const list = Array.isArray(files) ? files.slice(0, MAX_FILES_PER_MESSAGE) : [];
  const out: string[] = [];
  list.forEach((f, k) => {
    const n = f && typeof f === 'object' ? (f as { chunks?: unknown }).chunks : 0;
    const chunks = typeof n === 'number' && Number.isSafeInteger(n) && n > 0 ? Math.min(n, MAX_CHUNKS_PER_FILE) : 0;
    for (let c = 0; c < chunks; c++) out.push(`${paths.feedbackFiles(id)}/${k}-${c}`);
  });
  return out;
}

async function runStep(s: DeleteServices, uid: string, key: DeleteStepKey): Promise<void> {
  const { store } = s;
  switch (key) {
    case 'posts': {
      const posts = (await store.list<Post>(paths.posts, by('by', uid), SERVER)).filter((p) => p.by === uid);
      for (const p of posts) {
        // Firestore keeps subcollections when a parent goes, so the author clears them first.
        const comments = await store.list<Comment>(paths.comments(p.id), undefined, SERVER);
        await removeAll(s, comments.map((c) => `${paths.comments(p.id)}/${c.id}`));
        const likes = await store.list<Like>(paths.likes(p.id), undefined, SERVER);
        await removeAll(s, likes.map((l) => paths.like(p.id, l.by)));
        await store.remove(paths.post(p.id), CONFIRM);
      }
      return;
    }
    case 'comments': {
      const comments = (await store.listGroup<Comment>('comments', by('by', uid), SERVER)).filter((c) => c.by === uid);
      await removeAll(s, comments.map((c) => c._path));
      const likes = (await store.listGroup<Like>('likes', by('by', uid), SERVER)).filter((l) => l.by === uid);
      await removeAll(s, likes.map((l) => l._path));
      return;
    }
    case 'taps': {
      const taps = (await store.list<Tap>(paths.taps, by('by', uid), SERVER)).filter((t) => t.by === uid);
      await removeAll(s, taps.map((t) => `${paths.taps}/${t.id}`));
      return;
    }
    case 'enquiries': {
      const asBuyer = await store.list<Enquiry>(paths.enquiries, by('buyer', uid), SERVER);
      const asSeller = await store.list<Enquiry>(paths.enquiries, by('seller', uid), SERVER);
      const ids = new Set([...asBuyer, ...asSeller].filter((e) => e.buyer === uid || e.seller === uid).map((e) => e.id));
      await removeAll(s, [...ids].map((id) => `${paths.enquiries}/${id}`));
      // Enquiries this person referred stay with the buyer and seller; only the person's name comes off.
      // A patch has no server confirm; one still waiting stops the run at the member step (nothingPending).
      const referred = (await store.list<Enquiry>(paths.enquiries, by('ref.by', uid), SERVER)).filter((e) => e.ref?.by === uid && !ids.has(e.id));
      for (const e of referred) await store.patch(`${paths.enquiries}/${e.id}`, { ref: undefined });
      return;
    }
    case 'listings': {
      const listings = (await store.list<Listing>(paths.listings, by('seller', uid), SERVER)).filter((l) => l.seller === uid);
      await removeAll(s, listings.map((l) => `${paths.listings}/${l.id}`));
      await store.remove(paths.seller(uid), CONFIRM);
      return;
    }
    case 'requests': {
      const reqs = (await store.list<PlantRequest>(paths.plantRequests, by('by', uid), SERVER)).filter((r) => r.by === uid);
      await removeAll(s, reqs.map((r) => `${paths.plantRequests}/${r.id}`));
      const reports = (await store.list<Report>(paths.reports, by('by', uid), SERVER)).filter((r) => r.by === uid);
      await removeAll(s, reports.map((r) => `${paths.reports}/${r.id}`));
      return;
    }
    case 'garden': {
      for (const col of [paths.events(uid), paths.observations(uid), paths.health(uid), paths.plants(uid), paths.spaces(uid)]) {
        const rows = await store.list<{ id: string }>(col, undefined, SERVER);
        await removeAll(s, rows.map((r) => `${col}/${r.id}`));
      }
      return;
    }
    case 'photos': {
      // The rules let a query on owner == the caller read only the caller's photos.
      const photos = (await store.list<Photo>(paths.photos, by('owner', uid), SERVER)).filter((p) => p.owner === uid);
      await removeAll(s, photos.map((p) => paths.photo(p.id)));
      return;
    }
    case 'meters': {
      // Every past day, however old. Today's count stays: only the admin may delete it, or a person
      // could reset the day's ceiling. The member step leaves a marker so the admin's cleanup finds it.
      await removeAll(s, await pastMeterDays(s, uid));
      return;
    }
    case 'feedback': {
      // s61: each message the person sent, its file chunks first (the chunk rule reads the message to
      // see whose it is), then the message. Chunk ids come from the message's files list, so the
      // sub-collection is never listed; a chunk already gone (an earlier run cut off) is fine.
      const messages = (await store.list<{ id?: unknown; senderUid?: unknown; files?: unknown }>(paths.feedback, by('senderUid', uid), SERVER)).filter(
        (m) => m.senderUid === uid && typeof m.id === 'string' && m.id !== '',
      );
      for (const m of messages) {
        const id = m.id as string;
        for (const chunk of feedbackChunkPaths(id, m.files)) {
          try {
            await store.remove(chunk, CONFIRM);
          } catch (e) {
            if (!hasCode(e, 'not-found')) throw e;
          }
        }
        await store.remove(paths.feedbackMessage(id), CONFIRM);
      }
      // The day's count. The rules let its owner delete it once it is a day old; a younger one stays, or
      // leaving and coming back would reset the day's five, and the admin's cleanup of leavers removes it.
      try {
        await store.remove(paths.feedbackRate(uid), CONFIRM);
      } catch (e) {
        if (!hasCode(e, 'permission-denied') && !hasCode(e, 'not-found')) throw e;
      }
      return;
    }
    case 'profile': {
      await store.remove(paths.stat(uid), CONFIRM);
      await store.remove(paths.user(uid), CONFIRM);
      return;
    }
    case 'member': {
      // s44, s48: the marker for today's count, written while the person is still a member (the rules
      // allow only that). `set` creates it or moves an earlier run's marker to today, so a Delete retried
      // on a later day marks the day it ends on. The rules take the phone's day within one day of the
      // server's. A refusal (rules not yet deployed, or a clock further off) skips the marker and the run
      // goes on.
      const mark: Left = { uid, day: String(epochDay(s.clock.now())) };
      try {
        await store.set(paths.leaver(uid), mark);
      } catch (e) {
        if (!hasCode(e, 'permission-denied')) throw e;
      }
      nothingPending(s);
      await store.remove(paths.member(uid), CONFIRM);
      return;
    }
    case 'account': {
      try {
        await s.auth.deleteAccount();
      } catch (e) {
        if (!hasCode(e, 'requires-recent-login')) throw e;
        throw new ReauthNeeded();
      }
      return;
    }
  }
}

class ReauthNeeded extends Error {
  readonly code = 'requires-recent-login';
  constructor() {
    super(REAUTH_TEXT);
  }
}

class SignInFailed extends Error {
  constructor(readonly reason: 'sign-in' | 'other-account', readonly cause?: unknown) {
    super(reason === 'other-account' ? 'other-account' : message(cause));
  }
}

/**
 * Signs in again as the same person. With a redirect the page leaves here and this never resolves;
 * the marker set first brings the person back to finish.
 */
async function signInAgain(s: DeleteServices, uid: string, onProgress?: (p: DeleteProgress) => void): Promise<void> {
  markPendingDelete(uid, s.clock.now());
  const p: DeleteProgress = { kind: 'reauth', text: REAUTH_TEXT };
  setRun({ progress: p });
  onProgress?.(p);
  const auth = s.auth as ReauthAuth;
  try {
    if (typeof auth.reauthenticate === 'function') await auth.reauthenticate();
    else await auth.signIn();
  } catch (e) {
    const code = (e as { code?: unknown })?.code;
    throw new SignInFailed(code === 'auth/user-mismatch' ? 'other-account' : 'sign-in', e);
  }
  if (s.auth.user()?.uid !== uid) throw new SignInFailed('other-account');
}

/** True when the documents are gone already (the membership goes last of them), so only the sign-in record is left. */
async function onlyAccountLeft(s: DeleteServices, uid: string): Promise<boolean> {
  // From the server: a cached answer could say the membership is gone while it is still there.
  try {
    if ((await s.store.get(paths.member(uid), SERVER)) !== null) return false;
  } catch {
    return false;
  }
  try {
    // An admin counts as a member without a members document, so an admin runs every step.
    if ((await s.store.get(paths.admin(uid), SERVER)) !== null) return false;
  } catch (e) {
    // refused: not an admin. Unreachable: run every step, and the first read stops the run.
    if (hasCode(e, 'unavailable')) return false;
  }
  return true;
}

async function run(s: DeleteServices, onProgress?: (p: DeleteProgress) => void): Promise<DeleteOutcome> {
  setAnalyticsAllowed(false);
  const uid = s.uid ?? s.auth.user()?.uid ?? null;
  if (!uid) return { ok: false, failedAt: DELETE_STEPS[0].key, left: DELETE_STEPS.map((x) => x.label), error: 'Not signed in' };
  const total = DELETE_STEPS.length;
  const start = (await onlyAccountLeft(s, uid)) ? total - 1 : 0;
  const failAt = (i: number, e: unknown): DeleteOutcome => {
    const out: DeleteOutcome = { ok: false, failedAt: DELETE_STEPS[i]!.key, left: DELETE_STEPS.slice(i).map((x) => x.label), error: message(e) };
    if (e instanceof SignInFailed) out.reason = e.reason;
    else if (hasCode(e, 'unavailable')) out.reason = 'connection';
    return out;
  };

  // Sign in again before anything is removed, unless the sign-in is fresh already.
  if (!(await signInIsFresh(s))) {
    try {
      await signInAgain(s, uid, onProgress);
    } catch (e) {
      // Nothing was removed yet, so nothing waits to be finished.
      if (start === 0) clearPendingDelete();
      return failAt(start, e);
    }
  }
  markPendingDelete(uid, s.clock.now());

  for (let i = start; i < total; i++) {
    const step = DELETE_STEPS[i]!;
    const p: DeleteProgress = { kind: 'step', key: step.key, label: step.label, index: i, total };
    setRun({ progress: p });
    onProgress?.(p);
    try {
      // s44: nothing of this phone's may still wait for the server when the membership or the sign-in
      // record goes: once either is gone, a queued delete can never land.
      if (step.key === 'member' || step.key === 'account') nothingPending(s);
      try {
        await runStep(s, uid, step.key);
      } catch (e) {
        if (!(e instanceof ReauthNeeded)) throw e;
        // The steps took longer than Firebase allows: sign in once more, then try the last step again.
        await signInAgain(s, uid, onProgress);
        nothingPending(s);
        await s.auth.deleteAccount();
      }
    } catch (e) {
      return failAt(i, e);
    }
  }
  clearPendingDelete();
  try {
    await signOut(s.auth);
  } catch {
    // The sign-in record is gone already; the session ends on its own.
  }
  return { ok: true };
}

/**
 * Deletes everything the person owns, then the sign-in record, then signs out. Analytics goes off
 * on this phone before the first delete. On a failure it stops and says what is left; running it
 * again is safe. A second call while one runs gets the same run.
 */
export function deleteEverything(s: DeleteServices, onProgress?: (p: DeleteProgress) => void): Promise<DeleteOutcome> {
  if (active) return active;
  setRun({ running: true, progress: null, outcome: null });
  const p = run(s, onProgress).then(
    (outcome) => outcome,
    (e: unknown): DeleteOutcome => ({ ok: false, failedAt: DELETE_STEPS[0].key, left: DELETE_STEPS.map((x) => x.label), error: message(e) }),
  );
  active = p;
  void p.then((outcome) => {
    if (active === p) active = null;
    setRun({ running: false, progress: null, outcome });
  });
  return p;
}
