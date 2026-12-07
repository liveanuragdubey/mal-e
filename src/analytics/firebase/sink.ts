// The Google Analytics sink: the only file in the app that imports `firebase/analytics`.
// src/analytics/core loads it lazily, and only once sending is allowed (consent given, switch on, not the
// demo, a measurement id set), so the demo and anyone who said no never download it.
// Nothing here ties events to a person: no user id and no user properties are ever set.

import { initializeAnalytics, isSupported, logEvent, setAnalyticsCollectionEnabled, setConsent, type Analytics } from 'firebase/analytics';
import { clearGaCookies, type Sink } from '../core/gate';
import type { Params } from '../core/privacy';
import { getFirebaseApp } from '../../data/firebase/app';

let analytics: Analytics | null = null;

function origin(): string {
  try {
    return typeof location === 'undefined' ? '' : location.origin;
  } catch {
    return '';
  }
}

export const sink = {
  /** `pattern`: the current route pattern; the config's page_location is the origin plus it, never the real address. */
  async start(_measurementId: string, pattern: string = '/'): Promise<boolean> {
    if (!(await isSupported())) return false;
    if (!analytics) {
      setConsent({ ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'granted' });
      const path = pattern.split(/[?#]/)[0] || '/';
      analytics = initializeAnalytics(await getFirebaseApp(), {
        config: {
          send_page_view: false,
          allow_google_signals: false,
          allow_ad_personalization_signals: false,
          page_location: origin() + (path.startsWith('/') ? path : '/' + path),
        },
      });
    }
    setAnalyticsCollectionEnabled(analytics, true);
    return true;
  },

  send(name: string, params: Params): void {
    if (!analytics) return;
    try {
      logEvent(analytics, name, params);
    } catch {
      // never throws
    }
  },

  stop(): void {
    try {
      if (analytics) setAnalyticsCollectionEnabled(analytics, false);
    } catch {
      // still clear the cookies
    }
    clearGaCookies();
  },
} satisfies Sink;

export default sink;

/** Tests: forget the analytics instance. */
export function __resetSinkForTest(): void {
  analytics = null;
}
