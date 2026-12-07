// s35 (wave 12): the review fixes. Skip-wet kept per season and capped, Undo, Today after midnight,
// zone-worded bloom months, air plant and orchid checks, and the Light check card.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getPlant, isStub, registerExtra, type CatalogPlant } from '../catalog/core';
import { paths } from '../data/core/paths';
import type { CareEvent, PlantEntry, Space } from '../domain/types';
import { deleteEvent, logTask, skipWet } from './actions';
import { expectation, readAdj, seasonAdj, waterCheck, waterGapDays } from './engine';
import { DAY, at, ev, fixtureEntry, fixturePlant } from './fixtures';
import { PlantLog } from './PlantSlots';
import { makeServices, recordEvents, resetEvents, UID, Wrap } from './testkit';
import { TodayScreen } from './Today';

const realPlant = (id: string): CatalogPlant => {
  const p = getPlant(id);
  if (!p || isStub(p)) throw new Error(`no data for ${id}`);
  return p;
};

const plant = fixturePlant(); // every 3 days in every season
const sunLover = fixturePlant({
  id: 'fixture-care-sunlover',
  english: 'Test marigold',
  light: { text: 'Full sun all day.', why: 'Flowers need sun to open.', need: 'full-sun', ok: ['full-sun', 'part-sun'] },
});
beforeAll(() => registerExtra([plant, sunLover]));

beforeEach(async () => {
  await recordEvents();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  resetEvents();
});

const entryPath = (id: string) => `${paths.plants(UID)}/${id}`;

describe('"Still wet, skip" is kept per season and capped (requirements-4, data-5)', () => {
  const tulsi = realPlant('tulsi');
  const may = at(2027, 5, 15);

  it('five skips in August leave May at most one day over the summer gap', async () => {
    let t = at(2026, 8, 3);
    const core = await makeServices(() => t);
    const s = { ...core, uid: UID };
    const start = fixtureEntry({ id: 'tulsi-1', catalogId: 'tulsi', createdAt: t, updatedAt: t });
    await core.store.put(paths.plants(UID), start);
    for (let i = 0; i < 5; i++) {
      const cur = (await core.store.get<PlantEntry>(entryPath('tulsi-1')))!;
      await skipWet(s, cur, 'north-plains');
      t += 2 * DAY;
    }
    const saved = (await core.store.get<PlantEntry>(entryPath('tulsi-1')))!;
    const summerGap = waterGapDays(start, tulsi, 'north-plains', may);
    expect(waterGapDays(saved, tulsi, 'north-plains', may)).toBeLessThanOrEqual(summerGap + 1);
    expect(waterGapDays(saved, tulsi, 'north-plains', may)).toBe(summerGap);
    // The monsoon learnt its lesson, capped at 2 days.
    expect(seasonAdj(saved.waterAdjDays, 'monsoon')).toBe(2);
    expect(waterGapDays(saved, tulsi, 'north-plains', at(2026, 8, 20))).toBe(waterGapDays(start, tulsi, 'north-plains', at(2026, 8, 20)) + 2);
    // Nine skips in July (data-5): 15 May next year is at most 3 days for a 1-day summer tulsi.
    expect(waterGapDays(saved, tulsi, 'north-plains', may)).toBeLessThanOrEqual(3);
  });

  it('an older flat adjustment counts for every season, held to 2 days', () => {
    expect(readAdj(5)).toEqual({ summer: 2, monsoon: 2, autumn: 2, winter: 2 });
    expect(readAdj(-5).summer).toBe(-2);
    expect(readAdj(0)).toEqual({ summer: 0, monsoon: 0, autumn: 0, winter: 0 });
  });

  it('"Dry, watered" on a task a day or more overdue takes one day off; on time it changes nothing', async () => {
    const t = at(2026, 8, 20);
    const core = await makeServices(t);
    const s = { ...core, uid: UID };
    const e = fixtureEntry({ id: 'tulsi-2', catalogId: 'tulsi' });
    await core.store.put(paths.plants(UID), e);
    await skipWet(s, e, 'north-plains');
    await skipWet(s, (await core.store.get<PlantEntry>(entryPath('tulsi-2')))!, 'north-plains');
    let cur = (await core.store.get<PlantEntry>(entryPath('tulsi-2')))!;
    expect(seasonAdj(cur.waterAdjDays, 'monsoon')).toBe(2);

    await logTask(s, cur.id, 'water', { entry: cur, overdueDays: 0, zone: 'north-plains' });
    cur = (await core.store.get<PlantEntry>(entryPath('tulsi-2')))!;
    expect(seasonAdj(cur.waterAdjDays, 'monsoon')).toBe(2);

    await logTask(s, cur.id, 'water', { entry: cur, overdueDays: 1, zone: 'north-plains' });
    cur = (await core.store.get<PlantEntry>(entryPath('tulsi-2')))!;
    expect(seasonAdj(cur.waterAdjDays, 'monsoon')).toBe(1);

    await logTask(s, cur.id, 'water', { entry: cur, overdueDays: 3, zone: 'north-plains' });
    await logTask(s, cur.id, 'water', { entry: (await core.store.get<PlantEntry>(entryPath('tulsi-2')))!, overdueDays: 3, zone: 'north-plains' });
    cur = (await core.store.get<PlantEntry>(entryPath('tulsi-2')))!;
    expect(seasonAdj(cur.waterAdjDays, 'monsoon')).toBe(0);
  });

  it('Today\'s "Dry, watered" on an overdue card lowers the adjustment', async () => {
    const watered = at(2026, 8, 1);
    const now = watered + 6 * DAY; // 3-day plant, 3 days overdue
    const core = await makeServices(now);
    const e = fixtureEntry({ id: 'p-late', waterAdjDays: 0 });
    const withAdj = { ...e, waterAdjDays: (await import('./engine')).writeAdj({ summer: 0, monsoon: 1, autumn: 0, winter: 0 }) };
    await core.store.put(paths.plants(UID), withAdj);
    await core.store.put(paths.events(UID), ev('p-late', 'water', watered));
    render(
      <Wrap core={core}>
        <TodayScreen />
      </Wrap>,
    );
    fireEvent.click(await screen.findByTestId('act-log-water'));
    await waitFor(async () => expect(seasonAdj((await core.store.get<PlantEntry>(entryPath('p-late')))!.waterAdjDays, 'monsoon')).toBe(0));
  });
});

describe('Undo and the log delete (requirements-7)', () => {
  const watered = at(2026, 1, 10);
  const now = watered + 4 * DAY;

  it('"Dry, watered" offers Undo, which removes that event and brings the task back', async () => {
    const core = await makeServices(now);
    await core.store.put(paths.plants(UID), fixtureEntry({ id: 'p1' }));
    await core.store.put(paths.events(UID), ev('p1', 'water', watered));
    render(
      <Wrap core={core}>
        <TodayScreen />
      </Wrap>,
    );
    fireEvent.click(await screen.findByTestId('act-log-water'));
    const toast = await screen.findByTestId('toast');
    expect(toast.textContent).toMatch(/Watered/);
    await waitFor(() => expect(screen.queryByTestId('act-log-water')).toBeNull());
    expect((await core.store.list<CareEvent>(paths.events(UID))).filter((e) => e.kind === 'water')).toHaveLength(2);

    fireEvent.click(within(toast).getByTestId('act-undo'));
    expect(await screen.findByTestId('act-log-water')).toBeTruthy();
    const left = await core.store.list<CareEvent>(paths.events(UID));
    expect(left.map((e) => e.id)).toEqual([`water-${watered}`]);
    expect(screen.queryByTestId('act-undo')).toBeNull();
  });

  it('Undo after "Still wet, skip" also puts the adjustment back', async () => {
    const core = await makeServices(now);
    await core.store.put(paths.plants(UID), fixtureEntry({ id: 'p1' }));
    await core.store.put(paths.events(UID), ev('p1', 'water', watered));
    render(
      <Wrap core={core}>
        <TodayScreen />
      </Wrap>,
    );
    fireEvent.click(await screen.findByTestId('act-skip-wet'));
    const toast = await screen.findByTestId('toast');
    expect(toast.textContent).toMatch(/winter's gap is a day longer/);
    await waitFor(async () => expect(seasonAdj((await core.store.get<PlantEntry>(entryPath('p1')))!.waterAdjDays, 'winter')).toBe(1));
    fireEvent.click(within(toast).getByTestId('act-undo'));
    expect(await screen.findByTestId('act-skip-wet')).toBeTruthy();
    expect((await core.store.get<PlantEntry>(entryPath('p1')))!.waterAdjDays).toBe(0);
    expect((await core.store.list<CareEvent>(paths.events(UID))).some((e) => e.kind === 'skip-wet')).toBe(false);
  });

  it('the Undo offer fades after about 6 seconds', async () => {
    const core = await makeServices(now);
    await core.store.put(paths.plants(UID), fixtureEntry({ id: 'p1' }));
    await core.store.put(paths.events(UID), ev('p1', 'water', watered));
    render(
      <Wrap core={core}>
        <TodayScreen />
      </Wrap>,
    );
    const btn = await screen.findByTestId('act-log-water');
    const { vi } = await import('vitest');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      await act(async () => {
        fireEvent.click(btn);
        await vi.advanceTimersByTimeAsync(50);
      });
      expect(screen.getByTestId('act-undo')).toBeTruthy();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6100);
      });
      expect(screen.queryByTestId('act-undo')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('the newest log row can be deleted, after a confirm; older rows have no delete', async () => {
    const core = await makeServices(now);
    await core.store.put(paths.plants(UID), fixtureEntry({ id: 'p1' }));
    await core.store.put(paths.events(UID), ev('p1', 'water', watered - 3 * DAY));
    await core.store.put(paths.events(UID), ev('p1', 'water', watered));
    render(
      <Wrap core={core}>
        <PlantLog entryId="p1" />
      </Wrap>,
    );
    await waitFor(() => expect(screen.getAllByTestId('log-item')).toHaveLength(2));
    const dels = screen.getAllByTestId('act-delete-log');
    expect(dels).toHaveLength(1);
    expect(within(screen.getAllByTestId('log-item')[0]!).getByTestId('act-delete-log')).toBeTruthy();
    fireEvent.click(dels[0]!);
    fireEvent.click(await screen.findByTestId('act-confirm'));
    await waitFor(() => expect(screen.getAllByTestId('log-item')).toHaveLength(1));
    const left = await core.store.list<CareEvent>(paths.events(UID));
    expect(left.map((e) => e.at)).toEqual([watered - 3 * DAY]);
  });
});

describe('Today after midnight (requirements-9)', () => {
  it('a visibilitychange to visible shows the new day\'s tasks with no reload', async () => {
    const watered = at(2026, 1, 10); // noon; a 3-day plant is due 13 Jan
    let t = new Date(2026, 0, 12, 23, 30).getTime();
    const core = await makeServices(() => t);
    await core.store.put(paths.plants(UID), fixtureEntry({ id: 'p1' }));
    await core.store.put(paths.events(UID), ev('p1', 'water', watered));
    render(
      <Wrap core={core}>
        <TodayScreen />
      </Wrap>,
    );
    expect(await screen.findByTestId('today-empty')).toBeTruthy();
    expect(screen.getByTestId('screen-today').textContent).toMatch(/12 Jan/);

    t = new Date(2026, 0, 13, 7, 0).getTime();
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(await screen.findByTestId('act-log-water')).toBeTruthy();
    expect(screen.getByTestId('screen-today').textContent).toMatch(/13 Jan/);
    expect(screen.queryByTestId('today-empty')).toBeNull();
  });

  it('pageshow does the same', async () => {
    const watered = at(2026, 1, 10);
    let t = new Date(2026, 0, 12, 21, 0).getTime();
    const core = await makeServices(() => t);
    await core.store.put(paths.plants(UID), fixtureEntry({ id: 'p1' }));
    await core.store.put(paths.events(UID), ev('p1', 'water', watered));
    render(
      <Wrap core={core}>
        <TodayScreen />
      </Wrap>,
    );
    expect(await screen.findByTestId('today-empty')).toBeTruthy();
    t = new Date(2026, 0, 15, 8, 0).getTime();
    act(() => {
      window.dispatchEvent(new Event('pageshow'));
    });
    expect(await screen.findByTestId('act-log-water')).toBeTruthy();
  });
});

describe('zone months (requirements-6)', () => {
  const lemon = realPlant('lemon');
  const now = at(2026, 12, 7);
  const entry = fixtureEntry({ catalogId: 'lemon', ageMonthsAtAdd: 14, acquiredOn: '2026-12-07' });

  it('reads differently for the hills and the humid coast, and names the north plains as the reference', () => {
    const hills = expectation(entry, lemon, now, 'hills')!;
    const coast = expectation(entry, lemon, now, 'coastal-humid')!;
    expect(hills.detail).not.toBe(coast.detail);
    for (const x of [hills, coast]) expect(x.detail).toMatch(/In the north plains it flowers in Feb, Mar, Apr, Jul and Aug\./);
    expect(hills.detail).toMatch(/hills.*later/);
    expect(coast.detail).toMatch(/humid coast.*earlier/);
  });

  it('in the north plains it reads the months plainly', () => {
    const x = expectation(entry, lemon, now, 'north-plains')!;
    expect(x.detail).toMatch(/It flowers in Feb, Mar, Apr, Jul and Aug\./);
    expect(x.detail).not.toMatch(/In the north plains/);
  });

  it('every zone gets its own line', () => {
    const details = (['north-plains', 'west-arid', 'coastal-humid', 'deccan', 'east-humid', 'hills'] as const).map((z) => expectation(entry, lemon, now, z)!.detail);
    expect(new Set(details).size).toBe(6);
  });
});

describe('air plant and moth orchid checks (wave 5 integrator)', () => {
  it('each has its own check line and no soil check', () => {
    for (const id of ['air-plant', 'moth-orchid']) {
      const c = waterCheck(realPlant(id));
      expect(c.label, id).not.toBe('Soil check first');
      expect(c.step, id).not.toMatch(/soil/i);
      expect(c.skip, id).not.toBe('Still wet, skip');
    }
    expect(waterCheck(realPlant('air-plant')).step).toMatch(/curl or feel stiff: soak it/);
    expect(waterCheck(realPlant('moth-orchid')).step).toMatch(/Roots grey and bark light: water/);
    expect(waterCheck(realPlant('tulsi')).label).toBe('Soil check first');
  });

  it('Today shows them with their own words', async () => {
    const now = at(2026, 5, 15);
    const core = await makeServices(now);
    await core.store.put(paths.plants(UID), fixtureEntry({ id: 'ap', catalogId: 'air-plant' }));
    await core.store.put(paths.plants(UID), fixtureEntry({ id: 'mo', catalogId: 'moth-orchid' }));
    render(
      <Wrap core={core}>
        <TodayScreen />
      </Wrap>,
    );
    await waitFor(() => expect(screen.getAllByTestId('task-water')).toHaveLength(2));
    const text = screen.getByTestId('screen-today').textContent ?? '';
    expect(text).not.toMatch(/Soil check first/);
    expect(text).not.toMatch(/Push a finger/);
    expect(text).not.toMatch(/Still wet, skip/);
    expect(text).toMatch(/Leaf check first/);
    expect(text).toMatch(/Root check first/);
  });
});

describe('the Light check card (wave 11, s22)', () => {
  it('shows today-fit-warning for a sun lover short of sun, and nothing for a good spot', async () => {
    const now = at(2026, 1, 20);
    const core = await makeServices(now);
    const dim: Space = { id: 'dim', name: 'Bedroom window', kind: 'window', facing: 'W', openness: 'window', createdAt: now, updatedAt: now };
    const bright: Space = { id: 'bright', name: 'Front balcony', kind: 'balcony', facing: 'S', openness: 'open', createdAt: now, updatedAt: now };
    await core.store.put(paths.spaces(UID), dim);
    await core.store.put(paths.spaces(UID), bright);
    await core.store.put(paths.plants(UID), fixtureEntry({ id: 'sl-dim', catalogId: 'fixture-care-sunlover', spaceId: 'dim' }));
    await core.store.put(paths.plants(UID), fixtureEntry({ id: 'sl-bright', catalogId: 'fixture-care-sunlover', spaceId: 'bright', nickname: 'Sunny' }));
    render(
      <Wrap core={core}>
        <TodayScreen />
      </Wrap>,
    );
    const warnings = await screen.findAllByTestId('today-fit-warning');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]!.textContent).toMatch(/^Test marigold is short of sun: /);
    expect(screen.getByTestId('today-fit').textContent).toMatch(/Light check/);
  });
});

describe('deleting a skip or a late watering from the log (s46, requirements-r2-2)', () => {
  const watered = at(2026, 1, 10);
  const now = watered + 4 * DAY; // 3-day plant, a day overdue, in winter

  it('after skipWet and deleting that event from the log, seasonAdj is back to its value before the skip', async () => {
    const core = await makeServices(now);
    const s = { ...core, uid: UID };
    const { writeAdj } = await import('./engine');
    const start = fixtureEntry({ id: 'p1', waterAdjDays: writeAdj({ summer: 1, monsoon: 2, autumn: 0, winter: 0 }) });
    await core.store.put(paths.plants(UID), start);
    await core.store.put(paths.events(UID), ev('p1', 'water', watered));
    const gapBefore = waterGapDays(start, plant, 'north-plains', now);

    const skip = await skipWet(s, start, 'north-plains');
    expect((skip as CareEvent & { adj?: number }).adj).toBe(1);
    const stored = await core.store.get<CareEvent & { adj?: number }>(`${paths.events(UID)}/${skip.id}`);
    expect(stored?.adj).toBe(1);
    expect(seasonAdj((await core.store.get<PlantEntry>(entryPath('p1')))!.waterAdjDays, 'winter')).toBe(1);

    render(
      <Wrap core={core}>
        <PlantLog entryId="p1" />
      </Wrap>,
    );
    await waitFor(() => expect(screen.getAllByTestId('log-item')).toHaveLength(2));
    expect(screen.getAllByTestId('log-item')[0]!.textContent).toMatch(/Soil still wet, skipped/);
    fireEvent.click(screen.getByTestId('act-delete-log'));
    expect((await screen.findByTestId('confirm-dialog')).textContent).toMatch(/watering gap goes back to what it was/);
    fireEvent.click(await screen.findByTestId('act-confirm'));
    await waitFor(() => expect(screen.getAllByTestId('log-item')).toHaveLength(1));
    await waitFor(async () => expect(seasonAdj((await core.store.get<PlantEntry>(entryPath('p1')))!.waterAdjDays, 'winter')).toBe(0));
    const after = (await core.store.get<PlantEntry>(entryPath('p1')))!;
    expect(readAdj(after.waterAdjDays)).toEqual(readAdj(start.waterAdjDays)); // other seasons untouched
    expect(waterGapDays(after, plant, 'north-plains', now)).toBe(gapBefore);
  });

  it('a skip the cap held records 0, and deleting it leaves the cap where it is', async () => {
    const core = await makeServices(now);
    const s = { ...core, uid: UID };
    const { writeAdj } = await import('./engine');
    const start = fixtureEntry({ id: 'p1', waterAdjDays: writeAdj({ summer: 0, monsoon: 0, autumn: 0, winter: 2 }) });
    await core.store.put(paths.plants(UID), start);
    const skip = await skipWet(s, start, 'north-plains');
    expect((skip as CareEvent & { adj?: number }).adj).toBe(0);
    await deleteEvent(s, { id: skip.id }, 'north-plains');
    expect(await core.store.get(`${paths.events(UID)}/${skip.id}`)).toBeNull();
    expect(seasonAdj((await core.store.get<PlantEntry>(entryPath('p1')))!.waterAdjDays, 'winter')).toBe(2);
  });

  it('deleting an overdue "Dry, watered" that lowered the gap restores it; an on-time one changes nothing', async () => {
    const core = await makeServices(now);
    const s = { ...core, uid: UID };
    const { writeAdj } = await import('./engine');
    const start = fixtureEntry({ id: 'p2', waterAdjDays: writeAdj({ summer: 0, monsoon: 0, autumn: 0, winter: 2 }) });
    await core.store.put(paths.plants(UID), start);
    const late = await logTask(s, 'p2', 'water', { entry: start, overdueDays: 1, zone: 'north-plains' });
    expect((late as CareEvent & { adj?: number }).adj).toBe(-1);
    expect(seasonAdj((await core.store.get<PlantEntry>(entryPath('p2')))!.waterAdjDays, 'winter')).toBe(1);
    await deleteEvent(s, late, 'north-plains');
    expect(seasonAdj((await core.store.get<PlantEntry>(entryPath('p2')))!.waterAdjDays, 'winter')).toBe(2);

    const onTime = await logTask(s, 'p2', 'water', { entry: (await core.store.get<PlantEntry>(entryPath('p2')))!, overdueDays: 0, zone: 'north-plains' });
    expect((onTime as CareEvent & { adj?: number }).adj).toBeUndefined();
    await deleteEvent(s, onTime, 'north-plains');
    expect(seasonAdj((await core.store.get<PlantEntry>(entryPath('p2')))!.waterAdjDays, 'winter')).toBe(2);
  });

  it('an overdue "Dry, watered" at zero records 0 and deleting it leaves zero', async () => {
    const core = await makeServices(now);
    const s = { ...core, uid: UID };
    const start = fixtureEntry({ id: 'p3' });
    await core.store.put(paths.plants(UID), start);
    const late = await logTask(s, 'p3', 'water', { entry: start, overdueDays: 2, zone: 'north-plains' });
    expect((late as CareEvent & { adj?: number }).adj).toBe(0);
    await deleteEvent(s, late, 'north-plains');
    expect(seasonAdj((await core.store.get<PlantEntry>(entryPath('p3')))!.waterAdjDays, 'winter')).toBe(0);
  });

  it('a skip deleted after another phone already lowered the gap never takes it below zero', async () => {
    const core = await makeServices(now);
    const s = { ...core, uid: UID };
    const start = fixtureEntry({ id: 'p4' });
    await core.store.put(paths.plants(UID), start);
    const skip = await skipWet(s, start, 'north-plains');
    await core.store.patch(entryPath('p4'), { waterAdjDays: 0 });
    await deleteEvent(s, skip, 'north-plains');
    expect(seasonAdj((await core.store.get<PlantEntry>(entryPath('p4')))!.waterAdjDays, 'winter')).toBe(0);
  });
});
