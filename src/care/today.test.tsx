import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { registerExtra } from '../catalog/core';
import { paths } from '../data/core/paths';
import { touchActive } from '../data/core/stats';
import type { CareEvent, PlantEntry, Space, Stats } from '../domain/types';
import { addNote, logTask, skipWet } from './actions';
import { MAX_WATER_ADJ, nextDue, readAdj, seasonAdj } from './engine';
import { DAY, at, ev, fixtureEntry, fixturePlant } from './fixtures';
import { makeServices, recordEvents, resetEvents, UID, Wrap, type Sent } from './testkit';
import { TodayScreen } from './Today';

vi.mock('../data/core/stats', async (orig) => {
  const m = await orig<typeof import('../data/core/stats')>();
  return { ...m, touchActive: vi.fn(m.touchActive) };
});

const plant = fixturePlant(); // every 3 days, fed Mar to Sep every 4 weeks, pruned in March
beforeAll(() => registerExtra([plant]));

let sent: Sent[];
beforeEach(async () => {
  sent = await recordEvents();
  localStorage.clear();
  vi.mocked(touchActive).mockClear();
});
afterEach(() => {
  cleanup();
  resetEvents();
});

const taskDone = () => sent.filter((s) => s.name === 'task_done').map((s) => s.params);

async function seed(now: number, entry: PlantEntry, events: CareEvent[], spaces: Space[] = []) {
  const core = await makeServices(now);
  await core.store.put(paths.plants(UID), entry);
  for (const e of events) await core.store.put(paths.events(UID), e);
  for (const s of spaces) await core.store.put(paths.spaces(UID), s);
  return core;
}

describe('Today: watering starts with a soil check (R-14)', () => {
  const watered = at(2026, 1, 10);
  const now = watered + 4 * DAY;
  const entry = fixtureEntry({ id: 'p1', acquiredOn: '2026-01-01', createdAt: at(2026, 1, 1) });
  const balcony: Space = { id: 's1', name: 'Living balcony', kind: 'balcony', facing: 'N', openness: 'open', createdAt: now, updatedAt: now };

  it('lists a 3-day plant 4 days after watering, with the soil check, grouped under its space', async () => {
    const core = await seed(now, { ...entry, spaceId: 's1' }, [ev('p1', 'water', watered)], [balcony]);
    render(
      <Wrap core={core}>
        <TodayScreen />
      </Wrap>,
    );
    expect((await screen.findByTestId('act-log-water')).textContent).toBe('Dry, watered');
    expect(screen.getByTestId('act-skip-wet').textContent).toBe('Still wet, skip');
    expect(screen.getByText('Push a finger 2 cm into the soil. Water only if it feels dry.')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toMatch(/\d+ to do/);
    expect(screen.getByLabelText('Living balcony')).toBeTruthy();
    expect(screen.getByTestId('screen-today').textContent).not.toMatch(/Asha/);
  });

  // s35: the adjustment is now kept per season (packed into waterAdjDays), so the old "raises waterAdjDays by 1"
  // reads the winter value; the old 7-day cap became 2 (review findings requirements-4 and data-5).
  it('"Still wet, skip" writes skip-wet, moves the task 2 days on, raises this season\'s adjustment by 1', async () => {
    const core = await seed(now, entry, [ev('p1', 'water', watered)]);
    render(
      <Wrap core={core}>
        <TodayScreen />
      </Wrap>,
    );
    fireEvent.click(await screen.findByTestId('act-skip-wet'));
    await waitFor(() => expect(screen.queryByTestId('act-skip-wet')).toBeNull());

    const events = await core.store.list<CareEvent>(paths.events(UID));
    const skip = events.find((e) => e.kind === 'skip-wet')!;
    expect(skip).toMatchObject({ plantId: 'p1', at: now });
    const saved = (await core.store.get<PlantEntry>(`${paths.plants(UID)}/p1`))!;
    expect(readAdj(saved.waterAdjDays)).toEqual({ summer: 0, monsoon: 0, autumn: 0, winter: 1 });
    expect(nextDue(saved, plant, events, now, 'north-plains').find((d) => d.kind === 'water')!.at).toBe(now + 2 * DAY);
    expect(touchActive).toHaveBeenCalled();
    expect(taskDone()).toContainEqual(expect.objectContaining({ kind: 'water', result: 'skipped' }));
  });

  it('a season\'s adjustment never goes above 2 days', async () => {
    const core = await seed(now, entry, []);
    const s = { ...core, uid: UID };
    for (let i = 0; i < 4; i++) {
      const cur = (await core.store.get<PlantEntry>(`${paths.plants(UID)}/p1`))!;
      await skipWet(s, cur, 'north-plains');
    }
    expect(seasonAdj((await core.store.get<PlantEntry>(`${paths.plants(UID)}/p1`))!.waterAdjDays, 'winter')).toBe(MAX_WATER_ADJ);
    expect(MAX_WATER_ADJ).toBe(2);
    // An older flat value of 7 reads as 2, and a skip keeps it there.
    const core2 = await seed(now, { ...entry, waterAdjDays: 7 }, []);
    await skipWet({ ...core2, uid: UID }, { id: 'p1', waterAdjDays: 7 });
    expect(seasonAdj((await core2.store.get<PlantEntry>(`${paths.plants(UID)}/p1`))!.waterAdjDays, 'winter')).toBe(2);
  });

  it('"Dry, watered" logs water, calls touchActive and tracks done', async () => {
    const core = await seed(now, entry, [ev('p1', 'water', watered)]);
    render(
      <Wrap core={core}>
        <TodayScreen />
      </Wrap>,
    );
    fireEvent.click(await screen.findByTestId('act-log-water'));
    await waitFor(() => expect(screen.queryByTestId('act-log-water')).toBeNull());
    const events = await core.store.list<CareEvent>(paths.events(UID));
    expect(events.filter((e) => e.kind === 'water')).toHaveLength(2);
    expect(touchActive).toHaveBeenCalled();
    expect(taskDone()).toContainEqual(expect.objectContaining({ kind: 'water', result: 'done' }));
    const stats = await core.store.get<Stats>(paths.stat(UID));
    expect(stats?.lastActiveDay).toBe('2026-01-14');
  });
});

describe('Today: other tasks', () => {
  it('fertilise shows in a feeding month with Done and Later; Done tracks done; Later hides it', async () => {
    const now = at(2026, 4, 15);
    const entry = fixtureEntry({ id: 'p2', createdAt: at(2025, 1, 1) });
    const core = await seed(now, entry, [ev('p2', 'water', now - DAY), ev('p2', 'fertilise', at(2026, 3, 1)), ev('p2', 'prune', at(2026, 3, 2)), ev('p2', 'repot', at(2026, 3, 3))]);
    render(
      <Wrap core={core}>
        <TodayScreen />
      </Wrap>,
    );
    fireEvent.click(await screen.findByTestId('act-log-fertilise'));
    await waitFor(() => expect(taskDone()).toContainEqual(expect.objectContaining({ kind: 'fertilise', result: 'done' })));
    expect(touchActive).toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId('today-empty').textContent).toBe('Nothing to do today. Leaving them alone is care too.'));
    expect(screen.getByTestId('today-next').textContent).toMatch(/^Next: /);
  });

  it('no fertilise task outside the plant\'s months', async () => {
    const now = at(2026, 12, 7);
    const entry = fixtureEntry({ id: 'p3', createdAt: at(2025, 1, 1) });
    const core = await seed(now, entry, [ev('p3', 'water', now - DAY), ev('p3', 'repot', now - DAY)]);
    render(
      <Wrap core={core}>
        <TodayScreen />
      </Wrap>,
    );
    expect(await screen.findByTestId('today-empty')).toBeTruthy();
    expect(screen.queryByTestId('act-log-fertilise')).toBeNull();
  });

  it('Later puts a task off for 3 days', async () => {
    const now = at(2026, 4, 15);
    const entry = fixtureEntry({ id: 'p4', createdAt: at(2025, 1, 1) });
    const core = await seed(now, entry, [ev('p4', 'water', now - DAY), ev('p4', 'prune', at(2026, 3, 2)), ev('p4', 'repot', at(2026, 3, 3))]);
    render(
      <Wrap core={core}>
        <TodayScreen />
      </Wrap>,
    );
    fireEvent.click(await screen.findByTestId('act-later-fertilise'));
    await waitFor(() => expect(screen.queryByTestId('act-later-fertilise')).toBeNull());
    expect(taskDone()).toEqual([]);
  });

  it('with no plants, it says what to do next', async () => {
    const core = await makeServicesOnly();
    render(
      <Wrap core={core}>
        <TodayScreen />
      </Wrap>,
    );
    expect(await screen.findByText('No plants yet')).toBeTruthy();
    expect(screen.getByTestId('act-open-garden')).toBeTruthy();
  });
});

async function makeServicesOnly() {
  return (await import('./testkit')).makeServices(at(2026, 1, 1));
}

describe('actions', () => {
  it('logTask and addNote call touchActive; logTask tracks task_done done', async () => {
    const core = await makeServicesOnly();
    const s = { ...core, uid: UID };
    await act(async () => {
      await logTask(s, 'p9', 'prune');
      await addNote(s, 'p9', 'New leaf today');
    });
    expect(touchActive).toHaveBeenCalledTimes(2);
    expect(taskDone()).toEqual([expect.objectContaining({ kind: 'prune', result: 'done' })]);
    const notes = (await core.store.list<CareEvent>(paths.events(UID))).filter((e) => e.kind === 'note');
    expect(notes[0]!.note).toBe('New leaf today');
  });
});
