// touchActive: marks today as an active day in stats/{uid}, so the admin's "active in the last 7 days"
// counts people who only log care or only open the app (App.tsx calls it once a day on open).
// It patches lastActiveDay alone, so it never writes back counts from a stale copy; it creates the
// document with zero counts only when it is missing.

import { dayString } from '../../domain/dates';
import type { Ms, Stats } from '../../domain/types';
import { paths } from './paths';
import { hasCode, type Store } from './store';

export type StatsServices = { store: Store; uid: string | null; clock: { now(): Ms } };

export async function touchActive(services: StatsServices): Promise<void> {
  const { store, uid, clock } = services;
  if (!uid) return;
  const today = dayString(clock.now());
  const path = paths.stat(uid);
  const cur = await store.get<Stats>(path);
  if (cur?.lastActiveDay === today) return;
  if (cur) {
    try {
      await store.patch(path, { lastActiveDay: today });
      return;
    } catch (e) {
      if (!hasCode(e, 'not-found')) throw e;
    }
  }
  const fresh: Stats = { have: 0, planned: 0, gone: 0, lastActiveDay: today };
  await store.set(path, fresh);
}
