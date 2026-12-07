import { describe, expect, it, vi } from 'vitest';
import { createLocalStore } from './localStore';
import { touchActive } from './stats';

const NOW = new Date(2026, 11, 7, 9, 30).getTime();
const svc = (store: ReturnType<typeof createLocalStore>, now = NOW) => ({ store, uid: 'u1', clock: { now: () => now } });

describe('touchActive patches lastActiveDay alone (s33, data-7)', () => {
  it('patches only lastActiveDay and never writes the counts back', async () => {
    const store = createLocalStore();
    await store.set('stats/u1', { have: 4, planned: 2, gone: 1, lastActiveDay: '2026-11-30' });
    const set = vi.spyOn(store, 'set');
    const patch = vi.spyOn(store, 'patch');
    await touchActive(svc(store));
    expect(set).not.toHaveBeenCalled();
    expect(patch).toHaveBeenCalledWith('stats/u1', { lastActiveDay: '2026-12-07' });
    expect(await store.get('stats/u1')).toEqual({ have: 4, planned: 2, gone: 1, lastActiveDay: '2026-12-07' });
  });

  it('keeps counts another phone wrote after this phone read the document', async () => {
    const store = createLocalStore();
    await store.set('stats/u1', { have: 1, planned: 0, gone: 0, lastActiveDay: '2026-12-01' });
    const realGet = store.get.bind(store);
    vi.spyOn(store, 'get').mockImplementation(async (path: string) => {
      const stale = await realGet(path);
      // Another phone adds a plant between this phone's read and its write.
      await store.set('stats/u1', { have: 2, planned: 0, gone: 0, lastActiveDay: '2026-12-01' });
      return stale as never;
    });
    await touchActive(svc(store));
    expect(await realGet('stats/u1')).toEqual({ have: 2, planned: 0, gone: 0, lastActiveDay: '2026-12-07' });
  });

  it('writes nothing when today is already marked', async () => {
    const store = createLocalStore();
    await store.set('stats/u1', { have: 1, planned: 0, gone: 0, lastActiveDay: '2026-12-07' });
    const patch = vi.spyOn(store, 'patch');
    const set = vi.spyOn(store, 'set');
    await touchActive(svc(store));
    expect(patch).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
  });

  it('creates the document with zero counts when it is missing', async () => {
    const store = createLocalStore();
    await touchActive(svc(store));
    expect(await store.get('stats/u1')).toEqual({ have: 0, planned: 0, gone: 0, lastActiveDay: '2026-12-07' });
  });

  it('does nothing when signed out', async () => {
    const store = createLocalStore();
    const set = vi.spyOn(store, 'set');
    await touchActive({ store, uid: null, clock: { now: () => NOW } });
    expect(set).not.toHaveBeenCalled();
  });
});
