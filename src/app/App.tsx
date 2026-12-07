// The app: services, the router and the shell. src/main.tsx loads mount.ts first, then renders this.
import { useEffect, useRef } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { loadExtra } from '../admin';
import { ServicesProvider, useServices } from '../data/core/services';
import { touchActive } from '../data/core/stats';
import { dayString } from '../domain/dates';
import { Spinner } from '../ui';
import { Shell } from './Shell';

const ACTIVE_DAY_KEY = 'male-active-day';

export function ServicesShell() {
  const { isAdmin, demo, store, uid, profile, clock } = useServices();
  const hasProfile = profile !== null;
  // Once a signed-in person with a profile is up (only members may read catalogExtra, so a
  // signed-out caller asks nothing): merge the admin-written plants into the catalogue. A refused
  // read merges nothing. Integrator, wave 10, from s20's request (mount.ts runs before services exist).
  useEffect(() => {
    if (uid && hasProfile) void loadExtra(store);
  }, [store, uid, hasProfile]);
  // Mark today as an active day in stats/{uid} once a day per phone, when a member with a profile
  // opens the app (the privacy rows say the app keeps "the last day they opened the app"). Never in
  // the demo. The guard is written only after the write succeeded. Integrator, wave 12, from s33's request.
  // A Home Screen app resumed from memory never loads again, so the mark is also tried when the page
  // comes back into view (visibilitychange, pageshow, focus); the day guard keeps it to one write a day (s47).
  const busy = useRef(false);
  useEffect(() => {
    if (!uid || !hasProfile || demo) return;
    let live = true;
    const mark = () => {
      if (!live || busy.current) return;
      const key = `${uid}|${dayString(clock.now())}`;
      try {
        if (localStorage.getItem(ACTIVE_DAY_KEY) === key) return;
      } catch {
        // Storage refused: write anyway; touchActive skips the write when the day is already set.
      }
      busy.current = true;
      touchActive({ store, uid, clock })
        .then(() => {
          try {
            localStorage.setItem(ACTIVE_DAY_KEY, key);
          } catch {
            // Storage refused: the next open checks the stats document again.
          }
        })
        .catch(() => undefined)
        .finally(() => {
          busy.current = false;
        });
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') mark();
    };
    mark();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      live = false;
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [store, uid, hasProfile, demo, clock]);
  return <Shell isAdmin={isAdmin} demo={demo} />;
}

export function App() {
  return (
    <ServicesProvider
      fallback={
        <div className="app-loading">
          <Spinner label="Opening" />
        </div>
      }
    >
      <BrowserRouter>
        <ServicesShell />
      </BrowserRouter>
    </ServicesProvider>
  );
}

export default App;
