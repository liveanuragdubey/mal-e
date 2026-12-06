// touchActive: marks today as an active day in stats/{uid}, so the admin's "active in the last 7 days"
// counts people who only log care. Creates the document with zero counts when it is missing.

import { dayString } from '../../domain/dates';
import type { Ms, Stats } from '../../domain/types';
import { paths } from './paths';
import type { Store } from './store';

export type StatsServices = { store: Store; uid: string | null; clock: { now(): Ms } };

export async function touchActive(services: StatsServices): Promise<void> {
  const { store, uid, clock } = services;
  if (!uid) return;
  const today = dayString(clock.now());
  const path = paths.stat(uid);
  const cur = await store.get<Stats>(path);
  if (cur) {
    if (cur.lastActiveDay === today) return;
    await store.set(path, { ...cur, lastActiveDay: today });
  } else {
    const fresh: Stats = { have: 0, planned: 0, gone: 0, lastActiveDay: today };
    await store.set(path, fresh);
  }
}
