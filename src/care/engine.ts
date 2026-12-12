// The care engine: pure functions with `now` and `zone` passed in. Signatures frozen in CLAUDE.md.
// Watering gap = everyDays[season] x zone factor x pot factor + the plant's adjustment for that season, rounded, at least 1.
import { dayStart, dayString, daysBetween } from '../domain/dates';
import type { CareEvent, Ms, PlantEntry, Season, Task, TaskKind, Zone } from '../domain/types';
import { getPlant, guidePlant, isStub, seasonFor, type CatalogPlant, type PlantKind } from '../catalog/core';

export type { Task, TaskKind };

const DAY: Ms = 86_400_000;

/** A plant with no catalogue data (a custom entry, or a listed plant whose data is not in yet). */
export type GeneralProfile = {
  id: string;
  general: true;
  english: string;
  kind: PlantKind;
  water: { everyDays: CatalogPlant['water']['everyDays'] };
  fertiliser: { everyWeeks: number | null; months: number[] };
  pruning: { months: number[] };
  repotting: { everyMonths: number; text: string };
  maturity: CatalogPlant['maturity'];
};

export type CarePlant = CatalogPlant | GeneralProfile;
export type Due = { kind: TaskKind; at: Ms };

export const ZONE_FACTOR: Record<Zone, number> = {
  'north-plains': 1.0,
  'west-arid': 0.8,
  'coastal-humid': 1.1,
  deccan: 1.0,
  'east-humid': 1.1,
  hills: 1.3,
};

/** The most "Still wet, skip" can add to one season's gap. */
export const MAX_WATER_ADJ = 2;
const MIN_WATER_ADJ = -2;
/** "Still wet, skip" moves the water task this many days on. */
export const SKIP_DAYS = 2;
/** "Later" moves any other task this many days on. */
export const LATER_DAYS = 3;

const ALL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const WARM = [3, 4, 5, 6, 7, 8, 9];

function general(id: string, english: string, kind: PlantKind, days: [number, number, number, number], feed: number | null, months: number[], prune: number[], repot: number, flowers = false): GeneralProfile {
  const [summer, monsoon, autumn, winter] = days;
  return {
    id,
    general: true,
    english,
    kind,
    water: { everyDays: { summer, monsoon, autumn, winter } },
    fertiliser: { everyWeeks: feed, months },
    pruning: { months: prune },
    repotting: { everyMonths: repot, text: 'Move it to a pot 5 cm wider when roots come out of the hole.' },
    maturity: { flowers, fruits: false, note: '' },
  };
}

/** General profiles for custom plants, by customGroup. */
export const GENERAL_PROFILES: Record<string, GeneralProfile> = {
  foliage: general('general-foliage', 'Leafy plant', 'foliage', [3, 6, 5, 8], 4, WARM, [3, 7], 18),
  flowering: general('general-flowering', 'Flowering plant', 'flowering-shrub', [2, 4, 3, 5], 3, [2, 3, 4, 5, 6, 7, 8, 9, 10], [3, 10], 12, true),
  edible: general('general-edible', 'Kitchen plant', 'herb', [1, 3, 2, 4], 3, ALL_MONTHS, [], 12),
  balcony: general('general-balcony', 'Balcony plant', 'flowering-shrub', [2, 4, 3, 5], 4, WARM, [3], 12),
  indoor: general('general-indoor', 'Indoor plant', 'foliage', [5, 8, 7, 10], 6, WARM, [], 24),
  succulent: general('general-succulent', 'Succulent', 'succulent', [7, 14, 12, 20], 8, [4, 5, 6, 7, 8], [], 24),
};

export function generalProfile(customGroup: string | undefined | null): GeneralProfile {
  const g = (customGroup ?? '').toLowerCase();
  if (GENERAL_PROFILES[g]) return GENERAL_PROFILES[g]!;
  if (/succul|cact/.test(g)) return GENERAL_PROFILES.succulent!;
  if (/flower/.test(g)) return GENERAL_PROFILES.flowering!;
  if (/herb|veg|fruit|edible|kitchen/.test(g)) return GENERAL_PROFILES.edible!;
  if (/indoor/.test(g)) return GENERAL_PROFILES.indoor!;
  return GENERAL_PROFILES.foliage!;
}

export const isGeneral = (p: CarePlant): p is GeneralProfile => (p as GeneralProfile).general === true;

/** The plant an entry is cared for by: its catalogue data, its own AI-written guide, or a general profile. */
export function carePlantFor(entry: PlantEntry): CarePlant {
  if (entry.catalogId) {
    const p = getPlant(entry.catalogId);
    if (p && !isStub(p)) return p;
    if (p && isStub(p) && !entry.customGroup) return generalProfile(p.group);
  }
  // A plant outside the catalogue that Photo help named carries its own AI-written guide (12 Dec 2026).
  const own = entry.guide ? guidePlant(entry) : null;
  if (own) return own;
  return generalProfile(entry.customGroup);
}

/** water-lily's and lotus's water task means topping up the tub (both live in standing water). */
export const isTopUp = (plant: CarePlant): boolean => plant.id === 'water-lily' || plant.id === 'lotus';

/** True when the plant gets a repot task: never for vegetables or for a text that starts "No repot". */
export function repots(plant: CarePlant): boolean {
  if (plant.kind === 'vegetable') return false;
  if (/^\s*no repot/i.test(plant.repotting.text)) return false;
  return plant.repotting.everyMonths > 0;
}

/* ---------- the watering adjustment, kept per season ----------
 * PlantEntry.waterAdjDays is one number (the spine is frozen), so the four seasons are packed into it:
 * 10000 + 1000 x summer + 100 x monsoon + 10 x autumn + winter, each digit the season's days + 2 (0 to 4).
 * Any other number is an older flat adjustment: it counts for every season, held to -2 to +2.
 */
export type SeasonAdj = Record<Season, number>;
const SEASON_ORDER: Season[] = ['summer', 'monsoon', 'autumn', 'winter'];
const PACKED = 10000;
const clampAdj = (n: number) => Math.max(MIN_WATER_ADJ, Math.min(MAX_WATER_ADJ, Math.round(n)));

export function isPackedAdj(v: number | null | undefined): boolean {
  return typeof v === 'number' && Number.isInteger(v) && v >= PACKED && v < 2 * PACKED;
}

/** The adjustment for each season, from the stored number. */
export function readAdj(v: number | null | undefined): SeasonAdj {
  if (typeof v !== 'number' || !Number.isFinite(v)) return { summer: 0, monsoon: 0, autumn: 0, winter: 0 };
  if (!isPackedAdj(v)) {
    const flat = clampAdj(v);
    return { summer: flat, monsoon: flat, autumn: flat, winter: flat };
  }
  const digits = String(v - PACKED).padStart(4, '0');
  const out = {} as SeasonAdj;
  SEASON_ORDER.forEach((season, i) => {
    out[season] = clampAdj(Number(digits[i]) - 2);
  });
  return out;
}

/** The stored number for a set of season adjustments. */
export function writeAdj(a: SeasonAdj): number {
  return SEASON_ORDER.reduce((sum, season, i) => sum + (clampAdj(a[season]) + 2) * 10 ** (3 - i), PACKED);
}

/** The days "Still wet, skip" has added to this season's gap. */
export function seasonAdj(v: number | null | undefined, season: Season): number {
  return readAdj(v)[season];
}

/** The stored value after a "Still wet, skip" in this season: one day more, at most MAX_WATER_ADJ. */
export function adjAfterSkip(v: number | null | undefined, season: Season): number {
  const a = readAdj(v);
  a[season] = Math.min(MAX_WATER_ADJ, a[season] + 1);
  return writeAdj(a);
}

/** The stored value after "Dry, watered" on a task a day or more overdue: one day less, never below 0. */
export function adjAfterDryLate(v: number | null | undefined, season: Season): number {
  const a = readAdj(v);
  if (a[season] > 0) a[season] -= 1;
  return writeAdj(a);
}

/** True when two stored values mean the same adjustment. */
export const sameAdj = (a: number | null | undefined, b: number | null | undefined): boolean => {
  const x = readAdj(a);
  const y = readAdj(b);
  return SEASON_ORDER.every((s) => x[s] === y[s]);
};

/** Days between waterings for this plant, here, in this season. Only this season's adjustment counts. */
export function waterGapDays(entry: Pick<PlantEntry, 'potCm' | 'waterAdjDays'> | null, plant: CarePlant, zone: Zone, now: Ms): number {
  const season: Season = seasonFor(zone, now);
  let base = plant.water.everyDays[season] * ZONE_FACTOR[zone];
  const pot = entry?.potCm;
  if (typeof pot === 'number' && pot > 0) {
    if (pot < 15) base *= 0.8;
    else if (pot > 30) base *= 1.2;
  }
  const gap = Math.round(base + seasonAdj(entry?.waterAdjDays, season));
  return Math.max(1, gap);
}

/* ---------- the water check, worded for the plant ---------- */

export type WaterCheck = {
  /** The line above the step: "Soil check first", or null for a tub. */
  label: string | null;
  step: string;
  done: string;
  /** The skip button, or null when the plant has none (tubs get Later). */
  skip: string | null;
  doneToast: string;
};

const SOIL_CHECK: WaterCheck = {
  label: 'Soil check first',
  step: 'Push a finger 2 cm into the soil. Water only if it feels dry.',
  done: 'Dry, watered',
  skip: 'Still wet, skip',
  doneToast: 'Watered. Nice.',
};

/** Plants that live without soil get their own check. */
const OWN_CHECK: Record<string, WaterCheck> = {
  'air-plant': {
    label: 'Leaf check first',
    step: 'Leaves curl or feel stiff: soak it for 20 minutes, then let it dry upside down. Leaves soft and open: leave it.',
    done: 'Curled, soaked',
    skip: 'Leaves soft, skip',
    doneToast: 'Soaked. Let it dry upside down.',
  },
  'moth-orchid': {
    label: 'Root check first',
    step: 'Look through the clear pot. Roots grey and bark light: water through the bark. Roots green: wait.',
    done: 'Roots grey, watered',
    skip: 'Roots green, skip',
    doneToast: 'Watered. Empty the saucer.',
  },
};

/** How the water task reads for this plant. */
export function waterCheck(plant: CarePlant): WaterCheck {
  if (isTopUp(plant)) {
    return { label: null, step: 'Top up the tub to its usual level, with water that has stood for a day.', done: 'Topped up', skip: null, doneToast: 'Topped up.' };
  }
  return OWN_CHECK[plant.id] ?? SOIL_CHECK;
}

const monthOf = (ms: Ms) => new Date(ms).getMonth() + 1;
const monthStart = (y: number, m0: number): Ms => new Date(y, m0, 1).getTime();

/** The instant itself when its month is allowed, else the first day of the next allowed month. */
function intoMonths(t: Ms, months: number[]): Ms | null {
  if (!months.length) return null;
  if (months.includes(monthOf(t))) return t;
  const d = new Date(t);
  for (let i = 1; i <= 12; i++) {
    const s = monthStart(d.getFullYear(), d.getMonth() + i);
    if (months.includes(monthOf(s))) return s;
  }
  return null;
}

/** The first day of the first allowed month that starts after `t` (or on it, at midnight). */
function nextMonthStart(t: Ms, months: number[]): Ms | null {
  if (!months.length) return null;
  const d = new Date(t);
  const own = monthStart(d.getFullYear(), d.getMonth());
  if (own === t && months.includes(monthOf(t))) return t;
  for (let i = 1; i <= 12; i++) {
    const s = monthStart(d.getFullYear(), d.getMonth() + i);
    if (months.includes(monthOf(s))) return s;
  }
  return null;
}

/** A seasonal task that slipped past its season moves to the next season instead of nagging all year. */
function inSeason(at: Ms | null, now: Ms, months: number[]): Ms | null {
  if (at === null) return null;
  if (at < now && !months.includes(monthOf(now))) return intoMonths(now, months);
  return at;
}

function addMonths(ms: Ms, n: number): Ms {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth() + n, d.getDate(), d.getHours(), d.getMinutes()).getTime();
}

/** When the plant came home: acquiredOn (local midnight) or createdAt. */
export function startOf(entry: PlantEntry): Ms {
  return entry.acquiredOn ? dayStart(entry.acquiredOn) : entry.createdAt;
}

function lastOf(events: CareEvent[], plantId: string, kinds: CareEvent['kind'][]): CareEvent | null {
  let best: CareEvent | null = null;
  for (const e of events) {
    if (e.plantId !== plantId || !kinds.includes(e.kind)) continue;
    if (!best || e.at > best.at) best = e;
  }
  return best;
}

/** When each task that applies to the plant is next due, soonest first. */
export function nextDue(entry: PlantEntry, plant: CarePlant, events: CareEvent[], now: Ms, zone: Zone): Due[] {
  const out: Due[] = [];

  // Water: last water + gap, last skip-wet + 2 days, or now for a new plant.
  const lastW = lastOf(events, entry.id, ['water', 'skip-wet']);
  if (!lastW) out.push({ kind: 'water', at: now });
  else if (lastW.kind === 'skip-wet') out.push({ kind: 'water', at: lastW.at + SKIP_DAYS * DAY });
  else out.push({ kind: 'water', at: lastW.at + waterGapDays(entry, plant, zone, now) * DAY });

  // Fertilise: every everyWeeks, only in the feeding months.
  const f = plant.fertiliser;
  if (f.everyWeeks && f.everyWeeks > 0 && f.months.length) {
    const last = lastOf(events, entry.id, ['fertilise']);
    const from = (last ? last.at : startOf(entry)) + f.everyWeeks * 7 * DAY;
    const at = inSeason(intoMonths(from, f.months), now, f.months);
    if (at !== null) out.push({ kind: 'fertilise', at });
  }

  // Prune: the first day of the next pruning month, once a year.
  const pm = plant.pruning.months;
  if (pm.length) {
    const last = lastOf(events, entry.id, ['prune']);
    const from = last ? last.at + 300 * DAY : startOf(entry);
    const at = inSeason(nextMonthStart(from, pm), now, pm);
    if (at !== null) out.push({ kind: 'prune', at });
  }

  // Repot: every everyMonths from the last repot, or from when it came home.
  if (repots(plant)) {
    const last = lastOf(events, entry.id, ['repot']);
    out.push({ kind: 'repot', at: addMonths(last ? last.at : startOf(entry), plant.repotting.everyMonths) });
  }

  return out.sort((a, b) => a.at - b.at);
}

/** Whole local days the instant is past (0 for today, negative in the future). */
export function overdueDays(at: Ms, now: Ms): number {
  return daysBetween(dayString(at), dayString(now));
}

/** Tasks due today or overdue for plants the person has, most overdue first. */
export function dueTasks(entries: PlantEntry[], events: CareEvent[], now: Ms, zone: Zone): Task[] {
  return dueTasksWith(entries, events, now, zone, carePlantFor);
}

/** dueTasks with the plant lookup passed in. */
export function dueTasksWith(entries: PlantEntry[], events: CareEvent[], now: Ms, zone: Zone, plantOf: (e: PlantEntry) => CarePlant): Task[] {
  const out: Task[] = [];
  for (const entry of entries) {
    if (entry.status !== 'have') continue;
    for (const d of nextDue(entry, plantOf(entry), events, now, zone)) {
      const od = overdueDays(d.at, now);
      if (od >= 0) out.push({ entryId: entry.id, kind: d.kind, at: d.at, overdueDays: od });
    }
  }
  return out.sort((a, b) => b.overdueDays - a.overdueDays || a.at - b.at);
}

/** The soonest task after today, for the "next up" line. */
export function nextUpcoming(entries: PlantEntry[], events: CareEvent[], now: Ms, zone: Zone, plantOf: (e: PlantEntry) => CarePlant = carePlantFor): (Task & { entryId: string }) | null {
  let best: Task | null = null;
  for (const entry of entries) {
    if (entry.status !== 'have') continue;
    for (const d of nextDue(entry, plantOf(entry), events, now, zone)) {
      const od = overdueDays(d.at, now);
      if (od >= 0) continue;
      if (!best || d.at < best.at) best = { entryId: entry.id, kind: d.kind, at: d.at, overdueDays: od };
    }
  }
  return best;
}

/* ---------- expectation (R-5) ---------- */

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Feb, Mar and Apr" */
export function monthList(months: number[]): string {
  const sorted = [...new Set(months)].filter((m) => m >= 1 && m <= 12);
  if (sorted.length >= 12) return 'all year';
  const names = sorted.map((m) => MONTH_NAMES[m - 1]!);
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** Age in whole months: ageMonthsAtAdd plus the months since it came home. */
export function ageMonths(entry: PlantEntry, now: Ms): number {
  const since = Math.max(0, daysBetween(dayString(startOf(entry)), dayString(now)));
  return Math.max(0, Math.floor((entry.ageMonthsAtAdd ?? 0) + since / 30.44));
}

function span(months: number): string {
  if (months < 24) return `${months} months`;
  const y = months / 12;
  return `${Number.isInteger(y) ? y : y.toFixed(1)} years`;
}

/** The zone the catalogue's bloom months were written for (the content briefs: "the months it blooms in the north plains"). */
export const BLOOM_ZONE: Zone = 'north-plains';

const ZONE_PLACE: Record<Zone, string> = {
  'north-plains': 'the north plains',
  'west-arid': 'the dry west',
  'coastal-humid': 'the humid coast',
  deccan: 'the Deccan',
  'east-humid': 'the humid east',
  hills: 'the hills',
};

/** How flowering shifts in each zone, against the north plains. */
export const ZONE_BLOOM_LINE: Record<Zone, string> = {
  'north-plains': '',
  hills: 'In the hills it tends to start three to six weeks later, and the season is shorter.',
  'coastal-humid': 'On the humid coast it usually starts a few weeks earlier and runs longer, with a second flush likely.',
  deccan: 'On the Deccan it often starts a few weeks earlier and may flower again after the monsoon.',
  'east-humid': 'In the humid east it usually starts a little earlier and runs a little longer.',
  'west-arid': 'In the dry west it starts early, and hot dry winds can cut the season short.',
};

/** The bloom months, worded for the person's zone. */
export function bloomLineFor(months: number[], zone: Zone): string {
  if (!months.length) return '';
  if (zone === BLOOM_ZONE) return `It flowers in ${monthList(months)}.`;
  return `In ${ZONE_PLACE[BLOOM_ZONE]} it flowers in ${monthList(months)}. ${ZONE_BLOOM_LINE[zone]}`.trim();
}

/** A plain expectation for flowering or fruiting, or null when there is nothing to say. */
export function expectation(entry: PlantEntry, plant: CarePlant, now: Ms, zone: Zone): { headline: string; detail: string } | null {
  const m = plant.maturity;
  if (!m || (!m.flowers && !m.fruits)) return null;
  const age = ageMonths(entry, now);
  const h = entry.heightCm;
  const name = isGeneral(plant) ? 'This plant' : plant.english;
  const bloom = m.bloomMonths?.length ? m.bloomMonths : [];
  const bloomLine = bloomLineFor(bloom, zone);
  const zoneNote = !isGeneral(plant) ? plant.zoneNotes?.[zone] : undefined;
  const extra = zoneNote && /flower|fruit|bloom/i.test(zoneNote) ? zoneNote : '';
  const young = h ? `At ${age} months and ${h} cm it is still a young plant.` : `At ${age} months it is still a young plant.`;
  const join = (...parts: string[]) => parts.filter(Boolean).join(' ');

  if (m.fruits && m.firstFruitMonths) {
    if (age < m.firstFruitMonths) {
      return {
        headline: 'Fruit is not expected yet',
        detail: join(young, `${name} in a pot usually first fruits at about ${span(m.firstFruitMonths)} old.`, bloomLine, 'Early flowers may drop without fruit, which is normal.', extra),
      };
    }
    return {
      headline: 'Old enough to fruit',
      detail: join(bloomLine, 'Fruit sets after the flowers when it gets enough sun and a feed in season.', extra),
    };
  }

  if (m.flowers && m.firstFlowerMonths && age < m.firstFlowerMonths) {
    return {
      headline: 'Flowers are not expected yet',
      detail: join(young, `${name} usually first flowers at about ${span(m.firstFlowerMonths)} old.`, bloomLine, extra),
    };
  }

  if (m.flowers && bloom.length) {
    const nowMonth = monthOf(now);
    const h2 = zone !== BLOOM_ZONE ? 'When it flowers' : bloom.includes(nowMonth) ? 'Flower season is now' : `Flowers come in ${monthList(bloom)}`;
    return { headline: h2, detail: join(bloomLine, h && h < 30 ? `At ${h} cm it may give only a few flowers this year.` : '', extra) || m.note };
  }

  if (m.flowers || m.fruits) {
    return m.note ? { headline: m.fruits ? 'About fruit' : 'About flowers', detail: m.note } : null;
  }
  return null;
}
