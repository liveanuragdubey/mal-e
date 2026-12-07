// Check 4: with no VITE_FIREBASE_PROJECT_ID, or with ?demo=1, no module of the `firebase` package is
// loaded, `firebase/analytics` included. Every firebase entry point is mocked with a factory that
// records that it ran; a factory runs only when its module is imported.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const loaded = vi.hoisted(() => new Set<string>());

vi.mock('firebase/app', () => {
  loaded.add('firebase/app');
  const apps: { options: Record<string, unknown> }[] = [];
  return {
    getApps: () => apps,
    initializeApp: vi.fn((options: Record<string, unknown>) => {
      const app = { options };
      apps.push(app);
      return app;
    }),
  };
});
vi.mock('firebase/auth', () => {
  loaded.add('firebase/auth');
  return {
    getAuth: () => ({ currentUser: null }),
    getRedirectResult: async () => null,
    onAuthStateChanged: (_a: unknown, cb: () => void) => {
      queueMicrotask(cb);
      return () => undefined;
    },
    GoogleAuthProvider: class {},
  };
});
vi.mock('firebase/firestore', () => {
  loaded.add('firebase/firestore');
  return {
    initializeFirestore: vi.fn(() => ({ db: true })),
    persistentLocalCache: vi.fn((o: unknown) => ({ cache: o })),
    persistentMultipleTabManager: vi.fn(() => ({ tabs: true })),
    getFirestore: () => ({ db: true }),
    Bytes: class {},
  };
});
vi.mock('firebase/analytics', () => {
  loaded.add('firebase/analytics');
  return {};
});

import { createServices } from '../core/services';
import { getAdapter } from '../core/adapters';
import './index';

const PROJECT = { VITE_FIREBASE_PROJECT_ID: 'demo-mal-e' };

describe('the firebase package loads only when the Firebase adapter is picked', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it('importing src/data/firebase registers the adapter and loads nothing from firebase', () => {
    expect(getAdapter('firebase')).toBeTypeOf('function');
    expect([...loaded]).toEqual([]);
  });

  it('with no VITE_FIREBASE_PROJECT_ID nothing from firebase is loaded', async () => {
    const s = await createServices({ env: {}, search: '', session: null });
    expect(s.demo).toBe(false);
    expect([...loaded]).toEqual([]);
  });

  it('with ?demo=1 nothing from firebase is loaded, even with a project set', async () => {
    const s = await createServices({ env: PROJECT, search: '?demo=1', session: null });
    expect(s.demo).toBe(true);
    expect([...loaded]).toEqual([]);
  });

  it('no file outside the adapter and the sink imports firebase; the adapter’s entry imports it only lazily', () => {
    const root = resolve(process.cwd(), 'src');
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(p);
      }
    };
    walk(root);
    const staticImport = /^\s*import\s+(?!type\b)[^;]*?from\s+['"](firebase|@firebase)\//m;
    const anyImport = /(from\s+|import\s*\(\s*)['"](firebase|@firebase)\//;
    const offenders = files
      .map((f) => relative(root, f).split('\\').join('/'))
      .filter((rel) => {
        const src = readFileSync(join(root, rel), 'utf8');
        if (rel === 'analytics/firebase/sink.ts') return false; // loaded lazily by src/analytics/core
        if (rel.startsWith('data/firebase/')) return staticImport.test(src);
        return anyImport.test(src.replace(/^\s*import\s+type\b[^;]*;/gm, ''));
      });
    expect(offenders).toEqual([]);
    const entry = readFileSync(join(root, 'data/firebase/index.ts'), 'utf8');
    expect(entry).toMatch(/import\(\s*['"]\.\/adapter['"]\s*\)/);
  });

  it('with a project set and no ?demo=1 the adapter loads firebase/app, auth and firestore, never analytics', async () => {
    const s = await createServices({ env: PROJECT, search: '', session: null });
    expect(s.demo).toBe(false);
    expect([...loaded].sort()).toEqual(['firebase/app', 'firebase/auth', 'firebase/firestore']);
    const fsMod = await import('firebase/firestore');
    expect(fsMod.initializeFirestore).toHaveBeenCalledWith(expect.anything(), {
      localCache: { cache: { tabManager: { tabs: true } } },
      ignoreUndefinedProperties: true,
    });
    const appMod = await import('firebase/app');
    // jsdom runs on localhost, so authDomain is the project's own firebaseapp.com domain here.
    expect(appMod.initializeApp).toHaveBeenCalledWith(expect.objectContaining({ projectId: expect.any(String), authDomain: expect.stringMatching(/\.firebaseapp\.com$/) }));
  });
});
