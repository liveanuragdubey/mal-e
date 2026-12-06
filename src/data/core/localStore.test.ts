import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createLocalStore, DEMO_DB, LOCAL_DB } from './localStore';
import { runStoreContract } from './store.contract';

runStoreContract(() => createLocalStore(), 'local, memory');
runStoreContract(() => createLocalStore({ persist: true, idb: new IDBFactory() as unknown as globalThis.IDBFactory }), 'local, IndexedDB');

describe('createLocalStore', () => {
  it('rejects a refused write with code permission-denied and keeps nothing', async () => {
    const store = createLocalStore({ refuse: (op, path) => op === 'write' && path.startsWith('photos/') });
    await expect(store.put('photos', { id: 'u1_0', owner: 'u1' })).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(store.set('photos/u1_1', { owner: 'u1' })).rejects.toMatchObject({ code: 'permission-denied' });
    expect(await store.get('photos/u1_0')).toBeNull();
    await store.put('plants', { id: 'p1' });
    expect(await store.get('plants/p1')).toEqual({ id: 'p1' });
  });

  it('rejects a refused read with code permission-denied', async () => {
    const store = createLocalStore({ refuse: (op, path) => op === 'read' && path.startsWith('invites') });
    await store.set('invites/GREEN', { active: true });
    await expect(store.get('invites/GREEN')).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(store.list('invites')).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('is memory only under vitest and names its database', () => {
    const store = createLocalStore();
    expect(store.persistent).toBe(false);
    expect(store.dbName).toBe(LOCAL_DB);
    expect(createLocalStore({ demo: true }).dbName).toBe(DEMO_DB);
  });

  it('persists to IndexedDB, photo bytes included, and reloads them', async () => {
    const idb = new IDBFactory() as unknown as globalThis.IDBFactory;
    const a = createLocalStore({ persist: true, idb, demo: true });
    await a.put('photos', { id: 'u1_0', owner: 'u1', bytes: new Uint8Array([9, 8, 7]) });
    await a.set('users/u1', { displayName: 'Asha' });
    const b = createLocalStore({ persist: true, idb, demo: true });
    const photo = await b.get<{ bytes: Uint8Array }>('photos/u1_0');
    expect(Array.from(photo?.bytes ?? [])).toEqual([9, 8, 7]);
    expect(await b.get('users/u1')).toEqual({ displayName: 'Asha' });
    const names = (await idb.databases()).map((d) => d.name);
    expect(names).toContain(DEMO_DB);
    expect(names).not.toContain(LOCAL_DB);
    // a store on the other database sees nothing
    const local = createLocalStore({ persist: true, idb });
    expect(await local.size()).toBe(0);
    await b.clear();
    const c = createLocalStore({ persist: true, idb, demo: true });
    expect(await c.size()).toBe(0);
  });

  it('watchDoc follows one document', async () => {
    const store = createLocalStore();
    const seen: unknown[] = [];
    const off = store.watchDoc('users/u1', (d) => seen.push(d));
    await Promise.resolve();
    await store.set('users/u1', { displayName: 'Asha' });
    await store.patch('users/u1', { 'city.name': 'Pune' });
    await store.set('users/u2', { displayName: 'Ravi' });
    off();
    await store.remove('users/u1');
    expect(seen).toEqual([null, { displayName: 'Asha' }, { displayName: 'Asha', city: { name: 'Pune' } }]);
  });

  it('rejects bad paths', async () => {
    const store = createLocalStore();
    await expect(store.get('users')).rejects.toMatchObject({ code: 'invalid-argument' });
    await expect(store.list('users/u1')).rejects.toMatchObject({ code: 'invalid-argument' });
  });
});
