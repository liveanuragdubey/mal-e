// Demo mode: `/?demo=1` runs on the local store in its own database (`mal-e-demo`) with a demo user
// who carries no real name. `seedMinimal()` is the built-in seed; s22 replaces it with registerDemoSeed.

import { dayString } from '../../domain/dates';
import type { City, Ms, PlantEntry, Profile, Space } from '../../domain/types';
import { paths } from './paths';
import type { AuthUser, Store } from './store';

export const DEMO_UID = 'demo-user';
export const DEMO_USER: AuthUser = { uid: DEMO_UID, displayName: 'Demo' };

export const GURUGRAM: City = { id: 'gurugram', name: 'Gurugram', state: 'Haryana', lat: 28.46, lng: 77.03, zone: 'north-plains' };

/** Writes the demo data into an empty store. */
export type DemoSeed = (store: Store, now: Ms) => Promise<void>;

let registered: DemoSeed | null = null;

/** Replaces the built-in seedMinimal() (s22's full Solace 2BHK seed). */
export function registerDemoSeed(fn: DemoSeed): void {
  registered = fn;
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

type MaybeSized = Store & { size?: () => Promise<number> };

/** Runs the demo seed once, when the store is empty. Returns true when it seeded. */
export async function ensureDemoSeed(store: MaybeSized, now: Ms): Promise<boolean> {
  const empty = store.size ? (await store.size()) === 0 : (await store.get(paths.user(DEMO_UID))) === null;
  if (!empty) return false;
  await currentDemoSeed()(store, now);
  return true;
}

/** Reset demo: wipes the demo database and seeds it again. Only for the demo's local store. */
export async function resetDemo(store: Store & { clear: () => Promise<void> }, now: Ms): Promise<void> {
  await store.clear();
  await currentDemoSeed()(store, now);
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
