// The shared behaviour tests both adapters pass: `runStoreContract(makeStore)`.
// Import it only from test files (it uses vitest). Each test asks for a fresh store and also writes
// under its own collection names, so a shared emulator project gives the same results.

import { describe, expect, it } from 'vitest';
import type { Query, Store } from './store';

type Thing = { id: string; name: string; n: number; tags: string[]; kind: string; at?: number };

let run = 0;

async function waitFor(check: () => boolean, ms = 4000): Promise<void> {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
}

export function runStoreContract(makeStore: () => Store | Promise<Store>, label = 'store'): void {
  describe(`Store contract: ${label}`, () => {
    // A fresh collection name for each test.
    const col = (name: string) => `c${Date.now().toString(36)}${(run++).toString(36)}_${name}`;

    async function seeded(): Promise<{ store: Store; things: string }> {
      const store = await makeStore();
      const things = col('things');
      const rows: Thing[] = [
        { id: 'a', name: 'Areca', n: 5, tags: ['indoor', 'palm'], kind: 'foliage', at: 100 },
        { id: 'b', name: 'Basil', n: 2, tags: ['edible'], kind: 'edible', at: 300 },
        { id: 'c', name: 'Croton', n: 9, tags: ['indoor'], kind: 'foliage', at: 200 },
        { id: 'd', name: 'Dahlia', n: 7, tags: ['balcony', 'flower'], kind: 'flowering' },
        { id: 'e', name: 'Eugenia', n: 2, tags: [], kind: 'balcony', at: 400 },
      ];
      for (const r of rows) await store.put(things, r);
      return { store, things };
    }

    const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

    it('put then get returns the whole document; a missing one is null', async () => {
      const store = await makeStore();
      const c = col('put');
      await store.put(c, { id: 'x1', name: 'Tulsi', n: 1, tags: ['herb'], nested: { a: 1 }, bytes: new Uint8Array([1, 2, 3]) });
      const got = await store.get<{ id: string; name: string; nested: { a: number }; bytes: Uint8Array }>(`${c}/x1`);
      expect(got?.id).toBe('x1');
      expect(got?.name).toBe('Tulsi');
      expect(got?.nested).toEqual({ a: 1 });
      expect(Array.from(got?.bytes ?? [])).toEqual([1, 2, 3]);
      expect(await store.get(`${c}/nope`)).toBeNull();
      // put replaces the whole document
      await store.put(c, { id: 'x1', name: 'Tulsi two', n: 2, tags: [] });
      const again = await store.get<Record<string, unknown>>(`${c}/x1`);
      expect(again?.name).toBe('Tulsi two');
      expect(again && 'nested' in again).toBe(false);
    });

    it('set writes a document whose id is not in it', async () => {
      const store = await makeStore();
      const c = col('users');
      await store.set(`${c}/u1`, { displayName: 'Asha', city: null });
      expect(await store.get(`${c}/u1`)).toEqual({ displayName: 'Asha', city: null });
      await store.set(`${c}/u1`, { displayName: 'Asha K' });
      expect(await store.get(`${c}/u1`)).toEqual({ displayName: 'Asha K' });
    });

    it('list with where ==, in, array-contains, >= and <=', async () => {
      const { store, things } = await seeded();
      expect(ids(await store.list<Thing>(things))).toEqual(['a', 'b', 'c', 'd', 'e']);
      expect(ids(await store.list<Thing>(things, { where: [['kind', '==', 'foliage']] }))).toEqual(['a', 'c']);
      expect(ids(await store.list<Thing>(things, { where: [['kind', 'in', ['edible', 'balcony']]] }))).toEqual(['b', 'e']);
      expect(ids(await store.list<Thing>(things, { where: [['tags', 'array-contains', 'indoor']] }))).toEqual(['a', 'c']);
      expect(ids(await store.list<Thing>(things, { where: [['n', '>=', 7]] }))).toEqual(['c', 'd']);
      expect(ids(await store.list<Thing>(things, { where: [['n', '<=', 2]] }))).toEqual(['b', 'e']);
      expect(ids(await store.list<Thing>(things, { where: [['n', '>=', 2], ['n', '<=', 5]] }))).toEqual(['a', 'b', 'e']);
      expect(ids(await store.list<Thing>(things, { where: [['kind', '==', 'foliage'], ['n', '>=', 6]] }))).toEqual(['c']);
      expect(await store.list<Thing>(things, { where: [['kind', '==', 'cactus']] })).toEqual([]);
    });

    it('orderBy, limit and after', async () => {
      const { store, things } = await seeded();
      expect(ids(await store.list<Thing>(things, { orderBy: ['n', 'asc'] }))).toEqual(['b', 'e', 'a', 'd', 'c']);
      expect(ids(await store.list<Thing>(things, { orderBy: ['n', 'desc'] }))).toEqual(['c', 'd', 'a', 'e', 'b']); // ties go by id in the same direction, as in Firestore
      expect(ids(await store.list<Thing>(things, { orderBy: ['name', 'asc'], limit: 2 }))).toEqual(['a', 'b']);
      // after is a cursor on the orderBy field: pages of 2 by `at`, newest first
      const page1 = await store.list<Thing>(things, { orderBy: ['at', 'desc'], limit: 2 });
      expect(ids(page1)).toEqual(['e', 'b']);
      const page2 = await store.list<Thing>(things, { orderBy: ['at', 'desc'], limit: 2, after: page1[page1.length - 1]!.at });
      expect(ids(page2)).toEqual(['c', 'a']);
      const page3 = await store.list<Thing>(things, { orderBy: ['at', 'desc'], limit: 2, after: page2[page2.length - 1]!.at });
      expect(page3).toEqual([]);
      // where with orderBy and limit together
      expect(ids(await store.list<Thing>(things, { where: [['kind', '==', 'foliage']], orderBy: ['n', 'desc'], limit: 1 }))).toEqual(['c']);
    });

    it('watch calls back at once and after every change to the collection', async () => {
      const store = await makeStore();
      const c = col('watch');
      const calls: string[][] = [];
      const off = store.watch<Thing>(c, { orderBy: ['n', 'asc'] }, (rows) => calls.push(ids(rows)));
      await waitFor(() => calls.length >= 1);
      expect(calls[calls.length - 1]).toEqual([]);
      await store.put(c, { id: 'p', name: 'Pothos', n: 3, tags: [], kind: 'foliage' });
      await waitFor(() => calls.some((r) => r.join() === 'p'));
      await store.put(c, { id: 'q', name: 'Queen', n: 1, tags: [], kind: 'foliage' });
      await waitFor(() => calls.some((r) => r.join() === 'q,p'));
      await store.patch(`${c}/q`, { n: 8 });
      await waitFor(() => calls.some((r) => r.join() === 'p,q'));
      await store.remove(`${c}/p`);
      await waitFor(() => calls[calls.length - 1]!.join() === 'q');
      // a change in another collection does not call back
      const before = calls.length;
      await store.put(col('other'), { id: 'z', name: 'Zinnia', n: 1, tags: [], kind: 'flowering' });
      off();
      await store.put(c, { id: 'r', name: 'Rose', n: 4, tags: [], kind: 'flowering' });
      await new Promise((r) => setTimeout(r, 50));
      expect(calls.length).toBe(before);
    });

    it('patch changes only the named fields', async () => {
      const store = await makeStore();
      const c = col('patch');
      await store.put(c, { id: 'p1', name: 'Jade', n: 1, tags: ['succulent'], kind: 'indoor' });
      await store.patch(`${c}/p1`, { n: 4, kind: 'balcony' });
      expect(await store.get(`${c}/p1`)).toEqual({ id: 'p1', name: 'Jade', n: 4, tags: ['succulent'], kind: 'balcony' });
      await expect(store.patch(`${c}/missing`, { n: 1 })).rejects.toMatchObject({ code: 'not-found' });
    });

    it('remove deletes the document; removing a missing one is fine', async () => {
      const { store, things } = await seeded();
      await store.remove(`${things}/c`);
      expect(await store.get(`${things}/c`)).toBeNull();
      expect(ids(await store.list<Thing>(things))).toEqual(['a', 'b', 'd', 'e']);
      await store.remove(`${things}/c`);
    });

    it('count equals the list length', async () => {
      const { store, things } = await seeded();
      const queries: (Query | undefined)[] = [
        undefined,
        { where: [['kind', '==', 'foliage']] },
        { where: [['n', '>=', 3]] },
        { where: [['tags', 'array-contains', 'nothing']] },
      ];
      for (const q of queries) {
        expect(await store.count(things, q)).toBe((await store.list(things, q)).length);
      }
      expect(await store.count(things)).toBe(5);
      expect(await store.count(col('empty'))).toBe(0);
    });

    it('listGroup finds likes and comments across posts, with their paths', async () => {
      const store = await makeStore();
      const posts = col('posts');
      const me = `u${Date.now().toString(36)}${run++}`;
      await store.set(`${posts}/p1/likes/${me}`, { by: me, at: 1 });
      await store.set(`${posts}/p2/likes/${me}`, { by: me, at: 2 });
      await store.set(`${posts}/p2/likes/someone-else`, { by: 'someone-else', at: 3 });
      await store.put(`${posts}/p1/comments`, { id: 'k1', by: me, byName: 'Asha', text: 'Lovely', hidden: false, createdAt: 1 });
      await store.put(`${posts}/p2/comments`, { id: 'k2', by: 'someone-else', byName: 'Ravi', text: 'Same', hidden: false, createdAt: 2 });
      const likes = await store.listGroup<{ by: string; at: number }>('likes', { where: [['by', '==', me]] });
      expect(likes.map((l) => l._path).sort()).toEqual([`${posts}/p1/likes/${me}`, `${posts}/p2/likes/${me}`]);
      expect(likes.every((l) => l.by === me)).toBe(true);
      const comments = await store.listGroup<{ id: string; by: string }>('comments', { where: [['by', '==', me]] });
      expect(comments.map((c) => c._path)).toEqual([`${posts}/p1/comments/k1`]);
      expect(comments[0]?.id).toBe('k1');
    });
  });
}
