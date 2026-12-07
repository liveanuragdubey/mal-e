import { describe, expect, it } from 'vitest';
import { getPlant, isStub, type CatalogPlant } from '../catalog/core';
import { dueTasksWith, expectation, generalProfile, isTopUp, nextDue, repots, waterGapDays, type CarePlant } from './engine';
import { DAY, at, ev, fixtureEntry, fixturePlant } from './fixtures';

const realPlant = (id: string): CatalogPlant => {
  const p = getPlant(id);
  if (!p || isStub(p)) throw new Error(`no data for ${id}`);
  return p;
};
const waterAt = (dues: { kind: string; at: number }[]) => dues.find((d) => d.kind === 'water')!.at;

describe('watering gap (R-13)', () => {
  const plant = fixturePlant({ water: { ...fixturePlant().water, everyDays: { summer: 3, monsoon: 6, autumn: 5, winter: 9 } } });
  const entry = fixtureEntry();

  it('is shorter in May than in January for a north-plains user', () => {
    const may = waterGapDays(entry, plant, 'north-plains', at(2026, 5, 15));
    const jan = waterGapDays(entry, plant, 'north-plains', at(2026, 1, 15));
    expect(may).toBeLessThan(jan);
    // nextDue carries the same gap.
    const last = at(2026, 5, 1);
    const dMay = waterAt(nextDue(entry, plant, [ev(entry.id, 'water', last)], at(2026, 5, 2), 'north-plains')) - last;
    const lastJ = at(2026, 1, 1);
    const dJan = waterAt(nextDue(entry, plant, [ev(entry.id, 'water', lastJ)], at(2026, 1, 2), 'north-plains')) - lastJ;
    expect(dMay).toBeLessThan(dJan);
  });

  it('is shorter for west-arid than for hills in the same month', () => {
    for (const month of [1, 5, 8, 10]) {
      const now = at(2026, month, 10);
      expect(waterGapDays(entry, plant, 'west-arid', now)).toBeLessThan(waterGapDays(entry, plant, 'hills', now));
    }
  });

  it('is never less than 1 day', () => {
    const thirsty = fixturePlant({ water: { ...fixturePlant().water, everyDays: { summer: 1, monsoon: 1, autumn: 1, winter: 1 } } });
    const small = fixtureEntry({ potCm: 10, waterAdjDays: -5 });
    expect(waterGapDays(small, thirsty, 'west-arid', at(2026, 5, 15))).toBe(1);
    const last = at(2026, 5, 1);
    expect(waterAt(nextDue(small, thirsty, [ev(small.id, 'water', last)], last, 'west-arid')) - last).toBeGreaterThanOrEqual(DAY);
  });

  it('adds the plant adjustment and the pot size', () => {
    const now = at(2026, 1, 15); // winter 9 days
    expect(waterGapDays(fixtureEntry({ waterAdjDays: 2 }), plant, 'north-plains', now)).toBe(11);
    expect(waterGapDays(fixtureEntry({ potCm: 12 }), plant, 'north-plains', now)).toBe(7);
    expect(waterGapDays(fixtureEntry({ potCm: 35 }), plant, 'north-plains', now)).toBe(11);
  });
});

describe('dueTasks (R-14)', () => {
  const plant = fixturePlant(); // every 3 days in every season
  const lookup = (): CarePlant => plant;

  it('lists a 3-day plant 4 days after it was watered, and not 2 days after', () => {
    const entry = fixtureEntry();
    const watered = at(2026, 1, 10);
    const four = dueTasksWith([entry], [ev(entry.id, 'water', watered)], watered + 4 * DAY, 'north-plains', lookup);
    expect(four.find((t) => t.kind === 'water')).toMatchObject({ entryId: entry.id, overdueDays: 1 });
    const two = dueTasksWith([entry], [ev(entry.id, 'water', watered)], watered + 2 * DAY, 'north-plains', lookup);
    expect(two.find((t) => t.kind === 'water')).toBeUndefined();
  });

  it('after "still wet" the water task is 2 days on', () => {
    const entry = fixtureEntry();
    const watered = at(2026, 1, 10);
    const skipped = watered + 4 * DAY;
    const events = [ev(entry.id, 'water', watered), ev(entry.id, 'skip-wet', skipped)];
    expect(waterAt(nextDue(entry, plant, events, skipped, 'north-plains'))).toBe(skipped + 2 * DAY);
    expect(dueTasksWith([entry], events, skipped + DAY, 'north-plains', lookup).find((t) => t.kind === 'water')).toBeUndefined();
    expect(dueTasksWith([entry], events, skipped + 2 * DAY, 'north-plains', lookup).find((t) => t.kind === 'water')).toBeDefined();
  });

  it('a new plant wants a water check now; planned and gone plants get no tasks', () => {
    const now = at(2026, 1, 10);
    expect(dueTasksWith([fixtureEntry()], [], now, 'north-plains', lookup).find((t) => t.kind === 'water')).toMatchObject({ overdueDays: 0 });
    expect(dueTasksWith([fixtureEntry({ status: 'planned' }), fixtureEntry({ id: 'e2', status: 'gone' })], [], now, 'north-plains', lookup)).toEqual([]);
  });

  it('sorts the most overdue first', () => {
    const a = fixtureEntry({ id: 'a' });
    const b = fixtureEntry({ id: 'b' });
    const now = at(2026, 1, 20);
    const tasks = dueTasksWith([a, b], [ev('a', 'water', now - 4 * DAY), ev('b', 'water', now - 8 * DAY)], now, 'north-plains', lookup).filter((t) => t.kind === 'water');
    expect(tasks.map((t) => t.entryId)).toEqual(['b', 'a']);
  });

  it('fertilise appears only in the plant\'s months', () => {
    const entry = fixtureEntry({ createdAt: at(2025, 6, 1) });
    const kinds = (now: number) => dueTasksWith([entry], [ev(entry.id, 'fertilise', at(2025, 9, 1))], now, 'north-plains', lookup).map((t) => t.kind);
    expect(kinds(at(2026, 1, 15))).not.toContain('fertilise');
    expect(kinds(at(2026, 11, 15))).not.toContain('fertilise');
    expect(kinds(at(2026, 3, 15))).toContain('fertilise');
    // A feed in May is due again 4 weeks on, still in season.
    const may = dueTasksWith([entry], [ev(entry.id, 'fertilise', at(2026, 5, 1))], at(2026, 5, 30), 'north-plains', lookup).map((t) => t.kind);
    expect(may).toContain('fertilise');
    const soon = dueTasksWith([entry], [ev(entry.id, 'fertilise', at(2026, 5, 1))], at(2026, 5, 20), 'north-plains', lookup).map((t) => t.kind);
    expect(soon).not.toContain('fertilise');
  });

  it('prune falls on the first day of the next pruning month, once a year', () => {
    const entry = fixtureEntry({ createdAt: at(2025, 6, 1) }); // pruning month 3
    const due = nextDue(entry, plant, [], at(2025, 7, 1), 'north-plains').find((d) => d.kind === 'prune')!;
    expect(new Date(due.at).getMonth()).toBe(2);
    expect(new Date(due.at).getDate()).toBe(1);
    const after = nextDue(entry, plant, [ev(entry.id, 'prune', at(2026, 3, 5))], at(2026, 3, 6), 'north-plains').find((d) => d.kind === 'prune')!;
    expect(new Date(after.at).getFullYear()).toBe(2027);
  });

  it('repot comes everyMonths after the plant came home', () => {
    const entry = fixtureEntry({ acquiredOn: '2025-01-10' });
    const due = nextDue(entry, plant, [], at(2025, 2, 1), 'north-plains').find((d) => d.kind === 'repot')!;
    expect(new Date(due.at).getFullYear()).toBe(2027);
    expect(new Date(due.at).getMonth()).toBe(0);
  });

  it('returns dues soonest first', () => {
    const dues = nextDue(fixtureEntry(), plant, [], at(2026, 4, 1), 'north-plains');
    expect(dues.map((d) => d.at)).toEqual([...dues.map((d) => d.at)].sort((x, y) => x - y));
  });
});

describe('repot tasks for annuals (after wave 3)', () => {
  it('marigold, okra and coriander get none; tulsi and chrysanthemum do', () => {
    const entry = fixtureEntry({ createdAt: at(2023, 1, 1) });
    const now = at(2026, 6, 1);
    for (const id of ['marigold', 'okra', 'coriander']) {
      const p = realPlant(id);
      expect(repots(p), id).toBe(false);
      expect(nextDue(entry, p, [], now, 'north-plains').map((d) => d.kind), id).not.toContain('repot');
    }
    for (const id of ['tulsi', 'chrysanthemum']) {
      const p = realPlant(id);
      expect(repots(p), id).toBe(true);
      expect(nextDue(entry, p, [], now, 'north-plains').map((d) => d.kind), id).toContain('repot');
    }
  });
});

describe('tub plants (integrator, wave 5)', () => {
  it('water-lily and lotus are topped up; soil plants get the soil check', () => {
    for (const id of ['water-lily', 'lotus']) expect(isTopUp(realPlant(id)), id).toBe(true);
    for (const id of ['tulsi', 'money-plant', 'canna']) expect(isTopUp(realPlant(id)), id).toBe(false);
  });
});

describe('custom plants', () => {
  it('use a general profile by customGroup', () => {
    expect(generalProfile('succulent').water.everyDays.summer).toBeGreaterThan(generalProfile('edible').water.everyDays.summer);
    expect(generalProfile('something odd').id).toBe('general-foliage');
    const entry = fixtureEntry({ catalogId: null, customName: 'Mystery cactus', customGroup: 'succulent' });
    expect(nextDue(entry, generalProfile(entry.customGroup), [], at(2026, 5, 1), 'deccan').map((d) => d.kind)).toContain('water');
  });
});

describe('expectation (R-5)', () => {
  const lemon = fixturePlant({
    id: 'fixture-lemon',
    english: 'Lemon',
    kind: 'fruit',
    maturity: { flowers: true, fruits: true, firstFlowerMonths: 24, firstFruitMonths: 30, bloomMonths: [2, 3, 4], note: 'Grafted lemons fruit sooner than seedlings.' },
  });

  it('a 14-month-old plant with firstFruitMonths 30: fruit not expected yet, names the bloom months', () => {
    const now = at(2026, 12, 7);
    const entry = fixtureEntry({ ageMonthsAtAdd: 14, acquiredOn: '2026-12-07', heightCm: 40 });
    const x = expectation(entry, lemon, now, 'north-plains')!;
    expect(x.headline).toMatch(/not expected yet/i);
    expect(x.detail).toMatch(/Feb, Mar and Apr/);
    expect(x.detail).toMatch(/2\.5 years/);
    expect(x.detail).toMatch(/40 cm/);
  });

  it('counts months since it came home', () => {
    const entry = fixtureEntry({ ageMonthsAtAdd: 26, acquiredOn: '2026-01-01' });
    expect(expectation(entry, lemon, at(2026, 12, 7), 'north-plains')!.headline).toBe('Old enough to fruit');
  });

  it('is null for a plant grown for its leaves', () => {
    expect(expectation(fixtureEntry(), fixturePlant(), at(2026, 12, 7), 'north-plains')).toBeNull();
  });
});
