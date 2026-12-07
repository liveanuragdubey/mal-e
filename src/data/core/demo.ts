// Demo mode: `/?demo=1` runs on the local store in its own database (`mal-e-demo`) with a demo user
// who carries no real name. `seedMinimal()` is the built-in seed; s22 replaces it with registerDemoSeed.

import { addDays, dayString, daysBetween } from '../../domain/dates';
import type { City, Ms, PlantEntry, Profile, Space } from '../../domain/types';
import { paths } from './paths';
import type { AuthUser, Store } from './store';

export const DEMO_UID = 'demo-user';
export const DEMO_USER: AuthUser = { uid: DEMO_UID, displayName: 'Demo' };

export const GURUGRAM: City = { id: 'gurugram', name: 'Gurugram', state: 'Haryana', lat: 28.46, lng: 77.03, zone: 'north-plains' };

/** Writes the demo data into an empty store. */
export type DemoSeed = (store: Store, now: Ms) => Promise<void>;

let registered: DemoSeed | null = null;
let registeredVersion: number | null = null;

/** Replaces the built-in seedMinimal() (s22's full Solace 2BHK seed). */
export function registerDemoSeed(fn: DemoSeed, version?: number): void {
  registered = fn;
  registeredVersion = version ?? null;
}

export function currentDemoSeed(): DemoSeed {
  return registered ?? seedMinimal;
}

const DAY = 86_400_000;

/** The minimal demo: the profile, two north-facing balconies and three shade-tolerant plants. */
export async function seedMinimal(store: Store, now: Ms): Promise<void> {
  const profile: Profile = {
    uid: DEMO_UID,
    displayName: 'Demo',
    city: GURUGRAM,
    consentAt: now,
    analyticsOn: false, // the demo never sends analytics
    isSeller: false,
    createdAt: now,
  };
  await store.set(paths.user(DEMO_UID), profile);

  const spaces: Space[] = [
    { id: 'living-balcony', name: 'Living balcony', kind: 'balcony', facing: 'N', openness: 'open', createdAt: now, updatedAt: now },
    { id: 'guest-balcony', name: 'Guest room balcony', kind: 'balcony', facing: 'N', openness: 'open', createdAt: now, updatedAt: now },
  ];
  for (const s of spaces) await store.put(paths.spaces(DEMO_UID), s);

  const plant = (catalogId: string, spaceId: string, daysAgo: number): PlantEntry => ({
    id: `demo-${catalogId}`,
    catalogId,
    status: 'have',
    spaceId,
    acquiredOn: dayString(now - daysAgo * DAY),
    waterAdjDays: 0,
    createdAt: now - daysAgo * DAY,
    updatedAt: now - daysAgo * DAY,
  });
  const plants = [plant('money-plant', 'living-balcony', 90), plant('peace-lily', 'living-balcony', 45), plant('snake-plant', 'guest-balcony', 120)];
  for (const p of plants) await store.put(paths.plants(DEMO_UID), p);
}

/**
 * The demo seed's version. Raise it whenever the seed's content changes (wave 13 moved the floor
 * plan's labels and pins: version 2), so a returning visitor's stored demo is seeded again.
 */
export const DEMO_SEED_VERSION = 2;


/** The version of the seed in use: the one given to registerDemoSeed, or DEMO_SEED_VERSION. */
export function currentDemoSeedVersion(): number {
  return Math.max(registeredVersion ?? 0, DEMO_SEED_VERSION);
}

/** Where the demo database keeps when, and from which seed version, it was seeded. */
export const DEMO_META_PATH = 'appState/demoSeed';
export type DemoMeta = { version: number; seededAt: Ms };

type MaybeSized = Store & { size?: () => Promise<number>; clear?: () => Promise<void> };

async function writeMeta(store: Store, now: Ms): Promise<void> {
  const meta: DemoMeta = { version: currentDemoSeedVersion(), seededAt: now };
  await store.set(DEMO_META_PATH, meta);
}

async function seedFresh(store: MaybeSized, now: Ms): Promise<void> {
  await currentDemoSeed()(store, now);
  await writeMeta(store, now);
}

/**
 * Opens the demo database. An empty one is seeded. One stored from an older seed version (or with
 * no version at all) is wiped and seeded again. One on the current version that was seeded on an
 * earlier day has its dates moved forward by the whole days since, so Today looks as it did on the
 * first visit. Returns true when it seeded.
 */
export async function ensureDemoSeed(store: MaybeSized, now: Ms): Promise<boolean> {
  const empty = store.size ? (await store.size()) === 0 : (await store.get(paths.user(DEMO_UID))) === null;
  if (empty) {
    await seedFresh(store, now);
    return true;
  }
  const meta = await store.get<DemoMeta>(DEMO_META_PATH);
  if ((!meta || meta.version < currentDemoSeedVersion()) && store.clear) {
    await store.clear();
    await seedFresh(store, now);
    return true;
  }
  const seededAt = meta?.seededAt ?? now;
  const days = daysBetween(dayString(seededAt), dayString(now));
  if (days >= 1) await shiftDemoDates(store, days, now);
  if (!meta || days >= 1) await store.set(DEMO_META_PATH, { version: meta?.version ?? currentDemoSeedVersion(), seededAt: meta ? seededAt + days * DAY : now } satisfies DemoMeta);
  return false;
}

const MS_FIELDS = ['at', 'createdAt', 'updatedAt', 'consentAt', 'joinedAt'] as const;
const DAY_FIELDS = ['acquiredOn', 'lastActiveDay'] as const;

/** A copy of the record with its instants and day strings moved forward; instants never pass now. */
function shifted<T extends Record<string, unknown>>(doc: T, days: number, now: Ms): T {
  const out: Record<string, unknown> = { ...doc };
  for (const k of MS_FIELDS) {
    const v = out[k];
    if (typeof v === 'number') out[k] = Math.min(v + days * DAY, now);
  }
  for (const k of DAY_FIELDS) {
    const v = out[k];
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) {
      const moved = addDays(v, days);
      out[k] = moved > dayString(now) ? dayString(now) : moved;
    }
  }
  return out as T;
}

type Rec = Record<string, unknown> & { id: string };

/**
 * Moves every date in the demo database forward by whole calendar days: the demo person's records
 * (profile, spaces, plants, care events, light observations, health records, stats) and the shared
 * demo records (sellers, listings, posts, their comments and likes, enquiries, taps, requests).
 */
export async function shiftDemoDates(store: Store, days: number, now: Ms): Promise<void> {
  if (days <= 0) return;
  const uid = DEMO_UID;
  const profile = await store.get<Record<string, unknown>>(paths.user(uid));
  if (profile) await store.set(paths.user(uid), shifted(profile, days, now));
  const stats = await store.get<Record<string, unknown>>(paths.stat(uid));
  if (stats) await store.set(paths.stat(uid), shifted(stats, days, now));
  const cols = [
    paths.spaces(uid),
    paths.plants(uid),
    paths.events(uid),
    paths.observations(uid),
    paths.health(uid),
    paths.listings,
    paths.posts,
    paths.enquiries,
    paths.taps,
    paths.plantRequests,
  ];
  for (const col of cols) {
    for (const doc of await store.list<Rec>(col)) await store.put(col, shifted(doc, days, now));
  }
  for (const s of await store.list<Record<string, unknown>>(paths.sellers)) {
    const id = typeof s.uid === 'string' ? s.uid : null;
    if (id) await store.set(paths.seller(id), shifted(s, days, now));
  }
  for (const group of ['comments', 'likes'] as const) {
    for (const row of await store.listGroup<Record<string, unknown>>(group)) {
      const { _path, ...doc } = row;
      await store.set(_path, shifted(doc, days, now));
    }
  }
}

/** Reset demo: wipes the demo database and seeds it again. Only for the demo's local store. */
export async function resetDemo(store: Store & { clear: () => Promise<void> }, now: Ms): Promise<void> {
  await store.clear();
  await seedFresh(store, now);
}

const DEMO_FLAG = 'mal-e-demo';

function safeSession(): Storage | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

/**
 * True for `?demo=1`. The flag is kept for the tab's session, so a reload on /garden (where the
 * router dropped the query) stays in the demo; `?demo=0` leaves it.
 */
export function isDemoAddress(search: string, storage: Storage | null = safeSession()): boolean {
  const v = new URLSearchParams(search).get('demo');
  try {
    if (v === '1') storage?.setItem(DEMO_FLAG, '1');
    if (v === '0') storage?.removeItem(DEMO_FLAG);
    return v === '1' || (v !== '0' && storage?.getItem(DEMO_FLAG) === '1');
  } catch {
    return v === '1';
  }
}

/** Where Leave the demo goes: Welcome, with the demo flag cleared. */
export const LEAVE_DEMO_URL = '/?demo=0';

/**
 * Leave the demo: clears the session's demo flag and opens `/?demo=0` with a full page load, so the
 * services are built again off the demo. Works in the Home Screen app, which has no address bar.
 */
export function leaveDemo(storage: Storage | null = safeSession(), go: (url: string) => void = (url) => window.location.assign(url)): void {
  try {
    storage?.removeItem(DEMO_FLAG);
  } catch {
    // The address's ?demo=0 clears it on the next load anyway.
  }
  go(LEAVE_DEMO_URL);
}
