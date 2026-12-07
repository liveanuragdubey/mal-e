// The services every screen reads through useServices(): the store, auth, photos, the clock, the
// signed-in uid with its profile, isAdmin and demo. ServicesProvider builds them from the address and
// the build's env (adapters.ts) unless a test passes `core`.

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Ms, Profile } from '../../domain/types';
import { pickAdapter, type AdapterEnv } from './adapters';
import { DEMO_USER, ensureDemoSeed } from './demo';
import { createLocalAuth } from './localAuth';
import { createLocalStore, type LocalStore } from './localStore';
import { paths } from './paths';
import { createPhotos, type PhotoCodec } from './photos';
import type { Auth, AuthUser, Photos, Query, Store } from './store';

declare global {
  interface Window {
    /** Journeys set this to move the clock; a number replaces Date.now(). */
    __MALE_NOW__?: number;
  }
}

export type Clock = { now(): Ms };

/** "Now": Date.now() unless window.__MALE_NOW__ is a number. */
export const systemClock: Clock = {
  now() {
    const forced = typeof window !== 'undefined' ? window.__MALE_NOW__ : undefined;
    return typeof forced === 'number' ? forced : Date.now();
  },
};

/** What does not change with the signed-in person. */
export type CoreServices = { store: Store; auth: Auth; photos: Photos; clock: Clock; demo: boolean };

export type Services = CoreServices & { uid: string | null; profile: Profile | null; isAdmin: boolean };

const LOCAL_AUTH_KEY = 'mal-e-local-auth';

export type CreateServicesOptions = {
  /** The address's query string. Default: location.search. */
  search?: string;
  /** Default: import.meta.env. */
  env?: AdapterEnv;
  /** Persist the local store to IndexedDB. Default: on in a browser, off under vitest. */
  persist?: boolean;
  /** IndexedDB factory for the local store (tests pass fake-indexeddb). */
  idb?: IDBFactory;
  /** sessionStorage stand-in for the demo flag; null ignores it. */
  session?: Storage | null;
  codec?: PhotoCodec;
  clock?: Clock;
};

function withPhotos(store: Store, auth: Auth, clock: Clock, demo: boolean, codec?: PhotoCodec): CoreServices {
  const photos = createPhotos({ store, uid: () => auth.user()?.uid ?? null, now: () => clock.now(), codec });
  return { store, auth, photos, clock, demo };
}

/** Builds the services for this page: the demo, the local adapter or the registered Firebase adapter. */
export async function createServices(opts: CreateServicesOptions = {}): Promise<CoreServices> {
  const search = opts.search ?? (typeof location !== 'undefined' ? location.search : '');
  const env = opts.env ?? import.meta.env;
  const clock = opts.clock ?? systemClock;
  const choice = pickAdapter(env, { search }, opts.session);

  if (choice.name === 'firebase') {
    const { store, auth } = await choice.factory({ demo: false });
    return withPhotos(store, auth, clock, false, opts.codec);
  }

  if (choice.demo) {
    const store = createLocalStore({ demo: true, persist: opts.persist, idb: opts.idb });
    await store.ready;
    await ensureDemoSeed(store, clock.now());
    const auth = createLocalAuth({ user: DEMO_USER, persistKey: null });
    return withPhotos(store, auth, clock, true, opts.codec);
  }

  const store = createLocalStore({ persist: opts.persist, idb: opts.idb });
  await store.ready;
  const auth = createLocalAuth({ persistKey: import.meta.env.MODE === 'test' ? null : LOCAL_AUTH_KEY });
  return withPhotos(store, auth, clock, false, opts.codec);
}

export type LocalServicesOptions = {
  demo?: boolean;
  user?: AuthUser | null;
  store?: LocalStore | Store;
  auth?: Auth;
  clock?: Clock;
  codec?: PhotoCodec;
};

/** Services on a memory store, built at once (tests; seed the demo yourself with ensureDemoSeed). */
export function createLocalServices(opts: LocalServicesOptions = {}): CoreServices {
  const demo = opts.demo ?? false;
  const store = opts.store ?? createLocalStore({ demo, persist: false });
  const auth = opts.auth ?? createLocalAuth({ user: opts.user ?? (demo ? DEMO_USER : null), persistKey: null });
  return withPhotos(store, auth, opts.clock ?? systemClock, demo, opts.codec);
}

// One set of services per page, so React's double effects in development build them once.
let pageServices: Promise<CoreServices> | null = null;

function servicesForPage(): Promise<CoreServices> {
  pageServices ??= createServices();
  return pageServices;
}

const Ctx = createContext<Services | null>(null);

type Loaded<T> = { key: string; value: T };

export function ServicesProvider(props: { children?: ReactNode; core?: CoreServices; fallback?: ReactNode }) {
  const [core, setCore] = useState<CoreServices | null>(props.core ?? null);
  const [, bump] = useState(0);
  const [profile, setProfile] = useState<Loaded<Profile | null> | null>(null);
  const [admin, setAdmin] = useState<Loaded<boolean> | null>(null);

  useEffect(() => {
    if (props.core) {
      setCore(props.core);
      return;
    }
    let live = true;
    servicesForPage().then(
      (c) => live && setCore(c),
      (e: unknown) => console.error('Could not start the app services', e),
    );
    return () => {
      live = false;
    };
  }, [props.core]);

  // Follow sign-in and sign-out.
  useEffect(() => (core ? core.auth.onChange(() => bump((n) => n + 1)) : undefined), [core]);

  const uid = core?.auth.user()?.uid ?? null;
  const key = uid ?? '';

  // Whether members/{uid} exists, live. The rules refuse a non-member's watch on users/{uid}, and a
  // refused watch does not come back, so the profile watch below starts again once the person joins.
  const [joined, setJoined] = useState<Loaded<boolean> | null>(null);
  useEffect(() => {
    if (!core || !uid || !core.store.watchDoc) return;
    return core.store.watchDoc(paths.member(uid), (m) => setJoined({ key: uid, value: m !== null }));
  }, [core, uid]);
  const member = joined?.key === uid && joined.value;

  useEffect(() => {
    if (!core) return;
    if (!uid) {
      setProfile({ key: '', value: null });
      return;
    }
    const path = paths.user(uid);
    const { store } = core;
    if (store.watchDoc) {
      return store.watchDoc<Profile>(path, (p) => setProfile({ key: uid, value: p }));
    }
    let live = true;
    store.get<Profile>(path).then(
      (p) => live && setProfile({ key: uid, value: p }),
      () => live && setProfile({ key: uid, value: null }),
    );
    return () => {
      live = false;
    };
  }, [core, uid, member]);

  useEffect(() => {
    if (!core) return;
    if (!uid) {
      setAdmin({ key: '', value: false });
      return;
    }
    let live = true;
    core.store.get(paths.admin(uid)).then(
      (a) => live && setAdmin({ key: uid, value: a !== null }),
      () => live && setAdmin({ key: uid, value: false }),
    );
    return () => {
      live = false;
    };
  }, [core, uid]);

  const ready = core !== null && profile?.key === key && admin?.key === key;
  const profileValue = ready ? profile.value : null;
  const isAdmin = ready ? admin.value : false;

  const value = useMemo<Services | null>(
    () => (ready && core ? { ...core, uid, profile: profileValue, isAdmin } : null),
    [ready, core, uid, profileValue, isAdmin],
  );

  if (!value) return <>{props.fallback ?? null}</>;
  return <Ctx.Provider value={value}>{props.children}</Ctx.Provider>;
}

export function useServices(): Services {
  const s = useContext(Ctx);
  if (!s) throw new Error('useServices() needs a ServicesProvider above it');
  return s;
}

/** A collection, live. `loading` is true until the first rows for this path and query arrive. */
export function useCol<T>(colPath: string | null, query?: Query): { rows: T[]; loading: boolean } {
  const { store } = useServices();
  const key = colPath === null ? '' : colPath + '|' + JSON.stringify(query ?? null);
  const [state, setState] = useState<Loaded<T[]> | null>(null);

  useEffect(() => {
    if (colPath === null) {
      setState({ key: '', value: [] });
      return;
    }
    const q = query;
    return store.watch<T>(colPath, q, (rows) => setState({ key, value: rows }));
    // `key` covers colPath and the query's contents, so a new query object each render does not resubscribe.
  }, [store, key]);

  const loading = state?.key !== key;
  return { rows: loading ? [] : state.value, loading };
}

/** One document: live when the store has watchDoc, otherwise read once. */
export function useDoc<T>(docPath: string | null): { doc: T | null; loading: boolean } {
  const { store } = useServices();
  const key = docPath ?? '';
  const [state, setState] = useState<Loaded<T | null> | null>(null);

  useEffect(() => {
    if (docPath === null) {
      setState({ key: '', value: null });
      return;
    }
    if (store.watchDoc) return store.watchDoc<T>(docPath, (d) => setState({ key: docPath, value: d }));
    let live = true;
    store.get<T>(docPath).then(
      (d) => live && setState({ key: docPath, value: d }),
      () => live && setState({ key: docPath, value: null }),
    );
    return () => {
      live = false;
    };
  }, [store, docPath]);

  const loading = state?.key !== key;
  return { doc: loading ? null : state.value, loading };
}
