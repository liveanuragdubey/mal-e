// ServicesShell: the app records the day a member opens it (s33's request, integrator wave 12).
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { paths } from '../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../data/core/services';
import { dayString } from '../domain/dates';
import type { Profile, Stats } from '../domain/types';
import { ServicesShell } from './App';

const UID = 'member-1';
const NOW = new Date(2027, 0, 13, 9, 0).getTime();
const YESTERDAY = dayString(NOW - 86_400_000);
const TODAY = dayString(NOW);

const profile: Profile = { uid: UID, displayName: 'Meera Test', city: null, consentAt: NOW, analyticsOn: false, isSeller: false, createdAt: NOW };

function open(core: CoreServices) {
  return render(
    <ServicesProvider core={core}>
      <MemoryRouter initialEntries={['/']}>
        <ServicesShell />
      </MemoryRouter>
    </ServicesProvider>,
  );
}

const flush = () => new Promise((r) => setTimeout(r, 30));

beforeEach(() => localStorage.clear());
afterEach(cleanup);

describe('Opening the app marks the day', () => {
  it('a member with a profile who opens on a new day gets lastActiveDay for that day with no other action', async () => {
    const core = createLocalServices({ user: { uid: UID, displayName: 'Meera Test' }, clock: { now: () => NOW } });
    await core.store.set(paths.user(UID), profile);
    await core.store.set(paths.stat(UID), { have: 3, planned: 1, gone: 2, lastActiveDay: YESTERDAY } satisfies Stats);
    open(core);
    await waitFor(async () => {
      const s = await core.store.get<Stats>(paths.stat(UID));
      expect(s?.lastActiveDay).toBe(TODAY);
    });
    expect(await core.store.get<Stats>(paths.stat(UID))).toEqual({ have: 3, planned: 1, gone: 2, lastActiveDay: TODAY });
  });

  it('creates the stats document with zero counts when it is missing', async () => {
    const core = createLocalServices({ user: { uid: UID, displayName: 'Meera Test' }, clock: { now: () => NOW } });
    await core.store.set(paths.user(UID), profile);
    open(core);
    await waitFor(async () => {
      expect(await core.store.get<Stats>(paths.stat(UID))).toEqual({ have: 0, planned: 0, gone: 0, lastActiveDay: TODAY });
    });
  });

  it('writes at most once a day per phone', async () => {
    const core = createLocalServices({ user: { uid: UID, displayName: 'Meera Test' }, clock: { now: () => NOW } });
    await core.store.set(paths.user(UID), profile);
    open(core);
    await waitFor(async () => expect((await core.store.get<Stats>(paths.stat(UID)))?.lastActiveDay).toBe(TODAY));
    await waitFor(() => expect(localStorage.getItem('male-active-day')).toBe(`${UID}|${TODAY}`));
    cleanup();
    // Another phone moved the day back: this phone already marked today, so it asks nothing.
    await core.store.set(paths.stat(UID), { have: 0, planned: 0, gone: 0, lastActiveDay: YESTERDAY } satisfies Stats);
    open(core);
    await flush();
    expect((await core.store.get<Stats>(paths.stat(UID)))?.lastActiveDay).toBe(YESTERDAY);
  });

  it('writes nothing without a profile, signed out, or in the demo', async () => {
    const noProfile = createLocalServices({ user: { uid: UID, displayName: 'Meera Test' }, clock: { now: () => NOW } });
    open(noProfile);
    await flush();
    expect(await noProfile.store.get(paths.stat(UID))).toBeNull();
    cleanup();

    const signedOut = createLocalServices({ user: null, clock: { now: () => NOW } });
    open(signedOut);
    await flush();
    expect(await signedOut.store.list('stats')).toEqual([]);
    cleanup();

    const demo = createLocalServices({ demo: true, clock: { now: () => NOW } });
    const demoUid = demo.auth.user()?.uid ?? '';
    await demo.store.set(paths.user(demoUid), { ...profile, uid: demoUid });
    open(demo);
    await flush();
    expect(await demo.store.get(paths.stat(demoUid))).toBeNull();
  });
});

describe('A resumed app marks the new day (requirements-r2-3)', () => {
  const EVENING = new Date(2027, 0, 13, 21, 0).getTime();
  const MORNING = new Date(2027, 0, 14, 8, 0).getTime();

  function setVisibility(state: 'visible' | 'hidden') {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
    document.dispatchEvent(new Event('visibilitychange'));
  }
  afterEach(() => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  });

  it('the clock moves from 13 Jan 21:00 to 14 Jan 08:00 and a visibilitychange marks 2027-01-14', async () => {
    let now = EVENING;
    const core = createLocalServices({ user: { uid: UID, displayName: 'Meera Test' }, clock: { now: () => now } });
    await core.store.set(paths.user(UID), profile);
    open(core);
    await waitFor(async () => expect((await core.store.get<Stats>(paths.stat(UID)))?.lastActiveDay).toBe('2027-01-13'));
    await waitFor(() => expect(localStorage.getItem('male-active-day')).toBe(`${UID}|2027-01-13`));
    setVisibility('hidden');
    now = MORNING;
    setVisibility('visible');
    await waitFor(async () => expect((await core.store.get<Stats>(paths.stat(UID)))?.lastActiveDay).toBe('2027-01-14'));
    await waitFor(() => expect(localStorage.getItem('male-active-day')).toBe(`${UID}|2027-01-14`));
  });

  it('pageshow and focus mark the new day too, and the same day asks nothing again', async () => {
    let now = EVENING;
    const core = createLocalServices({ user: { uid: UID, displayName: 'Meera Test' }, clock: { now: () => now } });
    await core.store.set(paths.user(UID), profile);
    open(core);
    await waitFor(() => expect(localStorage.getItem('male-active-day')).toBe(`${UID}|2027-01-13`));
    now = MORNING;
    window.dispatchEvent(new Event('pageshow'));
    await waitFor(async () => expect((await core.store.get<Stats>(paths.stat(UID)))?.lastActiveDay).toBe('2027-01-14'));
    await waitFor(() => expect(localStorage.getItem('male-active-day')).toBe(`${UID}|2027-01-14`));
    // Another phone moved the day back: this phone already marked today, so focus asks nothing.
    await core.store.set(paths.stat(UID), { have: 0, planned: 0, gone: 0, lastActiveDay: '2027-01-13' } satisfies Stats);
    window.dispatchEvent(new Event('focus'));
    await flush();
    expect((await core.store.get<Stats>(paths.stat(UID)))?.lastActiveDay).toBe('2027-01-13');
    // The next morning, focus alone marks it.
    now = MORNING + 86_400_000;
    window.dispatchEvent(new Event('focus'));
    await waitFor(async () => expect((await core.store.get<Stats>(paths.stat(UID)))?.lastActiveDay).toBe('2027-01-15'));
  });

  it('a resume in the demo or signed out writes nothing', async () => {
    let now = EVENING;
    const demo = createLocalServices({ demo: true, clock: { now: () => now } });
    const demoUid = demo.auth.user()?.uid ?? '';
    await demo.store.set(paths.user(demoUid), { ...profile, uid: demoUid });
    open(demo);
    await flush();
    now = MORNING;
    setVisibility('hidden');
    setVisibility('visible');
    window.dispatchEvent(new Event('pageshow'));
    window.dispatchEvent(new Event('focus'));
    await flush();
    expect(await demo.store.get(paths.stat(demoUid))).toBeNull();
    cleanup();

    const signedOut = createLocalServices({ user: null, clock: { now: () => now } });
    open(signedOut);
    setVisibility('hidden');
    setVisibility('visible');
    await flush();
    expect(await signedOut.store.list('stats')).toEqual([]);
  });
});
