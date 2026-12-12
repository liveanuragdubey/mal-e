// The writes behind the onboarding steps, kept apart from the screens so tests can call them.
import { setAnalyticsAllowed, track } from '../analytics/core';
import { ANALYTICS_DEFAULT } from '../config/app';
import { paths } from '../data/core/paths';
import type { Services } from '../data/core/services';
import type { Auth } from '../data/core/store';
import type { City, Profile } from '../domain/types';
import { clearFeedbackDraft } from '../feedback';

type Svc = Pick<Services, 'store' | 'auth' | 'clock'>;

/** Codes are typed by hand from a message: trimmed, inner spaces dropped, upper-cased. */
export function normalizeCode(raw: string): string {
  return raw.replace(/\s+/g, '').toUpperCase();
}

/** Writes members/{uid}. The rules accept it only for an active invite; a refusal is the only signal. */
export async function joinWithCode(s: Svc, uid: string, raw: string): Promise<'ok' | 'empty' | 'refused'> {
  const code = normalizeCode(raw);
  if (!code) return 'empty';
  try {
    // `uid` too: the Store lists documents without their ids, and the admin's 60-day counts cleanup reads it (s39).
    await s.store.set(paths.member(uid), { code, joinedAt: s.clock.now(), uid });
  } catch {
    return 'refused';
  }
  track('invite_ok');
  return 'ok';
}

/** The consent step: saves consentAt with analyticsOn (D15: on, only Settings has the switch), creating the profile if missing. */
export async function saveConsent(s: Svc, profile: Profile | null): Promise<void> {
  const user = s.auth.user();
  if (!user) throw new Error('Not signed in');
  const now = s.clock.now();
  const path = paths.user(user.uid);
  const existing = profile ?? (await s.store.get<Profile>(path));
  if (existing) {
    await s.store.patch(path, { consentAt: now, analyticsOn: ANALYTICS_DEFAULT });
  } else {
    const fresh: Profile = {
      uid: user.uid,
      displayName: user.displayName,
      city: null,
      consentAt: now,
      analyticsOn: ANALYTICS_DEFAULT,
      isSeller: false,
      createdAt: now,
    };
    // Firestore refuses undefined fields: add photoUrl only when there is one.
    if (user.photoUrl) fresh.photoUrl = user.photoUrl;
    await s.store.set(path, fresh);
  }
  track('consent_done');
  setAnalyticsAllowed(ANALYTICS_DEFAULT);
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The city as stored: the listed city's own fields and coordinates (2 decimals), never the phone's. */
export function cityRecord(c: City): City {
  return { id: c.id, name: c.name, state: c.state, lat: round2(c.lat), lng: round2(c.lng), zone: c.zone };
}

export async function saveCity(s: Svc, profile: Profile | null, c: City, how: 'search' | 'location'): Promise<City> {
  const user = s.auth.user();
  if (!user) throw new Error('Not signed in');
  const city = cityRecord(c);
  const path = paths.user(user.uid);
  const existing = profile ?? (await s.store.get<Profile>(path));
  if (existing) {
    await s.store.patch(path, { city });
  } else {
    const now = s.clock.now();
    const fresh: Profile = {
      uid: user.uid,
      displayName: user.displayName,
      city,
      consentAt: null,
      analyticsOn: null,
      isSeller: false,
      createdAt: now,
    };
    if (user.photoUrl) fresh.photoUrl = user.photoUrl;
    await s.store.set(path, fresh);
  }
  track('city_set', { city: city.name, how });
  return city;
}

/** Sign-out: analytics off on this phone first (it clears the `_ga` cookies), the Feedback draft cleared, then the session. */
export async function signOut(auth: Pick<Auth, 'signOut'>): Promise<void> {
  setAnalyticsAllowed(false);
  forgetSignInMethod();
  clearFeedbackDraft();
  await auth.signOut();
}

// sign_in_done is fired once the user is back, so a redirect sign-in (a new page load) still counts.
const METHOD_KEY = 'mal-e-signin-method';

function session(): Storage | null {
  try {
    return typeof sessionStorage !== 'undefined' ? sessionStorage : null;
  } catch {
    return null;
  }
}

export function rememberSignInMethod(method: 'google' | 'email'): void {
  try {
    session()?.setItem(METHOD_KEY, method);
  } catch {
    // storage blocked: the event is lost, sign-in still works
  }
}

export function forgetSignInMethod(): void {
  try {
    session()?.removeItem(METHOD_KEY);
  } catch {
    // nothing to do
  }
}

/** Fires sign_in_done once for a sign-in this page (or the page before a redirect) started. */
export function reportSignInIfPending(): void {
  try {
    const m = session()?.getItem(METHOD_KEY);
    if (m !== 'google' && m !== 'email') return;
    session()?.removeItem(METHOD_KEY);
    track('sign_in_done', { method: m });
  } catch {
    // never throws
  }
}
