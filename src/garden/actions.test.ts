import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { createLocalStore } from '../data/core/localStore';
import { paths } from '../data/core/paths';
import type { Store } from '../data/core/store';
import type { PlantEntry, PlantRequest, Space, Stats } from '../domain/types';
import { addEntry, adoptCatalogPlant, archiveEntry, createSpace, moveToHave, removeEntry, removeEntryPhoto, shippedRequestFor, updateEntry, writeStats } from './actions';

const UID = 'u-garden-1';
const NOW = new Date(2026, 0, 15, 12).getTime();
const svc = (store: Store, now = NOW) => ({ store, uid: UID, clock: { now: () => now } });
const mem = () => createLocalStore({ persist: false });

describe('addEntry (R-1)', () => {
  it('writes a "have" entry with waterAdjDays 0, kept after the store is re-created, and counts it in stats', async () => {
    const idb = new IDBFactory() as unknown as globalThis.IDBFactory;
    const first = createLocalStore({ persist: true, idb });
    await first.ready;
    const e = await addEntry(svc(first), { catalogId: 'money-plant', status: 'have', spaceId: null });
    expect(e).toMatchObject({ catalogId: 'money-plant', status: 'have', spaceId: null, waterAdjDays: 0, createdAt: NOW, updatedAt: NOW });
    expect(e.id).toHaveLength(20);
    await addEntry(svc(first), { catalogId: 'peace-lily', status: 'planned', spaceId: null });

    const again = createLocalStore({ persist: true, idb });
    await again.ready;
    const rows = await again.list<PlantEntry>(paths.plants(UID));
    expect(rows.map((r) => r.id)).toContain(e.id);
    expect(rows.find((r) => r.id === e.id)).toMatchObject({ status: 'have', waterAdjDays: 0 });
    expect(await again.get<Stats>(paths.stat(UID))).toEqual({ have: 1, planned: 1, gone: 0, lastActiveDay: '2026-01-15' });
  });

  it('takes a custom plant with its name and group, and refuses one with no name', async () => {
    const store = mem();
    const e = await addEntry(svc(store), { catalogId: null, customName: '  Granny’s cutting ', customGroup: 'succulent', status: 'have', spaceId: null });
    expect(e).toMatchObject({ catalogId: null, customName: 'Granny’s cutting', customGroup: 'succulent' });
    await expect(addEntry(svc(store), { catalogId: null, customName: ' ', status: 'have', spaceId: null })).rejects.toThrow();
  });

  it('needs a signed-in person', async () => {
    await expect(addEntry({ store: mem(), uid: null, clock: { now: () => NOW } }, { catalogId: 'money-plant', status: 'have', spaceId: null })).rejects.toThrow();
  });
});

describe('changes keep stats current (R-3, R-4)', () => {
  it('moveToHave keeps the space and dates it today; archiveEntry sets gone with the reason', async () => {
    const store = mem();
    const space = await createSpace(svc(store), { name: 'Living balcony', kind: 'balcony' });
    expect(space).toMatchObject({ facing: null, openness: 'open', kind: 'balcony' });
    const p = await addEntry(svc(store), { catalogId: 'tulsi', status: 'planned', spaceId: space.id });
    const later = NOW + 3 * 86_400_000;
    await moveToHave(svc(store, later), p.id);
    const got = (await store.get<PlantEntry>(`${paths.plants(UID)}/${p.id}`))!;
    expect(got).toMatchObject({ status: 'have', spaceId: space.id, acquiredOn: '2026-01-18', createdAt: NOW, updatedAt: later });
    expect(await store.get<Stats>(paths.stat(UID))).toMatchObject({ have: 1, planned: 0, gone: 0, lastActiveDay: '2026-01-18' });

    await archiveEntry(svc(store, later), p.id, 'Too much water');
    expect(await store.get<PlantEntry>(`${paths.plants(UID)}/${p.id}`)).toMatchObject({ status: 'gone', goneReason: 'Too much water' });
    expect(await store.get<Stats>(paths.stat(UID))).toMatchObject({ have: 0, planned: 0, gone: 1 });
  });

  it('updateEntry with an undefined field removes it from the document', async () => {
    const store = mem();
    const p = await addEntry(svc(store), { catalogId: 'tulsi', status: 'have', spaceId: null });
    await updateEntry(svc(store), p.id, { heightCm: 30, nickname: 'Tulsi ji' });
    expect(await store.get<PlantEntry>(`${paths.plants(UID)}/${p.id}`)).toMatchObject({ heightCm: 30, nickname: 'Tulsi ji' });
    await updateEntry(svc(store), p.id, { heightCm: undefined });
    const got = (await store.get<PlantEntry>(`${paths.plants(UID)}/${p.id}`))!;
    expect('heightCm' in got).toBe(false);
    expect(got.nickname).toBe('Tulsi ji');
  });

  it('writeStats counts from scratch', async () => {
    const store = mem();
    const base = { catalogId: 'tulsi', spaceId: null, waterAdjDays: 0, createdAt: NOW, updatedAt: NOW };
    for (const [i, status] of (['have', 'have', 'gone', 'planned'] as const).entries()) await store.put(paths.plants(UID), { ...base, id: `p${i}`, status });
    await writeStats(svc(store));
    expect(await store.get<Stats>(paths.stat(UID))).toEqual({ have: 2, planned: 1, gone: 1, lastActiveDay: '2026-01-15' });
    const spaces = await store.list<Space>(paths.spaces(UID));
    expect(spaces).toEqual([]);
  });
});

describe('Remove (s33, requirements-1)', () => {
  const photo = (id: string) => ({ id, owner: UID, kind: 'plant', visibility: 'private', bytes: new Uint8Array([1]), w: 1, h: 1, createdAt: NOW });
  const removeSvc = (store: Store) => ({ ...svc(store), photos: { remove: (id: string) => store.remove(paths.photo(id)) } });

  it('removes a planned and a have entry with their events, health records and photos; stats.gone stays', async () => {
    const store = mem();
    const keep = await addEntry(svc(store), { catalogId: 'tulsi', status: 'have', spaceId: null });
    const dead = await addEntry(svc(store), { catalogId: 'tulsi', status: 'have', spaceId: null });
    await archiveEntry(svc(store), dead.id, 'Too much sun');
    const planned = await addEntry(svc(store), { catalogId: 'fern', status: 'planned', spaceId: null });
    const have = await addEntry(svc(store), { catalogId: 'money-plant', status: 'have', spaceId: null });
    await store.put(paths.photos, photo(`${UID}_0`));
    await store.put(paths.photos, photo(`${UID}_1`));
    await updateEntry(svc(store), have.id, { photoId: `${UID}_0`, thumb: 'data:image/jpeg;base64,AA' });
    await store.put(paths.events(UID), { id: 'ev1', plantId: have.id, kind: 'water', at: NOW });
    await store.put(paths.events(UID), { id: 'ev2', plantId: keep.id, kind: 'water', at: NOW });
    await store.put(paths.health(UID), { id: 'h1', plantId: have.id, kind: 'diagnose', at: NOW, mode: 'sample', photoId: `${UID}_1`, result: {} });
    expect(await store.get<Stats>(paths.stat(UID))).toMatchObject({ have: 2, planned: 1, gone: 1 });

    await removeEntry(removeSvc(store), planned.id);
    expect(await store.get(`${paths.plants(UID)}/${planned.id}`)).toBeNull();
    expect(await store.get<Stats>(paths.stat(UID))).toMatchObject({ have: 2, planned: 0, gone: 1 });

    await removeEntry(removeSvc(store), have.id);
    expect(await store.get(`${paths.plants(UID)}/${have.id}`)).toBeNull();
    expect(await store.get(paths.photo(`${UID}_0`))).toBeNull();
    expect(await store.get(paths.photo(`${UID}_1`))).toBeNull();
    expect((await store.list<{ id: string }>(paths.events(UID))).map((e) => e.id)).toEqual(['ev2']);
    expect(await store.list(paths.health(UID))).toEqual([]);
    expect(await store.get<Stats>(paths.stat(UID))).toMatchObject({ have: 1, planned: 0, gone: 1 });
  });

  it('refuses a plant that did not make it, and "Didn\'t make it" still adds one to stats.gone', async () => {
    const store = mem();
    const p = await addEntry(svc(store), { catalogId: 'tulsi', status: 'have', spaceId: null });
    expect(await store.get<Stats>(paths.stat(UID))).toMatchObject({ have: 1, gone: 0 });
    await archiveEntry(svc(store), p.id, 'Not sure');
    expect(await store.get<Stats>(paths.stat(UID))).toMatchObject({ have: 0, gone: 1 });
    await expect(removeEntry(removeSvc(store), p.id)).rejects.toThrow();
    expect(await store.get<PlantEntry>(`${paths.plants(UID)}/${p.id}`)).toMatchObject({ status: 'gone' });
  });

  it('removeEntryPhoto patches the entry first, then removes the photo', async () => {
    const store = mem();
    const p = await addEntry(svc(store), { catalogId: 'tulsi', status: 'have', spaceId: null });
    await store.put(paths.photos, photo(`${UID}_3`));
    await updateEntry(svc(store), p.id, { photoId: `${UID}_3`, thumb: 'data:image/jpeg;base64,AA', heightCm: 20 });
    const cur = (await store.get<PlantEntry>(`${paths.plants(UID)}/${p.id}`))!;
    await removeEntryPhoto(removeSvc(store), cur);
    const got = (await store.get<PlantEntry>(`${paths.plants(UID)}/${p.id}`))!;
    expect('photoId' in got || 'thumb' in got).toBe(false);
    expect(got.heightCm).toBe(20);
    expect(await store.get(paths.photo(`${UID}_3`))).toBeNull();
  });
});

describe('Edits patch only what changed (s33, data-7)', () => {
  it('updateEntry calls patch with the changed fields and updatedAt, and never puts the whole entry', async () => {
    const store = mem();
    const p = await addEntry(svc(store), { catalogId: 'tulsi', status: 'have', spaceId: null });
    const put = vi.spyOn(store, 'put');
    const patch = vi.spyOn(store, 'patch');
    const later = NOW + 1000;
    await updateEntry(svc(store, later), p.id, { heightCm: 40 });
    expect(put).not.toHaveBeenCalled();
    expect(patch).toHaveBeenCalledTimes(1);
    expect(patch).toHaveBeenCalledWith(`${paths.plants(UID)}/${p.id}`, { heightCm: 40, updatedAt: later });
  });

  it('a field changed on another phone in between survives a stale phone\'s edit', async () => {
    const server = mem();
    const p = await addEntry(svc(server), { catalogId: 'tulsi', status: 'have', spaceId: 's1' });
    const staleCopy = (await server.get<PlantEntry>(`${paths.plants(UID)}/${p.id}`))!;
    // Phone B marks it gone; phone A still holds the old copy and adds a height.
    await archiveEntry(svc(server), p.id, 'Too much water');
    const phoneA: Store = new Proxy(server, {
      get(t, k) {
        if (k === 'get') return async (path: string) => (path.endsWith(p.id) ? staleCopy : t.get(path));
        const v = (t as unknown as Record<string | symbol, unknown>)[k];
        return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
      },
    });
    await updateEntry(svc(phoneA), p.id, { heightCm: 40 });
    expect(await server.get<PlantEntry>(`${paths.plants(UID)}/${p.id}`)).toMatchObject({ status: 'gone', goneReason: 'Too much water', heightCm: 40, spaceId: 's1' });
  });

  it('updateEntry on a missing plant says so', async () => {
    await expect(updateEntry(svc(mem()), 'nope', { heightCm: 4 })).rejects.toThrow('That plant is not in your garden');
  });

});

describe('Custom plant to guide (s33, requirements-10 b)', () => {
  const req = (over: Partial<PlantRequest>): PlantRequest => ({ id: 'r1', by: UID, name: 'Aunt Lila cutting', status: 'added', catalogId: 'tulsi', createdAt: NOW, updatedAt: NOW, ...over });

  it('matches a shipped request by name with case and spaces ignored', () => {
    const entry = { id: 'c1', catalogId: null, customName: 'aunt lila  Cutting', status: 'have', spaceId: null, waterAdjDays: 0, createdAt: NOW, updatedAt: NOW } as PlantEntry;
    expect(shippedRequestFor(entry, [req({})])?.id).toBe('r1');
    expect(shippedRequestFor(entry, [req({ status: 'accepted' })])).toBeNull();
    expect(shippedRequestFor(entry, [req({ catalogId: undefined })])).toBeNull();
    expect(shippedRequestFor(entry, [req({ name: 'Another plant' })])).toBeNull();
    expect(shippedRequestFor({ ...entry, catalogId: 'tulsi' }, [req({})])).toBeNull();
  });

  it('adoptCatalogPlant sets catalogId and keeps the name and space', async () => {
    const store = mem();
    const c = await addEntry(svc(store), { catalogId: null, customName: 'Aunt Lila cutting', customGroup: 'succulent', status: 'have', spaceId: 's1' });
    await adoptCatalogPlant(svc(store), c.id, 'tulsi');
    expect(await store.get<PlantEntry>(`${paths.plants(UID)}/${c.id}`)).toMatchObject({ catalogId: 'tulsi', customName: 'Aunt Lila cutting', spaceId: 's1', status: 'have' });
  });
});
