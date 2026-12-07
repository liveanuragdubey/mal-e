import { describe, expect, it } from 'vitest';
import type * as FS from 'firebase/firestore';
import { runStoreContract } from '../core/store.contract';
import { createFakeFirestore, DOC_ID, FakeBytes, type FakeQuery } from './fakeFirestore';
import { createFirestoreStore, planQuery, type FirestoreApi, type FirestoreStoreOptions } from './firestoreStore';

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
