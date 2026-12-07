import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { createLocalStore } from '../data/core/localStore';
import { paths } from '../data/core/paths';
import type { Store } from '../data/core/store';
import type { PlantEntry, Space, Stats } from '../domain/types';
import { addEntry, archiveEntry, createSpace, moveToHave, updateEntry, writeStats } from './actions';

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
