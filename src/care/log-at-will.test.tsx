// s63 (wave 26, R-57): Watered, Fed, Pruned and Repotted logged from the plant page whenever it happened.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { registerExtra } from '../catalog/core';
import { paths } from '../data/core/paths';
import type { CareEvent, Ms, PlantEntry, TaskKind } from '../domain/types';
import { LOG_BACK_DAYS, LogWhenRefused, logCare, logTask, logTimeFor, logWhenFault, type CareEventAdj } from './actions';
import { dueTasks, nextDue, seasonAdj, writeAdj } from './engine';
import { DAY, at, ev, fixtureEntry, fixturePlant } from './fixtures';
import { PlantLog } from './PlantSlots';
import { makeServices, recordEvents, resetEvents, UID, Wrap, type Sent } from './testkit';
import { TodayScreen } from './Today';
import { demoEvents, demoPlants } from '../demo/seed';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const plant = fixturePlant(); // every 3 days in every season; feeds Mar to Sep; prunes in March; repots every 24 months
beforeAll(() => registerExtra([plant]));

let sent: Sent[] = [];
beforeEach(async () => {
  sent = await recordEvents();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  resetEvents();
});

const NOW = at(2026, 12, 14); // noon, winter in the north plains
const ZONE = 'north-plains' as const;
const entryPath = (id: string) => `${paths.plants(UID)}/${id}`;
/** 09:00 India time on a day of December 2026. */
const nineIst = (d: number, m = 12): Ms => Date.UTC(2026, m - 1, d, 3, 30);
/** The stored adjustment with winter at +2. */
const WINTER_PLUS_2 = writeAdj({ summer: 0, monsoon: 0, autumn: 0, winter: 2 });

async function setup(entry: PlantEntry, events: CareEvent[] = [], now: Ms = NOW) {
  const core = await makeServices(now);
  await core.store.put(paths.plants(UID), entry);
  for (const e of events) await core.store.put(paths.events(UID), e);
  return core;
}

async function eventsOf(core: Awaited<ReturnType<typeof makeServices>>, plantId: string): Promise<CareEventAdj[]> {
  const rows = await core.store.list<CareEventAdj>(paths.events(UID));
  return rows.filter((e) => e.plantId === plantId).sort((a, b) => a.at - b.at);
}

function renderLog(core: Awaited<ReturnType<typeof makeServices>>, entryId = 'p1') {
  return render(
    <Wrap core={core}>
      <PlantLog entryId={entryId} />
    </Wrap>,
  );
}

const waterAt = (entry: PlantEntry, events: CareEvent[], now: Ms) => nextDue(entry, plant, events, now, ZONE).find((d) => d.kind === 'water')!.at;

describe('the Log care row on the plant page', () => {
  it('shows Watered, Fed, Pruned and Repotted on a bought plant', async () => {
    const core = await setup(fixtureEntry({ id: 'p1' }));
    renderLog(core);
    const row = await screen.findByTestId('log-care');
    expect(within(row).getByText('Log care')).toBeTruthy();
    for (const [id, label] of [
      ['act-log-water', 'Watered'],
      ['act-log-fertilise', 'Fed'],
      ['act-log-prune', 'Pruned'],
      ['act-log-repot', 'Repotted'],
    ] as const) {
      expect(within(row).getByTestId(id).textContent).toBe(label);
    }
    // Text buttons only: no icon, so nothing can sit behind one.
    expect(row.querySelector('svg, img')).toBeNull();
  });

  it('shows none on a planned plant, and keeps the note form', async () => {
    const core = await setup(fixtureEntry({ id: 'p1', status: 'planned' }));
    renderLog(core);
    expect(await screen.findByText(/Nothing logged yet/)).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('log-care')).toBeNull();
    expect(screen.queryByTestId('act-log-water')).toBeNull();
    expect(screen.getByTestId('act-add-note')).toBeTruthy();
  });

  it('opens a sheet titled after the action, with Today chosen first', async () => {
    const core = await setup(fixtureEntry({ id: 'p1' }));
    renderLog(core);
    for (const [kind, title] of [
      ['fertilise', 'Log feeding'],
      ['prune', 'Log pruning'],
      ['repot', 'Log repotting'],
      ['water', 'Log watering'],
    ] as const) {
      fireEvent.click(await screen.findByTestId(`act-log-${kind}`));
      const sheet = await screen.findByTestId('sheet-log-care');
      expect(within(sheet).getByRole('heading').textContent).toBe(title);
      expect(within(sheet).getByTestId('log-when-today').getAttribute('aria-checked')).toBe('true');
      expect(within(sheet).getByTestId('log-when-yesterday').getAttribute('aria-checked')).toBe('false');
      expect(within(sheet).queryByTestId('input-log-date')).toBeNull();
      expect((within(sheet).getByTestId('input-log-note') as HTMLInputElement).maxLength).toBe(500);
      fireEvent.click(within(sheet).getByRole('button', { name: 'Close' }));
      await waitFor(() => expect(screen.queryByTestId('sheet-log-care')).toBeNull());
    }
  });
});

describe('Watered, Today and Yesterday', () => {
  it('Today writes one water event now, the toast says what is next, and the next watering moves', async () => {
    const entry = fixtureEntry({ id: 'p1' });
    const last = ev('p1', 'water', NOW - DAY);
    const core = await setup(entry, [last]);
    const before = waterAt(entry, [last], NOW);
    expect(before).toBe(NOW + 2 * DAY);
    renderLog(core);
    fireEvent.click(await screen.findByTestId('act-log-water'));
    fireEvent.change(screen.getByTestId('input-log-note'), { target: { value: 'Gave it a good soak' } });
    fireEvent.click(screen.getByTestId('act-save-log'));
    const toast = await screen.findByTestId('toast');
    expect(toast.textContent).toBe('Logged: watered today. Next watering in 3 days.');
    await waitFor(() => expect(screen.queryByTestId('sheet-log-care')).toBeNull());

    const rows = await eventsOf(core, 'p1');
    expect(rows).toHaveLength(2);
    const made = rows[1]!;
    expect(made).toMatchObject({ kind: 'water', at: NOW, note: 'Gave it a good soak' });
    // Early: a plain event with no adj, and the plant's gap untouched.
    expect(made.adj).toBeUndefined();
    expect((await core.store.get<PlantEntry>(entryPath('p1')))!.waterAdjDays).toBe(0);
    expect(waterAt(entry, rows, NOW)).toBe(NOW + 3 * DAY);
    expect(sent.filter((s) => s.name === 'task_done').map((s) => s.params)).toEqual([expect.objectContaining({ kind: 'water', result: 'logged' })]);
    // The new row is at the top of the log.
    await waitFor(() => expect(screen.getAllByTestId('log-item')).toHaveLength(2));
    expect(screen.getAllByTestId('log-item')[0]!.textContent).toMatch(/^Watered: Gave it a good soak14 Dec/);
  });

  it('Yesterday writes 09:00 India time of the day before, and the row lands in date order', async () => {
    const entry = fixtureEntry({ id: 'p1' });
    const old = ev('p1', 'water', at(2026, 12, 10));
    const note: CareEvent = { id: 'n1', plantId: 'p1', kind: 'note', at: new Date(2026, 11, 13, 18).getTime(), note: 'New leaf' };
    const core = await setup(entry, [old, note]);
    renderLog(core);
    await waitFor(() => expect(screen.getAllByTestId('log-item')).toHaveLength(2));
    fireEvent.click(await screen.findByTestId('act-log-water'));
    fireEvent.click(screen.getByTestId('log-when-yesterday'));
    expect(screen.getByTestId('log-when-yesterday').getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('log-when-today').getAttribute('aria-checked')).toBe('false');
    fireEvent.click(screen.getByTestId('act-save-log'));
    expect((await screen.findByTestId('toast')).textContent).toBe('Logged: watered on 13 Dec. Next watering in 2 days.');

    const made = (await eventsOf(core, 'p1')).find((e) => e.kind === 'water' && e.id !== old.id)!;
    expect(made.at).toBe(nineIst(13));
    expect(made.adj).toBeUndefined();
    await waitFor(() => expect(screen.getAllByTestId('log-item')).toHaveLength(3));
    const texts = screen.getAllByTestId('log-item').map((li) => li.textContent);
    // Newest first: the note at 18:00 yesterday, the watering at 09:00 yesterday, then 10 Dec.
    expect(texts[0]).toMatch(/^Note: New leaf13 Dec/);
    expect(texts[1]).toMatch(/^Watered13 Dec/);
    expect(texts[2]).toMatch(/^Watered10 Dec/);
  });

  it('Fed for today writes a fertilise event and names the next feeding', async () => {
    const core = await setup(fixtureEntry({ id: 'p1' }), [ev('p1', 'water', NOW - DAY)]);
    renderLog(core);
    fireEvent.click(await screen.findByTestId('act-log-fertilise'));
    fireEvent.click(screen.getByTestId('act-save-log'));
    // Feeding runs Mar to Sep: four weeks on is mid January, so the next feeding waits for 1 Mar.
    expect((await screen.findByTestId('toast')).textContent).toBe('Logged: fed today. Next feeding around 1 Mar.');
    await waitFor(() => expect(screen.getAllByTestId('log-item')[0]!.textContent).toMatch(/^Fed/));
    expect((await eventsOf(core, 'p1')).filter((e) => e.kind === 'fertilise').map((e) => e.at)).toEqual([NOW]);
  });
});

describe('Another day', () => {
  async function openOther() {
    const core = await setup(fixtureEntry({ id: 'p1' }), [ev('p1', 'water', NOW - DAY)]);
    renderLog(core);
    fireEvent.click(await screen.findByTestId('act-log-water'));
    fireEvent.click(screen.getByTestId('log-when-other'));
    const input = screen.getByTestId('input-log-date') as HTMLInputElement;
    return { core, input };
  }

  it('limits the date field to the last 30 days and today', async () => {
    const { input } = await openOther();
    expect(input.type).toBe('date');
    expect(input.max).toBe('2026-12-14');
    expect(input.min).toBe('2026-11-14');
  });

  it('refuses a day ahead and writes nothing', async () => {
    const { core, input } = await openOther();
    fireEvent.change(input, { target: { value: '2026-12-15' } });
    fireEvent.click(screen.getByTestId('act-save-log'));
    expect((await screen.findByRole('alert')).textContent).toBe('That day has not come yet.');
    expect(screen.getByTestId('sheet-log-care')).toBeTruthy();
    expect(await eventsOf(core, 'p1')).toHaveLength(1);
  });

  it('refuses a day more than 30 days back and writes nothing', async () => {
    const { core, input } = await openOther();
    fireEvent.change(input, { target: { value: '2026-11-13' } });
    fireEvent.click(screen.getByTestId('act-save-log'));
    expect((await screen.findByRole('alert')).textContent).toBe('Pick a day in the last 30 days.');
    expect(await eventsOf(core, 'p1')).toHaveLength(1);
  });

  it('takes a day exactly 30 days back, at 09:00 India time', async () => {
    const { core, input } = await openOther();
    fireEvent.change(input, { target: { value: '2026-11-14' } });
    fireEvent.click(screen.getByTestId('act-save-log'));
    expect((await screen.findByTestId('toast')).textContent).toMatch(/^Logged: watered on 14 Nov\./);
    expect((await eventsOf(core, 'p1')).map((e) => e.at)).toEqual([nineIst(14, 11), NOW - DAY]);
  });
});

describe('a log for today while the task is due goes the way of Today\'s Done', () => {
  it('an overdue watering records the same adj and lesson as Done', async () => {
    // Winter gap 3 + 2 = 5 days; last watered 6 days ago: one day overdue.
    const entry = fixtureEntry({ id: 'p1', waterAdjDays: WINTER_PLUS_2 });
    const twin = fixtureEntry({ id: 'p2', waterAdjDays: WINTER_PLUS_2 });
    const core = await setup(entry, [ev('p1', 'water', NOW - 6 * DAY)]);
    await core.store.put(paths.plants(UID), twin);
    await core.store.put(paths.events(UID), ev('p2', 'water', NOW - 6 * DAY, 'p2-water'));
    const tasks = dueTasks([entry, twin], await core.store.list<CareEvent>(paths.events(UID)), NOW, ZONE);
    const t2 = tasks.find((t) => t.entryId === 'p2' && t.kind === 'water')!;
    expect(t2.overdueDays).toBe(1);

    // Today's Done on the twin.
    const done = (await logTask({ ...core, uid: UID }, 'p2', 'water', { entry: twin, overdueDays: t2.overdueDays, zone: ZONE })) as CareEventAdj;

    // Watered, Today, from the plant page.
    renderLog(core);
    fireEvent.click(await screen.findByTestId('act-log-water'));
    fireEvent.click(screen.getByTestId('act-save-log'));
    // The lesson took a day off winter's gap (3 + 1 now): the next line counts with it.
    expect((await screen.findByTestId('toast')).textContent).toBe('Logged: watered today. Next watering in 4 days.');
    const logged = (await eventsOf(core, 'p1')).find((e) => e.at === NOW)!;
    expect(done.adj).toBe(-1);
    expect(logged.adj).toBe(done.adj);
    const p1 = (await core.store.get<PlantEntry>(entryPath('p1')))!;
    const p2 = (await core.store.get<PlantEntry>(entryPath('p2')))!;
    expect(seasonAdj(p1.waterAdjDays, 'winter')).toBe(1);
    expect(p1.waterAdjDays).toBe(p2.waterAdjDays);
    expect(sent.filter((s) => s.name === 'task_done').map((s) => s.params.result)).toEqual(['done', 'logged']);
  });

  it('an early watering records no adj and leaves the gap alone', async () => {
    const entry = fixtureEntry({ id: 'p1', waterAdjDays: WINTER_PLUS_2 });
    const core = await setup(entry, [ev('p1', 'water', NOW - DAY)]);
    const e = (await logCare({ ...core, uid: UID }, entry, 'water', NOW, { zone: ZONE })) as CareEventAdj;
    expect(e.adj).toBeUndefined();
    expect('adj' in e).toBe(false);
    expect((await core.store.get<PlantEntry>(entryPath('p1')))!.waterAdjDays).toBe(WINTER_PLUS_2);
  });

  it('a back-dated watering while overdue is a plain event too: no adj', async () => {
    const entry = fixtureEntry({ id: 'p1', waterAdjDays: WINTER_PLUS_2 });
    const core = await setup(entry, [ev('p1', 'water', NOW - 8 * DAY)]);
    const e = (await logCare({ ...core, uid: UID }, entry, 'water', logTimeFor('2026-12-13', NOW), { zone: ZONE })) as CareEventAdj;
    expect(e.at).toBe(nineIst(13));
    expect(e.adj).toBeUndefined();
    expect((await core.store.get<PlantEntry>(entryPath('p1')))!.waterAdjDays).toBe(WINTER_PLUS_2);
  });
});

describe('logCare (unit)', () => {
  const kinds: TaskKind[] = ['water', 'fertilise', 'prune', 'repot'];

  it.each(kinds)('writes a %s event at the given time, with its note, and reports it as logged', async (kind) => {
    const entry = fixtureEntry({ id: 'p1' });
    const core = await setup(entry);
    const when = logTimeFor('2026-12-10', NOW);
    const e = await logCare({ ...core, uid: UID }, entry, kind, when, { note: `  ${'x'.repeat(600)}  ` });
    expect(e).toMatchObject({ plantId: 'p1', kind, at: nineIst(10) });
    expect(e.note).toHaveLength(500);
    expect(await eventsOf(core, 'p1')).toEqual([e]);
    expect(sent.filter((s) => s.name === 'task_done').map((s) => s.params)).toEqual([expect.objectContaining({ kind, result: 'logged' })]);
    // The day is marked active.
    expect((await core.store.get<{ lastActiveDay: string }>(paths.stat(UID)))?.lastActiveDay).toBe('2026-12-14');
  });

  it('the date bounds: never ahead of now, never more than 30 days back', async () => {
    expect(LOG_BACK_DAYS).toBe(30);
    expect(logWhenFault(NOW, NOW)).toBeNull();
    expect(logWhenFault(NOW + 1, NOW)).toBe('ahead');
    expect(logWhenFault(logTimeFor('2026-11-14', NOW), NOW)).toBeNull();
    expect(logWhenFault(logTimeFor('2026-11-13', NOW), NOW)).toBe('too-old');
    expect(logWhenFault(logTimeFor('2026-12-15', NOW), NOW)).toBe('ahead');
    expect(logWhenFault(NaN, NOW)).toBe('ahead');
    // Today is now; an earlier day is 09:00 India time, never later than now.
    expect(logTimeFor('2026-12-14', NOW)).toBe(NOW);
    expect(logTimeFor('2026-12-13', NOW)).toBe(nineIst(13));
    const justAfterMidnight = new Date(2026, 11, 14, 0, 5).getTime();
    expect(logTimeFor('2026-12-13', justAfterMidnight)).toBeLessThanOrEqual(justAfterMidnight);

    const entry = fixtureEntry({ id: 'p1' });
    const core = await setup(entry);
    const s = { ...core, uid: UID };
    await expect(logCare(s, entry, 'water', NOW + DAY, {})).rejects.toBeInstanceOf(LogWhenRefused);
    await expect(logCare(s, entry, 'water', NOW - 31 * DAY, {})).rejects.toMatchObject({ fault: 'too-old' });
    expect(await eventsOf(core, 'p1')).toHaveLength(0);
    expect(sent.filter((x) => x.name === 'task_done')).toHaveLength(0);
  });
});

describe('Today after a watering logged from the plant page', () => {
  it('holds no watering for that plant, and the next watering moves', async () => {
    const entry = fixtureEntry({ id: 'p1' });
    const last = ev('p1', 'water', NOW - 4 * DAY); // due 2 days ago
    const core = await setup(entry, [last]);
    const before = dueTasks([entry], [last], NOW, ZONE);
    expect(before.filter((t) => t.entryId === 'p1' && t.kind === 'water')).toHaveLength(1);

    renderLog(core);
    fireEvent.click(await screen.findByTestId('act-log-water'));
    fireEvent.click(screen.getByTestId('act-save-log'));
    expect((await screen.findByTestId('toast')).textContent).toBe('Logged: watered today. Next watering in 3 days.');
    cleanup();

    const events = await core.store.list<CareEvent>(paths.events(UID));
    expect(dueTasks([entry], events, NOW, ZONE).filter((t) => t.entryId === 'p1' && t.kind === 'water')).toHaveLength(0);
    expect(waterAt(entry, events, NOW)).toBe(NOW + 3 * DAY);

    render(
      <Wrap core={core}>
        <TodayScreen />
      </Wrap>,
    );
    expect(await screen.findByTestId('today-empty')).toBeTruthy();
    expect(screen.queryByTestId('task-water')).toBeNull();
  });
});

describe('the journey e2e/fixes/log-at-will.json', () => {
  const j = JSON.parse(readFileSync(resolve(process.cwd(), 'e2e/fixes/log-at-will.json'), 'utf8')) as { clock: string; steps: Record<string, unknown>[] };

  it('picks a demo plant whose watering is not due at its clock', () => {
    const now = Date.parse(j.clock);
    const plants = demoPlants(now);
    const snake = plants.find((p) => p.id === 'demo-snake-plant')!;
    expect(snake.status).toBe('have');
    expect(snake.nickname).toBe('Sentry');
    const tasks = dueTasks(plants, demoEvents(now, plants), now, 'north-plains');
    expect(tasks.filter((t) => t.entryId === snake.id && t.kind === 'water')).toEqual([]);
    expect(String(j.steps[0]!.goto)).toBe(`/garden/plant/${snake.id}?demo=1`);
  });

  it('names only test ids this slot, the shell and Today render', () => {
    const own = readFileSync(resolve(process.cwd(), 'src/care/PlantSlots.tsx'), 'utf8');
    const ids = [...JSON.stringify(j.steps).matchAll(/data-testid(?:\\^)?=\\"([^\\"]+)\\"/g)].map((m) => m[1]!);
    expect(ids.length).toBeGreaterThan(8);
    const elsewhere = new Set(['screen-garden-plant', 'screen-today', 'nav-today', 'toast', 'task-', 'task-water']);
    for (const id of new Set(ids)) {
      if (elsewhere.has(id)) continue;
      const literal = own.includes(`"${id}"`) || own.includes(`'${id}'`);
      const built = id.startsWith('act-log-') && own.includes('data-testid={`act-log-${k}`}');
      expect(literal || built, id).toBe(true);
    }
    expect(j.steps.at(-1)).toEqual({ noConsoleErrors: true });
  });
});
