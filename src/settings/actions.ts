// The writes behind Settings, kept apart from the screen so tests can call them.
import { setAnalyticsAllowed, track } from '../analytics/core';
import { cityRecord } from '../onboarding';
import { newId } from '../domain/ids';
import { paths } from '../data/core/paths';
import type { Services } from '../data/core/services';
import type { City, Report } from '../domain/types';

type Svc = Pick<Services, 'store' | 'auth' | 'clock'> & { uid?: string | null };

function needUid(s: Svc): string {
  const uid = s.uid ?? s.auth.user()?.uid ?? null;
  if (!uid) throw new Error('Not signed in');
  return uid;
}

/** Saves the new city on the profile (the listed city's fields, coordinates to 2 decimals). */
export async function changeCity(s: Svc, c: City): Promise<City> {
  const uid = needUid(s);
  const city = cityRecord(c);
  await s.store.patch(paths.user(uid), { city });
  return city;
}

export function cityChangedText(city: Pick<City, 'name'>): string {
  return `Your tasks now follow ${city.name}'s climate`;
}

/** The "Share usage counts" switch: the profile first, then sending on this phone. */
export async function setUsageCounts(s: Svc, on: boolean): Promise<void> {
  const uid = needUid(s);
  await s.store.patch(paths.user(uid), { analyticsOn: on });
  setAnalyticsAllowed(on);
}

/** About's Report a mistake: a guide report aimed at "about", with the text as the reason. */
export async function reportAbout(s: Svc, text: string): Promise<Report | null> {
  const uid = needUid(s);
  const reason = text.trim().slice(0, 1000);
  if (!reason) return null;
  const r: Report = { id: newId(), by: uid, targetType: 'guide', targetId: 'about', reason, status: 'open', createdAt: s.clock.now() };
  await s.store.put(paths.reports, r);
  track('report_mistake', { where: 'about' });
  return r;
}
