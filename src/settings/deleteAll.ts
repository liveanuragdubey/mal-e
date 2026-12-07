// Delete my account (R-33, PRD section 7). The order survives a cut-off: children before parents,
// the profile and `members/{uid}` last of the documents (the rules need membership for every other
// delete), then the sign-in record. Every step lists what is still there, so running it again after a
// failure picks up where it stopped.
import { setAnalyticsAllowed } from '../analytics/core';
import { signOut } from '../onboarding';
import { epochDay } from '../domain/dates';
import { paths } from '../data/core/paths';
import type { Services } from '../data/core/services';
import { hasCode, type Query } from '../data/core/store';
import type { Comment, Enquiry, Like, Listing, Photo, PlantRequest, Post, Report, Tap } from '../domain/types';

export type DeleteServices = Pick<Services, 'store' | 'auth' | 'clock'> & { uid?: string | null };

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
  { key: 'profile', label: 'Your counts and profile' },
  { key: 'member', label: 'Your membership' },
  { key: 'account', label: 'Your sign-in record (Google name, email and picture)' },
] as const;

export type DeleteStepKey = (typeof DELETE_STEPS)[number]['key'];

export type DeleteProgress =
  | { kind: 'step'; key: DeleteStepKey; label: string; index: number; total: number }
  | { kind: 'reauth'; text: string };

export type DeleteOutcome =
  | { ok: true }
  | { ok: false; failedAt: DeleteStepKey; left: string[]; error: string };

export const REAUTH_TEXT = 'For your safety, sign in once more to finish';

/** How far back past meter days are removed; older ones go with the admin's 60-day cleanup. */
const METER_DAYS_BACK = 70;

const by = (field: string, uid: string): Query => ({ where: [[field, '==', uid]] });

/** Removes every one of the paths, a few at a time. */
async function removeAll(s: DeleteServices, docPaths: string[]): Promise<void> {
  const CHUNK = 10;
  for (let i = 0; i < docPaths.length; i += CHUNK) {
    await Promise.all(docPaths.slice(i, i + CHUNK).map((p) => s.store.remove(p)));
  }
}

function message(e: unknown): string {
  if (e && typeof e === 'object' && 'code' in e) return String((e as { code: unknown }).code);
  return e instanceof Error ? e.message : String(e);
}

async function runStep(s: DeleteServices, uid: string, key: DeleteStepKey): Promise<void> {
  const { store } = s;
  switch (key) {
    case 'posts': {
      const posts = (await store.list<Post>(paths.posts, by('by', uid))).filter((p) => p.by === uid);
      for (const p of posts) {
        // Firestore keeps subcollections when a parent goes, so the author clears them first.
        const comments = await store.list<Comment>(paths.comments(p.id));
        await removeAll(s, comments.map((c) => `${paths.comments(p.id)}/${c.id}`));
        const likes = await store.list<Like>(paths.likes(p.id));
        await removeAll(s, likes.map((l) => paths.like(p.id, l.by)));
        await store.remove(paths.post(p.id));
      }
      return;
    }
    case 'comments': {
      const comments = (await store.listGroup<Comment>('comments', by('by', uid))).filter((c) => c.by === uid);
      await removeAll(s, comments.map((c) => c._path));
      const likes = (await store.listGroup<Like>('likes', by('by', uid))).filter((l) => l.by === uid);
      await removeAll(s, likes.map((l) => l._path));
      return;
    }
    case 'taps': {
      const taps = (await store.list<Tap>(paths.taps, by('by', uid))).filter((t) => t.by === uid);
      await removeAll(s, taps.map((t) => `${paths.taps}/${t.id}`));
      return;
    }
    case 'enquiries': {
      const asBuyer = await store.list<Enquiry>(paths.enquiries, by('buyer', uid));
      const asSeller = await store.list<Enquiry>(paths.enquiries, by('seller', uid));
      const ids = new Set([...asBuyer, ...asSeller].filter((e) => e.buyer === uid || e.seller === uid).map((e) => e.id));
      await removeAll(s, [...ids].map((id) => `${paths.enquiries}/${id}`));
      // Enquiries this person referred stay with the buyer and seller; only the person's name comes off.
      const referred = (await store.list<Enquiry>(paths.enquiries, by('ref.by', uid))).filter((e) => e.ref?.by === uid && !ids.has(e.id));
      for (const e of referred) await store.patch(`${paths.enquiries}/${e.id}`, { ref: undefined });
      return;
    }
    case 'listings': {
      const listings = (await store.list<Listing>(paths.listings, by('seller', uid))).filter((l) => l.seller === uid);
      await removeAll(s, listings.map((l) => `${paths.listings}/${l.id}`));
      await store.remove(paths.seller(uid));
      return;
    }
    case 'requests': {
      const reqs = (await store.list<PlantRequest>(paths.plantRequests, by('by', uid))).filter((r) => r.by === uid);
      await removeAll(s, reqs.map((r) => `${paths.plantRequests}/${r.id}`));
      const reports = (await store.list<Report>(paths.reports, by('by', uid))).filter((r) => r.by === uid);
      await removeAll(s, reports.map((r) => `${paths.reports}/${r.id}`));
      return;
    }
    case 'garden': {
      for (const col of [paths.events(uid), paths.observations(uid), paths.health(uid), paths.plants(uid), paths.spaces(uid)]) {
        const rows = await store.list<{ id: string }>(col);
        await removeAll(s, rows.map((r) => `${col}/${r.id}`));
      }
      return;
    }
    case 'photos': {
      // The rules let a query on owner == the caller read only the caller's photos.
      const photos = (await store.list<Photo>(paths.photos, by('owner', uid))).filter((p) => p.owner === uid);
      await removeAll(s, photos.map((p) => paths.photo(p.id)));
      return;
    }
    case 'meters': {
      // Meter days carry no id field, so the past days are removed by number; a missing one is a no-op.
      // Today's count stays: the rules refuse it, and the admin's cleanup removes it.
      const today = epochDay(s.clock.now());
      const days: string[] = [];
      for (let d = today - METER_DAYS_BACK; d < today; d++) days.push(paths.meterDay(uid, d));
      await removeAll(s, days);
      return;
    }
    case 'profile': {
      await store.remove(paths.stat(uid));
      await store.remove(paths.user(uid));
      return;
    }
    case 'member': {
      await store.remove(paths.member(uid));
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

/**
 * Deletes everything the person owns, then the sign-in record, then signs out. Analytics goes off
 * on this phone before the first delete. On a failure it stops and says what is left; running it
 * again is safe.
 */
export async function deleteEverything(s: DeleteServices, onProgress?: (p: DeleteProgress) => void): Promise<DeleteOutcome> {
  setAnalyticsAllowed(false);
  const uid = s.uid ?? s.auth.user()?.uid ?? null;
  if (!uid) return { ok: false, failedAt: DELETE_STEPS[0].key, left: DELETE_STEPS.map((x) => x.label), error: 'Not signed in' };
  const total = DELETE_STEPS.length;
  for (let i = 0; i < total; i++) {
    const step = DELETE_STEPS[i]!;
    onProgress?.({ kind: 'step', key: step.key, label: step.label, index: i, total });
    try {
      try {
        await runStep(s, uid, step.key);
      } catch (e) {
        if (!(e instanceof ReauthNeeded)) throw e;
        // An old session: sign in once more, then try the last step again.
        onProgress?.({ kind: 'reauth', text: REAUTH_TEXT });
        await s.auth.signIn();
        await s.auth.deleteAccount();
      }
    } catch (e) {
      return { ok: false, failedAt: step.key, left: DELETE_STEPS.slice(i).map((x) => x.label), error: message(e) };
    }
  }
  try {
    await signOut(s.auth);
  } catch {
    // The sign-in record is gone already; the session ends on its own.
  }
  return { ok: true };
}
