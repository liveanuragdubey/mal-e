// The `app.tracker` slot: no visible output. The App renders it inside the router and outside the gate.
// It follows the profile's consent and switch, fires `app_open` once per page load and `screen_view`
// on every route change, with the route's name and pattern (never the real address).
import { useEffect, useRef } from 'react';
import { matchPath, useLocation } from 'react-router-dom';
import { useServices } from '../../data/core/services';
import { ROUTES } from '../../app/routes';
import { markDemo, screen, setAnalyticsAllowed, setPattern, track } from './gate';

let appOpenSent = false;

/** Tests: a fresh page load for `app_open`. */
export function __resetTrackerForTest(): void {
  appOpenSent = false;
}

/** The route's name and pattern for an address; unknown addresses give 'not-found' with no path. */
export function routeFor(pathname: string): { name: string; pattern: string } {
  for (const r of ROUTES) {
    if (matchPath({ path: r.path, end: true }, pathname)) return { name: r.name, pattern: r.path };
  }
  return { name: 'not-found', pattern: '/*' };
}

function displayMode(): 'standalone' | 'browser' {
  try {
    if (typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches) return 'standalone';
    if ((navigator as Navigator & { standalone?: boolean }).standalone === true) return 'standalone';
  } catch {
    // fall through
  }
  return 'browser';
}

export function AnalyticsTracker() {
  const { demo, uid, profile } = useServices();
  const { pathname } = useLocation();
  const lastPath = useRef<string | null>(null);

  const consentAt = profile?.consentAt ?? null;
  const analyticsOn = profile?.analyticsOn ?? null;

  // Consent and the switch. Signed out, or signed in before the consent step, the answer stays open,
  // so events from the first-run steps wait in the queue (Google's redirect reloads the page).
  useEffect(() => {
    if (demo) {
      markDemo(true);
      return;
    }
    if (!uid || consentAt === null) return;
    setAnalyticsAllowed(analyticsOn === true);
  }, [demo, uid, consentAt, analyticsOn]);

  useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    const { name, pattern } = routeFor(pathname);
    if (!appOpenSent) {
      appOpenSent = true;
      setPattern(pattern);
      track('app_open', { display: displayMode() });
    }
    screen(name, pattern);
  }, [pathname]);

  return null;
}
