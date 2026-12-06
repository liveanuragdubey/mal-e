// Adapter choice. `?demo=1` or no VITE_FIREBASE_PROJECT_ID gives the local adapter; otherwise the
// registered `firebase` adapter (src/data/firebase registers itself from src/app/mount.ts), falling back
// to local with a console warning when none is registered. This file never imports src/data/firebase.

import { isDemoAddress } from './demo';
import type { Auth, Store } from './store';

export type AdapterFactory = (opts: { demo: boolean }) => Promise<{ store: Store; auth: Auth }>;

const factories = new Map<string, AdapterFactory>();

export function registerAdapter(name: string, factory: AdapterFactory): void {
  factories.set(name, factory);
}

export function getAdapter(name: string): AdapterFactory | null {
  return factories.get(name) ?? null;
}

export type AdapterEnv = { VITE_FIREBASE_PROJECT_ID?: string };

export type AdapterChoice =
  | { name: 'local'; demo: boolean; reason: 'demo' | 'no-project' | 'no-adapter' }
  | { name: 'firebase'; demo: false; factory: AdapterFactory };

export function pickAdapter(env: AdapterEnv, location: { search: string }, storage?: Storage | null): AdapterChoice {
  const demo = storage === undefined ? isDemoAddress(location.search) : isDemoAddress(location.search, storage);
  if (demo) return { name: 'local', demo: true, reason: 'demo' };
  if (!env.VITE_FIREBASE_PROJECT_ID) return { name: 'local', demo: false, reason: 'no-project' };
  const factory = getAdapter('firebase');
  if (!factory) {
    console.warn('Firebase is configured but no firebase adapter is registered; using the local store.');
    return { name: 'local', demo: false, reason: 'no-adapter' };
  }
  return { name: 'firebase', demo: false, factory };
}
