// s41: the demo stays fresh for a returning visitor, a changed seed reaches every stored demo, and
// Leave the demo clears the flag and opens Welcome.
import { describe, expect, it, vi } from 'vitest';
import { dueTasks } from '../../care/engine';
import { seedSolace } from '../../demo/seed';
import { addDays, dayString } from '../../domain/dates';
import type { CareEvent, PlantEntry, Post } from '../../domain/types';
import { currentDemoSeedVersion, DEMO_META_PATH, DEMO_UID, ensureDemoSeed, isDemoAddress, leaveDemo, resetDemo, type DemoMeta } from './demo';
import { createLocalStore, type LocalStore } from './localStore';
import { paths } from './paths';

const DAY = 86_400_000;
const T0 = new Date(2026, 11, 8, 9, 30).getTime();

function memSession(): Storage {
  const m = new Map<string, string>();
  return {
    get length() {
      return m.size;
    },
    clear: () => m.clear(),
    getItem: (k) => m.get(k) ?? null,
    key: (i) => [...m.keys()][i] ?? null,
    removeItem: (k) => void m.delete(k),
    setItem: (k, v) => void m.set(k, String(v)),
  };
}

async function fresh(): Promise<LocalStore> {
  const store = createLocalStore({ demo: true, persist: false });
  await store.ready;
  return store;
}

async function today(store: LocalStore, now: number) {
  const plants = await store.list<PlantEntry>(paths.plants(DEMO_UID));
  const events = await store.list<CareEvent>(paths.events(DEMO_UID));
  return dueTasks(plants, events, now, 'north-plains').map((t) => `${t.entryId}:${t.kind}:${t.overdueDays}`).sort();
}

describe('demo dates stay fresh (data-8)', () => {
  it('a demo seeded three days ago opens with every date moved forward by three days', async () => {
    const store = await fresh();
    expect(await ensureDemoSeed(store, T0)).toBe(true);
    const before = await store.list<CareEvent>(paths.events(DEMO_UID));
    const plantsBefore = await store.list<PlantEntry>(paths.plants(DEMO_UID));
    const postsBefore = await store.list<Post>(paths.posts);
    const firstVisit = await today(store, T0);
    expect(firstVisit.length).toBeGreaterThan(0);

    const later = T0 + 3 * DAY;
    expect(await ensureDemoSeed(store, later)).toBe(false);
    const after = await store.list<CareEvent>(paths.events(DEMO_UID));
    const byId = new Map(after.map((e) => [e.id, e]));
    expect(after.length).toBe(before.length);
    for (const e of before) expect(byId.get(e.id)!.at).toBe(Math.min(e.at + 3 * DAY, later));
    const plantsAfter = new Map((await store.list<PlantEntry>(paths.plants(DEMO_UID))).map((p) => [p.id, p]));
    for (const p of plantsBefore) {
      expect(plantsAfter.get(p.id)!.createdAt).toBe(p.createdAt + 3 * DAY);
      if (p.acquiredOn) expect(plantsAfter.get(p.id)!.acquiredOn).toBe(addDays(p.acquiredOn, 3));
    }
    const postsAfter = new Map((await store.list<Post>(paths.posts)).map((p) => [p.id, p]));
    for (const p of postsBefore) expect(postsAfter.get(p.id)!.createdAt).toBe(p.createdAt + 3 * DAY);

    // Today shows the same tasks as on the first visit, and the same as a demo seeded today.
    expect(await today(store, later)).toEqual(firstVisit);
    const other = await fresh();
    await ensureDemoSeed(other, later);
    expect(await today(store, later)).toEqual(await today(other, later));

    const meta = await store.get<DemoMeta>(DEMO_META_PATH);
    expect(meta).toEqual({ version: currentDemoSeedVersion(), seededAt: T0 + 3 * DAY });
  });

  it("the review's check: ten days later the worst overdue figure is the first visit's", async () => {
    const store = await fresh();
    await ensureDemoSeed(store, T0);
    const worst = async (now: number) => {
      const plants = await store.list<PlantEntry>(paths.plants(DEMO_UID));
      const events = await store.list<CareEvent>(paths.events(DEMO_UID));
      return Math.max(0, ...dueTasks(plants, events, now, 'north-plains').map((t) => t.overdueDays));
    };
    const first = await worst(T0);
    await ensureDemoSeed(store, T0 + 10 * DAY);
    expect(await worst(T0 + 10 * DAY)).toBe(first);
  });

  it('a care log written in the demo moves with the rest, and never lands in the future', async () => {
    const store = await fresh();
    await ensureDemoSeed(store, T0);
    // Logged late in the evening; the visitor comes back two days later in the morning.
    const evening = T0 + 12 * 3_600_000;
    await store.put(paths.events(DEMO_UID), { id: 'visitor-log', plantId: 'x', kind: 'water', at: evening } satisfies CareEvent);
    const back = T0 + 2 * DAY - 3_600_000;
    await ensureDemoSeed(store, back);
    const e = await store.get<CareEvent>(`${paths.events(DEMO_UID)}/visitor-log`);
    expect(e!.at).toBe(back);
    expect(dayString(e!.at)).toBe(addDays(dayString(T0), 2));
  });

  it('opening again on the same day changes nothing', async () => {
    const store = await fresh();
    await ensureDemoSeed(store, T0);
    const before = await store.list<CareEvent>(paths.events(DEMO_UID));
    expect(await ensureDemoSeed(store, T0 + 8 * 3_600_000)).toBe(false);
    expect(await store.list<CareEvent>(paths.events(DEMO_UID))).toEqual(before);
    expect((await store.get<DemoMeta>(DEMO_META_PATH))!.seededAt).toBe(T0);
  });
});

describe('a changed seed reaches every stored demo', () => {
  it('a database stored with an older seed version is seeded again on open', async () => {
    const store = await fresh();
    await seedSolace(store, T0);
    await store.set(DEMO_META_PATH, { version: currentDemoSeedVersion() - 1, seededAt: T0 } satisfies DemoMeta);
    await store.put(paths.plants(DEMO_UID), { id: 'added-by-visitor', catalogId: 'tulsi', status: 'planned', spaceId: null, waterAdjDays: 0, createdAt: T0, updatedAt: T0 } satisfies PlantEntry);
    expect(await ensureDemoSeed(store, T0 + DAY)).toBe(true);
    expect(await store.get(`${paths.plants(DEMO_UID)}/added-by-visitor`)).toBeNull();
    expect(await store.get<DemoMeta>(DEMO_META_PATH)).toEqual({ version: currentDemoSeedVersion(), seededAt: T0 + DAY });
  });

  it('a database from before seed versions (no version stored) is seeded again', async () => {
    const store = await fresh();
    await seedSolace(store, T0);
    await store.put(paths.plants(DEMO_UID), { id: 'added-by-visitor', catalogId: 'tulsi', status: 'planned', spaceId: null, waterAdjDays: 0, createdAt: T0, updatedAt: T0 } satisfies PlantEntry);
    expect(await ensureDemoSeed(store, T0)).toBe(true);
    expect(await store.get(`${paths.plants(DEMO_UID)}/added-by-visitor`)).toBeNull();
  });

  it('a database on the current version keeps what the visitor added', async () => {
    const store = await fresh();
    await ensureDemoSeed(store, T0);
    await store.put(paths.plants(DEMO_UID), { id: 'added-by-visitor', catalogId: 'tulsi', status: 'planned', spaceId: null, waterAdjDays: 0, createdAt: T0, updatedAt: T0 } satisfies PlantEntry);
    expect(await ensureDemoSeed(store, T0 + DAY)).toBe(false);
    expect(await store.get(`${paths.plants(DEMO_UID)}/added-by-visitor`)).not.toBeNull();
  });

  it('Reset demo stores the seed time and version', async () => {
    const store = await fresh();
    await ensureDemoSeed(store, T0);
    await resetDemo(store, T0 + 5 * DAY);
    expect(await store.get<DemoMeta>(DEMO_META_PATH)).toEqual({ version: currentDemoSeedVersion(), seededAt: T0 + 5 * DAY });
  });
});

describe('Leave the demo (phone-3)', () => {
  it('clears the demo flag and opens /?demo=0', () => {
    const session = memSession();
    expect(isDemoAddress('?demo=1', session)).toBe(true);
    expect(isDemoAddress('', session)).toBe(true);
    const go = vi.fn();
    leaveDemo(session, go);
    expect(go).toHaveBeenCalledWith('/?demo=0');
    expect(isDemoAddress('', session)).toBe(false);
  });
});
