import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PlantEntry, Profile, Space } from '../../domain/types';
import { pickAdapter, registerAdapter } from './adapters';
import { DEMO_UID, ensureDemoSeed, isDemoAddress, registerDemoSeed, resetDemo, seedMinimal } from './demo';
import { createLocalStore, DEMO_DB, LOCAL_DB, type LocalStore } from './localStore';
import { createLocalAuth } from './localAuth';
import { createLocalServices, createServices, ServicesProvider, systemClock, useCol, useDoc, useServices } from './services';
import { touchActive } from './stats';
import { dayString } from '../../domain/dates';

const fakeIdb = () => new IDBFactory() as unknown as globalThis.IDBFactory;

function memSession(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, v),
  };
}

afterEach(() => {
  cleanup();
  delete window.__MALE_NOW__;
  registerDemoSeed(seedMinimal);
});

describe('demo mode (?demo=1)', () => {
  it('uses the local store on IndexedDB database mal-e-demo, a demo user named "Demo", Gurugram and seedMinimal', async () => {
    const firebase = vi.fn(async () => {
      throw new Error('the demo must never build the Firebase adapter');
    });
    registerAdapter('firebase', firebase);
    const idb = fakeIdb();
    const core = await createServices({
      search: '?demo=1',
      env: { VITE_FIREBASE_PROJECT_ID: 'demo-mal-e' },
      persist: true,
      idb,
      session: memSession(),
    });
    expect(firebase).not.toHaveBeenCalled();
    expect(core.demo).toBe(true);
    const store = core.store as LocalStore;
    expect(store.dbName).toBe(DEMO_DB);
    expect(store.persistent).toBe(true);
    const names = (await idb.databases()).map((d) => d.name);
    expect(names).toEqual([DEMO_DB]);
    expect(names).not.toContain(LOCAL_DB);

    expect(core.auth.user()).toEqual({ uid: DEMO_UID, displayName: 'Demo' });
    const profile = await store.get<Profile>(`users/${DEMO_UID}`);
    expect(profile?.displayName).toBe('Demo');
    expect(profile?.city).toEqual({ id: 'gurugram', name: 'Gurugram', state: 'Haryana', lat: 28.46, lng: 77.03, zone: 'north-plains' });
    expect(profile?.analyticsOn).toBe(false);
    expect(profile?.consentAt).not.toBeNull();
    const spaces = await store.list<Space>(`users/${DEMO_UID}/spaces`);
    expect(spaces.map((s) => s.name).sort()).toEqual(['Guest room balcony', 'Living balcony']);
    expect(spaces.every((s) => s.facing === 'N' && s.openness === 'open')).toBe(true);
    const plants = await store.list<PlantEntry>(`users/${DEMO_UID}/plants`);
    expect(plants.map((p) => p.catalogId).sort()).toEqual(['money-plant', 'peace-lily', 'snake-plant']);

    // a second start on the same database does not seed again
    const again = await createServices({ search: '?demo=1', env: {}, persist: true, idb, session: memSession() });
    expect(await (again.store as LocalStore).size()).toBe(await store.size());
  });

  it('ServicesProvider gives demo, the demo uid and its profile', async () => {
    function Probe() {
      const s = useServices();
      return (
        <p>
          {String(s.demo)} {s.uid} {s.profile?.displayName} {s.profile?.city?.name} admin:{String(s.isAdmin)}
        </p>
      );
    }
    const core = await createServices({ search: '?demo=1', env: {}, session: memSession() });
    render(
      <ServicesProvider core={core}>
        <Probe />
      </ServicesProvider>,
    );
    expect(await screen.findByText('true demo-user Demo Gurugram admin:false')).toBeTruthy();
  });

  it('no module under src/data/firebase is imported by src/data/core, src/domain or src/config', () => {
    const roots = ['src/data/core', 'src/domain', 'src/config'];
    const offenders: string[] = [];
    for (const root of roots) {
      for (const f of readdirSync(root)) {
        if (!/\.(ts|tsx)$/.test(f)) continue;
        const text = readFileSync(join(root, f), 'utf8');
        const specs = [...text.matchAll(/(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g)].map((m) => m[1]!);
        for (const s of specs) if (s.includes('data/firebase') || s.startsWith('firebase') || s.startsWith('@firebase')) offenders.push(`${f}: ${s}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('the demo flag holds for the session and ?demo=0 clears it', () => {
    const session = memSession();
    expect(isDemoAddress('', session)).toBe(false);
    expect(isDemoAddress('?demo=1', session)).toBe(true);
    expect(isDemoAddress('', session)).toBe(true);
    expect(isDemoAddress('?demo=0', session)).toBe(false);
    expect(isDemoAddress('', session)).toBe(false);
  });

  it('registerDemoSeed replaces seedMinimal, and resetDemo restores the seed', async () => {
    const seed = vi.fn(async (store: Parameters<typeof seedMinimal>[0], now: number) => {
      await seedMinimal(store, now);
      await store.put(`users/${DEMO_UID}/plants`, { id: 'extra', catalogId: 'tulsi', status: 'planned', spaceId: null, waterAdjDays: 0, createdAt: now, updatedAt: now });
    });
    registerDemoSeed(seed);
    const store = createLocalStore({ demo: true });
    expect(await ensureDemoSeed(store, 5)).toBe(true);
    expect(await ensureDemoSeed(store, 5)).toBe(false);
    expect(seed).toHaveBeenCalledTimes(1);
    await store.put(`users/${DEMO_UID}/plants`, { id: 'added-by-visitor' });
    expect(await store.count(`users/${DEMO_UID}/plants`)).toBe(5);
    await resetDemo(store, 6);
    expect(await store.count(`users/${DEMO_UID}/plants`)).toBe(4);
  });
});

describe('adapter choice', () => {
  it('local without a project id, local in the demo, firebase when registered, local with a warning when not', () => {
    const session = memSession();
    expect(pickAdapter({}, { search: '' }, session)).toMatchObject({ name: 'local', demo: false, reason: 'no-project' });
    const factory = vi.fn();
    registerAdapter('firebase', factory);
    expect(pickAdapter({ VITE_FIREBASE_PROJECT_ID: 'p' }, { search: '' }, session)).toMatchObject({ name: 'firebase', demo: false });
    expect(pickAdapter({ VITE_FIREBASE_PROJECT_ID: 'p' }, { search: '?demo=1' }, null)).toMatchObject({ name: 'local', demo: true });
    expect(factory).not.toHaveBeenCalled();
    registerAdapter('firebase', undefined as never);
  });

  it('falls back to local with a console warning when no firebase adapter is registered', async () => {
    registerAdapter('firebase', undefined as never);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const core = await createServices({ search: '', env: { VITE_FIREBASE_PROJECT_ID: 'p' }, session: null });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(core.demo).toBe(false);
    expect((core.store as LocalStore).dbName).toBe(LOCAL_DB);
    expect(core.auth.user()).toBeNull();
    warn.mockRestore();
  });

  it('uses the registered firebase adapter outside the demo', async () => {
    const store = createLocalStore();
    const auth = createLocalAuth();
    registerAdapter('firebase', async () => ({ store, auth }));
    const core = await createServices({ search: '', env: { VITE_FIREBASE_PROJECT_ID: 'p' }, session: null });
    expect(core.store).toBe(store);
    expect(core.auth).toBe(auth);
    registerAdapter('firebase', undefined as never);
  });
});

describe('services', () => {
  it('clock.now() reads window.__MALE_NOW__ when it is a number', () => {
    window.__MALE_NOW__ = 1_700_000_000_000;
    expect(systemClock.now()).toBe(1_700_000_000_000);
    delete window.__MALE_NOW__;
    expect(Math.abs(systemClock.now() - Date.now())).toBeLessThan(1000);
  });

  it('isAdmin follows admins/{uid}; the profile follows sign-in and writes', async () => {
    const auth = createLocalAuth();
    const core = createLocalServices({ auth });
    await core.store.set('admins/local-user', {});
    function Probe() {
      const s = useServices();
      return <p>{`${s.uid ?? 'none'} ${s.profile?.displayName ?? '-'} ${s.isAdmin}`}</p>;
    }
    render(
      <ServicesProvider core={core}>
        <Probe />
      </ServicesProvider>,
    );
    expect(await screen.findByText('none - false')).toBeTruthy();
    await act(() => auth.signIn());
    expect(await screen.findByText('local-user - true')).toBeTruthy();
    await act(() => core.store.set('users/local-user', { uid: 'local-user', displayName: 'Kavya' }));
    expect(await screen.findByText('local-user Kavya true')).toBeTruthy();
    await act(() => auth.signOut());
    expect(await screen.findByText('none - false')).toBeTruthy();
  });

  it('useCol and useDoc are live', async () => {
    const core = createLocalServices({ user: { uid: 'u1', displayName: 'Kavya' } });
    function List() {
      const { rows, loading } = useCol<{ id: string; n: number }>('things', { orderBy: ['n', 'asc'] });
      const { doc } = useDoc<{ id: string; n: number }>('things/b');
      return <p>{loading ? 'loading' : `${rows.map((r) => r.id).join(',')} b=${doc?.n ?? '-'}`}</p>;
    }
    render(
      <ServicesProvider core={core}>
        <List />
      </ServicesProvider>,
    );
    expect(await screen.findByText('b=-')).toBeTruthy();
    await act(async () => {
      await core.store.put('things', { id: 'a', n: 2 });
      await core.store.put('things', { id: 'b', n: 1 });
    });
    expect(await screen.findByText('b,a b=1')).toBeTruthy();
    await act(() => core.store.patch('things/b', { n: 5 }));
    await waitFor(() => expect(screen.getByText('a,b b=5')).toBeTruthy());
  });

  it('useServices outside a provider throws', () => {
    function Bad() {
      useServices();
      return null;
    }
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<Bad />)).toThrow(/ServicesProvider/);
    err.mockRestore();
  });
});

describe('touchActive', () => {
  it('creates stats/{uid} with zero counts and today as lastActiveDay', async () => {
    const store = createLocalStore();
    const now = new Date(2026, 11, 7, 9, 30).getTime();
    await touchActive({ store, uid: 'u1', clock: { now: () => now } });
    expect(await store.get('stats/u1')).toEqual({ have: 0, planned: 0, gone: 0, lastActiveDay: '2026-12-07' });
  });

  it('sets lastActiveDay to today and keeps the counts', async () => {
    const store = createLocalStore();
    await store.set('stats/u1', { have: 4, planned: 2, gone: 1, lastActiveDay: '2026-11-30' });
    const now = Date.now();
    await touchActive({ store, uid: 'u1', clock: { now: () => now } });
    expect(await store.get('stats/u1')).toEqual({ have: 4, planned: 2, gone: 1, lastActiveDay: dayString(now) });
  });

  it('does nothing when signed out', async () => {
    const store = createLocalStore();
    await touchActive({ store, uid: null, clock: systemClock });
    expect(await store.size()).toBe(0);
  });
});

describe('profile after joining (integrator, wave 9, s18 request)', () => {
  afterEach(cleanup);

  it('watches users/{uid} again once members/{uid} appears, after a refused first watch', async () => {
    const local = createLocalStore();
    // Stands in for the rules: a non-member's watch on users/{uid} answers null once and then stays dead.
    const store = {
      ...local,
      watch: local.watch.bind(local),
      watchDoc<T>(path: string, cb: (d: T | null) => void): () => void {
        if (path === 'users/u1' && !joined) {
          setTimeout(() => cb(null), 0);
          return () => undefined;
        }
        return local.watchDoc!<T>(path, cb);
      },
    };
    let joined = false;
    const core = createLocalServices({ store: store as unknown as LocalStore, user: { uid: 'u1', displayName: 'Kavya' } });
    function Probe() {
      const s = useServices();
      return <p>{`profile:${s.profile?.displayName ?? '-'}`}</p>;
    }
    render(
      <ServicesProvider core={core}>
        <Probe />
      </ServicesProvider>,
    );
    expect(await screen.findByText('profile:-')).toBeTruthy();
    await act(async () => {
      await local.set('users/u1', { uid: 'u1', displayName: 'Kavya' });
      joined = true;
      await local.set('members/u1', { code: 'MINT42', joinedAt: 1 });
    });
    expect(await screen.findByText('profile:Kavya')).toBeTruthy();
  });
});
