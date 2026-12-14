import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement as h } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { registerExtra } from '../../catalog/core';
import { at, fixtureEntry, fixturePlant } from '../../care/fixtures';
import type { PlantEntry, Profile } from '../../domain/types';
import { PlantScreen } from '../../garden/PlantScreen';
import { setPlanPhoto } from '../../plan/actions';
import { ToastProvider } from '../../ui';
import { photoErrorText, SAVED_ON_PHONE } from '../../ui/format';
import { paths } from '../core/paths';
import { createPhotos, PhotoNeedsConnection, type Decoded, type PhotoCodec } from '../core/photos';
import { createLocalServices, ServicesProvider, type CoreServices } from '../core/services';

import type * as FS from 'firebase/firestore';
import { runStoreContract } from '../core/store.contract';
import { createFakeFirestore, DOC_ID, FakeBytes, type FakeQuery } from './fakeFirestore';
import { CONFIRM_WAIT_MS, createFirestoreStore, planQuery, type FirestoreApi, type FirestoreStoreOptions } from './firestoreStore';

function make(fakeOpts: Parameters<typeof createFakeFirestore>[0] = {}, opts: FirestoreStoreOptions = {}) {
  const fake = createFakeFirestore(fakeOpts);
  const store = createFirestoreStore(fake.api as unknown as FirestoreApi, fake.db as unknown as FS.Firestore, opts);
  return { fake, store };
}

function lastQuery(fake: ReturnType<typeof createFakeFirestore>, fn = 'getDocs'): FakeQuery {
  const c = [...fake.calls].reverse().find((x) => x.fn === fn);
  if (!c) throw new Error(`no ${fn} call`);
  return c.arg as FakeQuery;
}

// The same behaviour tests the local store passes, on an in-memory Firestore stand-in that orders
// results the way Firestore does. The emulator run is tests-adapter/contract.test.ts.
const shared = make();
runStoreContract(() => shared.store, 'firestore adapter on the in-memory stand-in');

describe('query translation', () => {
  it('turns ==, in, array-contains, >=, <=, orderBy, after and limit into Firestore constraints, in order', async () => {
    const { fake, store } = make();
    await store.list('things', {
      where: [
        ['kind', '==', 'foliage'],
        ['cityId', 'in', ['delhi', 'pune']],
        ['tags', 'array-contains', 'indoor'],
        ['n', '>=', 2],
        ['n', '<=', 9],
      ],
      orderBy: ['at', 'desc'],
      after: 500,
      limit: 20,
    });
    const q = lastQuery(fake);
    expect(q.group).toBe(false);
    expect(q.path).toBe('things');
    expect(q.cons).toEqual([
      { type: 'where', field: 'kind', op: '==', value: 'foliage' },
      { type: 'where', field: 'cityId', op: 'in', value: ['delhi', 'pune'] },
      { type: 'where', field: 'tags', op: 'array-contains', value: 'indoor' },
      { type: 'where', field: 'n', op: '>=', value: 2 },
      { type: 'where', field: 'n', op: '<=', value: 9 },
      { type: 'orderBy', field: 'at', dir: 'desc' },
      { type: 'startAfter', values: [500] },
      { type: 'limit', n: 20 },
    ]);
  });

  it('without orderBy, after is a cursor on the document id', async () => {
    const { fake, store } = make();
    await store.list('things', { where: [['kind', '==', 'x']], after: 'k', limit: 3 });
    expect(lastQuery(fake).cons).toEqual([
      { type: 'where', field: 'kind', op: '==', value: 'x' },
      { type: 'orderBy', field: DOC_ID, dir: 'asc' },
      { type: 'startAfter', values: ['k'] },
      { type: 'limit', n: 3 },
    ]);
  });

  it('an inequality without orderBy, and a collection group, are put in id order on the client', async () => {
    expect(planQuery({ where: [['n', '>=', 2]], limit: 2, after: 'b' })).toEqual({
      steps: [{ kind: 'where', field: 'n', op: '>=', value: 2 }],
      client: { after: 'b', limit: 2 },
    });
    expect(planQuery({ where: [['by', '==', 'u1']] }, true).client).toEqual({});
    expect(planQuery({ where: [['n', '>=', 2]], orderBy: ['n', 'asc'], limit: 2 }).client).toBeNull();
    expect(planQuery(undefined)).toEqual({ steps: [], client: null });

    const { store } = make();
    for (const [id, n] of [['a', 5], ['b', 2], ['c', 9], ['d', 7], ['e', 2]] as const) await store.put('t', { id, n });
    const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
    // Firestore alone would answer b, e, a (ordered by n); the store contract wants id order.
    expect(ids(await store.list<{ id: string }>('t', { where: [['n', '>=', 2], ['n', '<=', 5]] }))).toEqual(['a', 'b', 'e']);
    expect(ids(await store.list<{ id: string }>('t', { where: [['n', '>=', 2]], limit: 2, after: 'a' }))).toEqual(['b', 'c']);
  });

  it('count runs a server count with the same filters, including in with 30 values next to ==, and reads no documents', async () => {
    const { fake, store } = make();
    for (let n = 0; n < 5; n++) await store.put('photos', { id: `asha_${n}`, owner: 'asha', slot: n });
    await store.put('photos', { id: 'ravi_0', owner: 'ravi', slot: 0 });
    fake.calls.length = 0;
    const slots = Array.from({ length: 30 }, (_, i) => i);
    const n = await store.count('photos', { where: [['owner', '==', 'asha'], ['slot', 'in', slots]] });
    expect(n).toBe(5);
    expect(fake.calls.map((c) => c.fn)).toEqual(['getCountFromServer']);
    expect(lastQuery(fake, 'getCountFromServer').cons).toEqual([
      { type: 'where', field: 'owner', op: '==', value: 'asha' },
      { type: 'where', field: 'slot', op: 'in', value: slots },
    ]);
  });

  it('count offline falls back to the documents this phone has cached', async () => {
    const { fake, store } = make();
    await store.put('c', { id: 'a', k: 1 });
    await store.put('c', { id: 'b', k: 2 });
    fake.state.offline = true;
    expect(await store.count('c', { where: [['k', '==', 2]] })).toBe(1);
    expect(fake.calls.some((c) => c.fn === 'getDocsFromCache')).toBe(true);
  });

  it('listGroup is a collection group query filtered to the signed-in person', async () => {
    const { fake, store } = make({}, { uid: () => 'meera' });
    await store.set('posts/p1/likes/meera', { by: 'meera', at: 1 });
    await store.set('posts/p1/likes/kabir', { by: 'kabir', at: 2 });
    const rows = await store.listGroup<{ by: string }>('likes');
    expect(rows).toEqual([{ by: 'meera', at: 1, _path: 'posts/p1/likes/meera' }]);
    const q = lastQuery(fake);
    expect(q.group).toBe(true);
    expect(q.path).toBe('likes');
    expect(q.cons).toEqual([{ type: 'where', field: 'by', op: '==', value: 'meera' }]);
  });
});

describe('values and errors', () => {
  it('Uint8Array photo bytes go in as Firestore Bytes and come out as the same bytes', async () => {
    const { fake, store } = make();
    const bytes = new Uint8Array(300).map((_, i) => (i * 7) % 256);
    await store.put('photos', { id: 'asha_0', owner: 'asha', bytes, w: 10, h: 10, createdAt: 1 });
    const raw = fake.docs.get('photos/asha_0')!;
    expect(raw.bytes).toBeInstanceOf(FakeBytes);
    const got = await store.get<{ bytes: Uint8Array }>('photos/asha_0');
    expect(got?.bytes).toBeInstanceOf(Uint8Array);
    expect(Array.from(got!.bytes)).toEqual(Array.from(bytes));
    // a view into a larger buffer keeps only its own bytes
    const big = new Uint8Array([9, 9, 1, 2, 3, 9]);
    await store.set('x/y', { b: big.subarray(2, 5), list: [new Uint8Array([4])] });
    const back = await store.get<{ b: Uint8Array; list: Uint8Array[] }>('x/y');
    expect(Array.from(back!.b)).toEqual([1, 2, 3]);
    expect(Array.from(back!.list[0]!)).toEqual([4]);
  });

  it('undefined fields are left out on write and delete the field on patch', async () => {
    const { fake, store } = make();
    await store.put('plants', { id: 'p1', nickname: undefined, potCm: 20, heightCm: 30 });
    expect(fake.docs.get('plants/p1')).toEqual({ id: 'p1', potCm: 20, heightCm: 30 });
    await store.patch('plants/p1', { potCm: undefined, heightCm: 35 });
    expect(fake.docs.get('plants/p1')).toEqual({ id: 'p1', heightCm: 35 });
  });

  it('permission-denied and not-found reject with the same codes the local store uses', async () => {
    // The rules refuse an update to an existing photo slot (photos are create-only).
    const { store } = make({ refuse: (op, path, exists) => op === 'write' && path.startsWith('photos/') && exists });
    await store.put('photos', { id: 'asha_0', owner: 'asha' });
    await expect(store.put('photos', { id: 'asha_0', owner: 'asha' })).rejects.toMatchObject({ name: 'StoreError', code: 'permission-denied' });
    await expect(store.patch('plants/missing', { n: 1 })).rejects.toMatchObject({ name: 'StoreError', code: 'not-found' });
    const reads = make({ refuse: (op) => op === 'read' }).store;
    await expect(reads.get('users/kabir')).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(reads.list('users')).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('bad paths reject with invalid-argument', async () => {
    const { store } = make();
    await expect(store.get('users')).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(store.list('users/u1')).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(store.put('users', { id: '' })).rejects.toMatchObject({ code: 'invalid-argument' });
  });

  it('offline, a write resolves once queued instead of waiting for the server', async () => {
    let online = true;
    const { fake, store } = make({}, { online: () => online });
    fake.state.hangWrites = true;
    online = false;
    await store.put('events', { id: 'e1', kind: 'water', at: 1 });
    expect(fake.docs.has('events/e1')).toBe(true);
  });

  it('watchDoc gives null for a missing document, then the document', async () => {
    const { store } = make();
    const seen: unknown[] = [];
    const off = store.watchDoc<{ n: number }>('users/u1', (d) => seen.push(d));
    await new Promise((r) => setTimeout(r, 5));
    await store.set('users/u1', { n: 1 });
    await new Promise((r) => setTimeout(r, 5));
    off();
    expect(seen).toEqual([null, { n: 1 }]);
  });
});

describe('watch refused by the rules (integrator, wave 9, s18 request)', () => {
  function refusing() {
    const fake = createFakeFirestore();
    const api = {
      ...fake.api,
      onSnapshot: (_t: unknown, _next: unknown, error?: (e: { code: string }) => void) => {
        setTimeout(() => error?.({ code: 'permission-denied' }), 0);
        return () => undefined;
      },
    };
    return createFirestoreStore(api as unknown as FirestoreApi, fake.db as unknown as FS.Firestore);
  }

  it('watchDoc answers null and watch answers [] on permission-denied', async () => {
    const store = refusing();
    const docs: unknown[] = [];
    const cols: unknown[] = [];
    const warn = console.warn;
    console.warn = () => undefined;
    try {
      store.watchDoc('users/u1', (d) => docs.push(d));
      store.watch('users/u1/plants', undefined, (r) => cols.push(r));
      await new Promise((r) => setTimeout(r, 5));
    } finally {
      console.warn = warn;
    }
    expect(docs).toEqual([null]);
    expect(cols).toEqual([[]]);
  });
});

describe('weak connection (s36, phone-4)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('online with a server that never answers, a write resolves as queued within 10 seconds and still lands', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { fake, store } = make({}, { online: () => true });
    expect(CONFIRM_WAIT_MS).toBe(10_000);
    fake.state.holdWrites = true;
    let done = false;
    const put = store.put('users/u1/plants', { id: 'p1', heightCm: 40 }).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(9_900);
    expect(done).toBe(false);
    expect(store.pendingWrites()).toBe(1);
    await vi.advanceTimersByTimeAsync(100);
    await put;
    expect(done).toBe(true);
    // Still queued: the phone has it, the server has not answered.
    expect(store.pendingWrites()).toBe(1);
    expect(fake.docs.get('users/u1/plants/p1')).toEqual({ id: 'p1', heightCm: 40 });
    // The server answers later: nothing is pending any more and nothing was logged.
    fake.release();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.pendingWrites()).toBe(0);
    expect(warn).not.toHaveBeenCalled();
  });

  it('a write the server answers quickly resolves at once and leaves nothing pending', async () => {
    const { store } = make({}, { online: () => true });
    await store.set('users/u1', { n: 1 });
    await store.patch('users/u1', { n: 2 });
    expect(store.pendingWrites()).toBe(0);
  });

  it('a refusal that comes after the 10 seconds is logged', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { fake, store } = make({}, { online: () => true });
    fake.state.holdWrites = true;
    const put = store.put('photos-like', { id: 'x1' });
    await vi.advanceTimersByTimeAsync(CONFIRM_WAIT_MS);
    await put;
    fake.fail('permission-denied');
    await vi.advanceTimersByTimeAsync(0);
    expect(warn).toHaveBeenCalledWith('Firestore write at photos-like/x1 failed later:', 'permission-denied');
    expect(store.pendingWrites()).toBe(0);
  });

  it('a refusal within the 10 seconds rejects the write as before', async () => {
    const { store } = make({ refuse: (op) => op === 'write' }, { online: () => true });
    await expect(store.put('things', { id: 'a' })).rejects.toMatchObject({ code: 'permission-denied' });
    expect(store.pendingWrites()).toBe(0);
  });

  it('offline writes count as pending until the server answers', async () => {
    let online = false;
    const { fake, store } = make({}, { online: () => online });
    fake.state.holdWrites = true;
    await store.put('events', { id: 'e1' });
    expect(store.pendingWrites()).toBe(1);
    online = true;
    fake.release();
    await new Promise((r) => setTimeout(r, 0));
    expect(store.pendingWrites()).toBe(0);
  });
});

describe('server-only reads and confirmed writes (s36, data-2 and data-4)', () => {
  it("confirm 'server' offline refuses with unavailable before anything is written", async () => {
    const { fake, store } = make({}, { online: () => false });
    await expect(store.put('photos', { id: 'u_0', owner: 'u' }, { confirm: 'server' })).rejects.toMatchObject({ name: 'StoreError', code: 'unavailable' });
    await expect(store.remove('photos/u_0', { confirm: 'server' })).rejects.toMatchObject({ code: 'unavailable' });
    expect(fake.calls.some((c) => c.fn === 'write')).toBe(false);
    expect(store.pendingWrites()).toBe(0);
  });

  it("confirm 'server' online waits for the server, past the 10 seconds", async () => {
    vi.useFakeTimers();
    try {
      const { fake, store } = make({}, { online: () => true });
      fake.state.holdWrites = true;
      let done = false;
      const put = store.put('photos', { id: 'u_0', owner: 'u' }, { confirm: 'server' }).then(() => (done = true));
      await vi.advanceTimersByTimeAsync(CONFIRM_WAIT_MS * 3);
      expect(done).toBe(false);
      fake.release();
      await put;
      expect(done).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("source 'server' reads refuse with unavailable offline; plain reads still answer from the cache", async () => {
    const { fake, store } = make();
    await store.set('users/u1', { n: 1 });
    await store.put('users/u1/plants', { id: 'p1' });
    fake.state.offline = true;
    expect(await store.get('users/u1')).toEqual({ n: 1 });
    expect(await store.list('users/u1/plants')).toEqual([{ id: 'p1' }]);
    await expect(store.get('users/u1', { source: 'server' })).rejects.toMatchObject({ code: 'unavailable' });
    await expect(store.list('users/u1/plants', undefined, { source: 'server' })).rejects.toMatchObject({ code: 'unavailable' });
    await expect(store.listGroup('likes', undefined, { source: 'server' })).rejects.toMatchObject({ code: 'unavailable' });
  });

  it("source 'server' online reads the server", async () => {
    const { fake, store } = make();
    await store.set('users/u1', { n: 1 });
    await store.put('users/u1/plants', { id: 'p1' });
    expect(await store.get('users/u1', { source: 'server' })).toEqual({ n: 1 });
    expect(await store.list('users/u1/plants', undefined, { source: 'server' })).toEqual([{ id: 'p1' }]);
    expect(fake.calls.map((c) => c.fn)).toEqual(expect.arrayContaining(['getDocFromServer', 'getDocsFromServer']));
  });

  it('a server read that answers from the cache all the same is treated as unreachable', async () => {
    const fake = createFakeFirestore();
    const api = {
      ...fake.api,
      getDocFromServer: async (ref: Parameters<typeof fake.api.getDoc>[0]) => ({ ...(await fake.api.getDoc(ref)), metadata: { fromCache: true } }),
      getDocsFromServer: async (q: FakeQuery) => ({ ...(await fake.api.getDocs(q)), metadata: { fromCache: true } }),
    };
    const store = createFirestoreStore(api as unknown as FirestoreApi, fake.db as unknown as FS.Firestore);
    await expect(store.get('users/u1', { source: 'server' })).rejects.toMatchObject({ code: 'unavailable' });
    await expect(store.list('users', undefined, { source: 'server' })).rejects.toMatchObject({ code: 'unavailable' });
  });

  it("count with source 'server' offline refuses instead of counting the cache", async () => {
    const { fake, store } = make();
    await store.put('c', { id: 'a', k: 1 });
    fake.state.offline = true;
    await expect(store.count('c', undefined, { source: 'server' })).rejects.toMatchObject({ code: 'unavailable' });
    expect(fake.calls.some((c) => c.fn === 'getDocsFromCache')).toBe(false);
  });
});

// ---- s36: Photos and a plant page over the adapter (data-2, phone-4). These live here because
// src/data/core must not import src/data/firebase (services.test.tsx checks that).

afterEach(() => cleanup());

const U = 'u';
const NOW = at(2026, 12, 7);
const image = (w: number, h: number) => new Blob([`${w}x${h}`], { type: 'image/jpeg' });
const CONNECTION = 'Photos need a connection. Try again when you are online.';

const codec: PhotoCodec = {
  async decode(blob) {
    const m = /^(\d+)x(\d+)$/.exec(await blob.text());
    if (!m) throw new Error('cannot decode');
    return { width: Number(m[1]), height: Number(m[2]), source: null } satisfies Decoded;
  },
  async encode(_src, w, h, q) {
    return new Blob([new Uint8Array(Math.round(w * h * q * 0.1))], { type: 'image/jpeg' });
  },
};

/** The adapter over the stand-in. `emptyCache`: this phone's cache holds nothing. */
function firestore(opts: FirestoreStoreOptions = {}, emptyCache = false) {
  const fake = createFakeFirestore();
  const api = emptyCache
    ? { ...fake.api, getDocsFromCache: async (_q: FakeQuery) => ({ metadata: { fromCache: true }, size: 0, docs: [] }) }
    : fake.api;
  const store = createFirestoreStore(api as unknown as FirestoreApi, fake.db as unknown as FS.Firestore, { uid: () => U, ...opts });
  return { fake, store };
}

const photoDoc = (n: number, kind: 'plan' | 'plant' = 'plant') => ({
  id: `${U}_${n}`, owner: U, kind, visibility: 'private' as const, bytes: new Uint8Array([n + 1]), w: 1, h: 1, createdAt: 1,
});

const writes = (fake: ReturnType<typeof createFakeFirestore>) => fake.calls.filter((c) => c.fn === 'write').map((c) => c.arg);


describe('Photos with no connection (data-2)', () => {
  async function offlineWithPlan() {
    let online = true;
    const { fake, store } = firestore({ online: () => online }, true);
    // The server already holds the floor plan in slot 0 and a plant photo in slot 3.
    await store.put(paths.photos, photoDoc(0, 'plan'));
    await store.put(paths.photos, photoDoc(3));
    await store.set(paths.user(U), { uid: U, planPhotoId: `${U}_0` });
    online = false;
    fake.state.offline = true; // getCountFromServer rejects as unavailable
    fake.calls.length = 0;
    const photos = createPhotos({ store, uid: () => U, now: () => NOW, codec });
    return { fake, store, photos };
  }

  it('save refuses with the connection message, returns no id and writes nothing', async () => {
    const { fake, photos } = await offlineWithPlan();
    const err = await photos.save(image(800, 600), 'plant', 'private').then(
      (r) => r,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(PhotoNeedsConnection);
    expect((err as Error).message).toBe(CONNECTION);
    expect(photoErrorText(err)).toBe(CONNECTION);
    expect(writes(fake)).toEqual([]);
    expect(fake.calls.some((c) => c.fn === 'getDocsFromCache')).toBe(false);
    expect(fake.docs.has(`photos/${U}_0`)).toBe(true);
  });

  it('replace refuses the same way and no old photo is removed', async () => {
    const { fake, photos } = await offlineWithPlan();
    await expect(photos.replace(`${U}_3`, { file: image(800, 600), kind: 'plant', visibility: 'private' })).rejects.toBeInstanceOf(PhotoNeedsConnection);
    expect(writes(fake)).toEqual([]);
    expect(fake.docs.has(`photos/${U}_0`)).toBe(true);
    expect(fake.docs.has(`photos/${U}_3`)).toBe(true);
  });

  it('a floor-plan change offline leaves the plan and the profile as they were', async () => {
    const { fake, store, photos } = await offlineWithPlan();
    await expect(setPlanPhoto({ store, uid: U, clock: { now: () => NOW }, photos }, image(800, 600))).rejects.toBeInstanceOf(PhotoNeedsConnection);
    expect(writes(fake)).toEqual([]);
    expect(fake.docs.get(paths.user(U))).toMatchObject({ planPhotoId: `${U}_0` });
    expect(fake.docs.has(`photos/${U}_0`)).toBe(true);
  });

  it('a photo write that goes offline after the count is refused before it is queued', async () => {
    let online = true;
    const { fake, store } = firestore({ online: () => online });
    const photos = createPhotos({
      store: {
        ...store,
        count: async (c, q, o) => {
          const n = await store.count(c, q, o);
          online = false; // the signal drops between the count and the write
          return n;
        },
      },
      uid: () => U,
      now: () => NOW,
      codec,
    });
    await expect(photos.save(image(800, 600), 'plant', 'private')).rejects.toBeInstanceOf(PhotoNeedsConnection);
    expect(writes(fake)).toEqual([]);
  });
});

describe('Replace waits for the server (data-2)', () => {
  it('below the cap the old photo is removed only after the server holds the new one', async () => {
    const { fake, store } = firestore({ online: () => true });
    await store.put(paths.photos, photoDoc(0));
    const photos = createPhotos({ store, uid: () => U, now: () => NOW, codec });
    fake.calls.length = 0;
    fake.state.holdWrites = true;
    let done = false;
    const swap = photos.replace(`${U}_0`, { file: image(800, 600), kind: 'plant', visibility: 'private' }).then((r) => ((done = true), r));
    await waitFor(() => expect(fake.held.length).toBe(1));
    // Well past the 10 seconds a sheet waits: a photo keeps waiting, and the old one stays.
    await new Promise((r) => setTimeout(r, 30));
    expect(done).toBe(false);
    expect(writes(fake)).toEqual([`photos/${U}_1`]);
    expect(fake.docs.has(`photos/${U}_0`)).toBe(true);
    fake.state.holdWrites = false;
    fake.release();
    const { photoId } = await swap;
    expect(photoId).toBe(`${U}_1`);
    expect(writes(fake)).toEqual([`photos/${U}_1`, `photos/${U}_0`]);
    expect(fake.docs.has(`photos/${U}_0`)).toBe(false);
  });
});

// ---- The screen: a plant page over the Firestore adapter.

beforeAll(() => registerExtra([fixturePlant()]));

async function plantPage(opts: FirestoreStoreOptions, entry: Partial<PlantEntry> = {}) {
  let online = true;
  const { fake, store } = firestore({ ...opts, online: () => online && (opts.online?.() ?? true) });
  const profile: Profile = { uid: U, displayName: 'Ravi Test', city: null, consentAt: NOW, analyticsOn: false, isSeller: false, createdAt: NOW };
  await store.set(paths.user(U), profile);
  await store.set(paths.member(U), { code: 'TEST01', joinedAt: NOW });
  await store.put(paths.plants(U), fixtureEntry({ id: 'p1', createdAt: NOW, updatedAt: NOW, heightCm: 30, ...entry }));
  const core: CoreServices = createLocalServices({ store, user: { uid: U, displayName: 'Ravi Test' }, clock: { now: () => NOW }, codec });
  render(
    h(MemoryRouter, { initialEntries: ['/garden/plant/p1'] },
      h(ServicesProvider, { core },
        h(ToastProvider, null,
          h(Routes, null, h(Route, { path: '/garden/plant/:id', element: h(PlantScreen) }))))),
  );
  await screen.findByTestId('plant-head');
  return { fake, store, core, goOffline: () => ((online = false), (fake.state.offline = true)) };
}

describe('A sheet on a weak connection (phone-4)', () => {
  it('with the server not answering, Save settles with the saved-on-this-phone message and the write lands later', async () => {
    const page = await plantPage({ confirmWaitMs: 40 });
    const { fake } = page;
    fake.state.holdWrites = true;
    fireEvent.click(screen.getByTestId('act-edit-plant'));
    fireEvent.change(screen.getByTestId('input-height'), { target: { value: '45' } });
    fireEvent.click(screen.getByTestId('act-save-plant'));
    expect(await screen.findByText(SAVED_ON_PHONE)).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId('sheet-edit-plant')).toBeNull());
    // The edit is on the phone and still waiting for the server.
    expect(fake.held.length).toBeGreaterThan(0);
    expect(fake.docs.get(`${paths.plants(U)}/p1`)).toMatchObject({ heightCm: 45 });
    fake.state.holdWrites = false;
    fake.release();
    await waitFor(() => expect(page.store.pendingWrites()).toBe(0));
    expect(fake.docs.get(`${paths.plants(U)}/p1`)).toMatchObject({ heightCm: 45 });
  });

  it('with the server answering, Save says Saved.', async () => {
    await plantPage({});
    fireEvent.click(screen.getByTestId('act-edit-plant'));
    fireEvent.change(screen.getByTestId('input-height'), { target: { value: '50' } });
    fireEvent.click(screen.getByTestId('act-save-plant'));
    expect(await screen.findByText('Saved.')).toBeTruthy();
    expect(screen.queryByText(SAVED_ON_PHONE)).toBeNull();
  });

  it('a plant photo picked offline shows the connection message and keeps the old photo', async () => {
    const page = await plantPage({}, { photoId: `${U}_0`, thumb: 'data:image/jpeg;base64,AA' });
    await page.store.put(paths.photos, photoDoc(0));
    page.goOffline();
    fireEvent.click(screen.getByTestId('act-set-photo'));
    fireEvent.change(await screen.findByTestId('input-library-plant-photo'), { target: { files: [new File(['800x600'], 'leaf.jpg', { type: 'image/jpeg' })] } });
    fireEvent.click(await screen.findByTestId('act-use-square'));
    expect(await screen.findByText(CONNECTION)).toBeTruthy();
    expect(page.fake.docs.has(`photos/${U}_0`)).toBe(true);
    expect(page.fake.docs.get(`${paths.plants(U)}/p1`)).toMatchObject({ photoId: `${U}_0` });
  });
});

