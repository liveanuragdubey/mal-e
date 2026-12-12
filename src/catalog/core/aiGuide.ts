// The record Photo help's answer carries for a plant the catalogue does not hold, and the catalogue plant
// built from it. When the person confirms the plant ("This is it"), the app adds that plant to the shared
// catalogue (catalogExtra), so the catalogue grows as people scan (owner, 12 Dec 2026: "the organic way to
// grow the catalogue"). A record only goes in when it passes `validatePlant`, the same check a hand-written
// plant passes. Pure: no React, no store, no import.meta, so the server function bundles it too.
import type { CareGuide, CareTopic, LightClass, Season } from '../../domain/types';
import { namesChemical, validatePlant, type CatalogPlant } from './schema';

const GROUPS = ['foliage', 'flowering', 'edible', 'balcony', 'indoor'] as const;
const KINDS = ['foliage', 'succulent', 'palm', 'fern', 'flowering-shrub', 'climber', 'seasonal', 'bulb', 'herb', 'vegetable', 'fruit', 'tree', 'sacred'] as const;
const LIGHT: readonly LightClass[] = ['full-sun', 'part-sun', 'bright-indirect', 'low'];
const WHERE = ['indoor', 'balcony', 'terrace'] as const;
const METHODS = ['cutting', 'seed', 'division', 'grafting', 'layering', 'offsets', 'bulb'] as const;
const TOX = ['toxic', 'caution', 'no-known'] as const;
const SEASONS: readonly Season[] = ['summer', 'monsoon', 'autumn', 'winter'];

const TEXT_MAX = 420;
const WHY_MAX = 260;
const DEVANAGARI = /[ऀ-ॿ]/;

/** What the toxicity card says in place of a sentence that calls a plant safe (the catalogue never does). */
export const TOX_TEXT: Record<(typeof TOX)[number], string> = {
  toxic: 'Toxic if chewed or swallowed. Keep it away from pets and children.',
  caution: 'Keep it out of reach of pets and children.',
  'no-known': 'No known toxicity. Still, do not let pets or children chew it.',
};

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** One line, single spaces, at most `max` characters, cut at a word. */
function line(v: unknown, max: number): string {
  const t = (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const at = cut.lastIndexOf(' ');
  return `${(at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,;:.(-]+$/, '')}…`;
}

function whole(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : fallback;
  return Math.min(max, Math.max(min, n));
}

function months(v: unknown): number[] {
  if (!Array.isArray(v)) return [];
  const ok = v.filter((m): m is number => typeof m === 'number' && Number.isInteger(m) && m >= 1 && m <= 12);
  return [...new Set(ok)].sort((a, b) => a - b);
}

function oneOf<T extends string>(v: unknown, list: readonly T[]): T | null {
  return typeof v === 'string' && (list as readonly string[]).includes(v) ? (v as T) : null;
}

function pick<T extends string>(v: unknown, list: readonly T[]): T[] {
  return [...new Set((Array.isArray(v) ? v : []).filter((x): x is T => oneOf(x, list) !== null))];
}

/** Short names, lower case, once each. */
function names(v: unknown, max: number): string[] {
  const out = (Array.isArray(v) ? v : []).map((x) => line(x, 60).toLowerCase()).filter(Boolean);
  return [...new Set(out)].slice(0, max);
}

function topic(v: unknown): CareTopic | null {
  if (!isObj(v)) return null;
  const text = line(v.text, TEXT_MAX);
  const why = line(v.why, WHY_MAX);
  return text && why ? { text, why } : null;
}

/** The catalogue never calls a plant safe; `validatePlant` refuses the word. */
const SAYS_SAFE = /\bsafe(ly|r|st|ty)?\b/i;

/**
 * The record as the app keeps it, or null when a part the catalogue needs is missing. Numbers are held
 * to the catalogue's ranges (watering 1 to 45 days with summer <= autumn <= winter, months 1 to 12), the
 * chemical flag follows the pests text, names are lower-cased, and a toxicity sentence that says "safe"
 * gives way to the catalogue's own wording for that level.
 */
export function cleanCare(raw: unknown): CareGuide | null {
  if (!isObj(raw)) return null;
  const group = oneOf(raw.group, GROUPS);
  const kind = oneOf(raw.kind, KINDS);
  if (!group || !kind) return null;

  const hindi = line(raw.hindi, 60);
  if (!DEVANAGARI.test(hindi)) return null;
  const hinglish = names(raw.hinglish, 8).filter((n) => !DEVANAGARI.test(n));
  if (!hinglish.length) return null;
  const where = pick(raw.where, WHERE);
  if (!where.length) return null;

  const light = topic(raw.light);
  const water = topic(raw.water);
  const soil = topic(raw.soil);
  const fertiliser = topic(raw.fertiliser);
  const pruning = topic(raw.pruning);
  const repotting = topic(raw.repotting);
  const propagation = topic(raw.propagation);
  const aeration = topic(raw.aeration);
  const support = topic(raw.support);
  if (!light || !water || !soil || !fertiliser || !pruning || !repotting || !propagation || !aeration || !support) return null;

  const l = raw.light as Record<string, unknown>;
  const need = oneOf(l.need, LIGHT);
  if (!need) return null;
  const ok = [...new Set([need, ...pick(l.ok, LIGHT)])];

  const w = raw.water as Record<string, unknown>;
  const d = isObj(w.everyDays) ? w.everyDays : null;
  if (!d || !SEASONS.every((s) => typeof d[s] === 'number' && Number.isFinite(d[s] as number))) return null;
  const summer = whole(d.summer, 1, 45, 3);
  const autumn = Math.max(summer, whole(d.autumn, 1, 45, summer));
  const winter = Math.max(autumn, whole(d.winter, 1, 45, autumn));
  const monsoon = whole(d.monsoon, 1, 45, autumn);
  const overSigns = line(w.overSigns, TEXT_MAX);
  const underSigns = line(w.underSigns, TEXT_MAX);
  if (!overSigns || !underSigns) return null;

  const mix = line((raw.soil as Record<string, unknown>).mix, 200);
  if (!mix) return null;

  const f = raw.fertiliser as Record<string, unknown>;
  const weeks = typeof f.everyWeeks === 'number' && Number.isFinite(f.everyWeeks) && f.everyWeeks >= 1 ? whole(f.everyWeeks, 1, 52, 4) : null;

  const methods = pick((raw.propagation as Record<string, unknown>).methods, METHODS);
  if (!methods.length) return null;

  const p = isObj(raw.pests) ? raw.pests : {};
  const pestsText = line(p.text, TEXT_MAX);
  if (!pestsText) return null;

  const t = isObj(raw.toxicity) ? raw.toxicity : {};
  const pets = oneOf(t.pets, TOX) ?? 'caution';
  const children = oneOf(t.children, TOX) ?? 'caution';
  const toxText = line(t.text, TEXT_MAX);
  const stricter = pets === 'toxic' || children === 'toxic' ? 'toxic' : pets === 'caution' || children === 'caution' ? 'caution' : 'no-known';

  const m = isObj(raw.maturity) ? raw.maturity : {};
  const flowers = m.flowers === true;
  const note = line(m.note, 300) || (flowers ? 'It flowers once it has settled into its pot.' : 'Grown for its leaves and its shape.');
  const easy = whole(raw.easy, 1, 3, 2) as 1 | 2 | 3;

  return {
    hindi,
    hinglish,
    aliases: names(raw.aliases, 12),
    group,
    kind,
    easy,
    where,
    light: { ...light, need, ok },
    water: { ...water, everyDays: { summer, monsoon, autumn, winter }, overSigns, underSigns },
    soil: { ...soil, mix },
    aeration,
    fertiliser: { ...fertiliser, everyWeeks: weeks, months: weeks === null ? [] : months(f.months) },
    pruning: { ...pruning, months: months((raw.pruning as Record<string, unknown>).months) },
    repotting: { ...repotting, everyMonths: whole((raw.repotting as Record<string, unknown>).everyMonths, 6, 60, 18) },
    propagation: { ...propagation, methods },
    support,
    pests: { text: pestsText, chemical: p.chemical === true || namesChemical(pestsText) },
    toxicity: { pets, children, text: toxText && !SAYS_SAFE.test(toxText) ? toxText : TOX_TEXT[stricter] },
    maturity: { flowers, fruits: m.fruits === true, bloomMonths: flowers ? months(m.bloomMonths) : [], note },
  };
}

/** The catalogue id for a plant Photo help named: its botanical name in lower case with dashes, else its common name. */
export function photoPlantId(botanical: string, common: string): string {
  const slug = (v: string) => v.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');
  return slug(botanical) || slug(common);
}

/**
 * The catalogue plant for a candidate outside the catalogue and the record its answer carried, or null
 * when the record fails `validatePlant` (a why under eight words, a missing name and the like): a plant
 * joins the catalogue only when it meets the bar a hand-written one meets.
 */
export function plantFromCare(candidate: { botanical: string; common: string }, raw: unknown): CatalogPlant | null {
  const care = cleanCare(raw);
  const english = line(candidate.common, 60);
  const botanical = line(candidate.botanical, 80);
  const id = photoPlantId(botanical, english);
  if (!care || !english || !botanical || !id) return null;
  const plant: CatalogPlant = {
    id,
    botanical,
    english,
    hindi: care.hindi,
    hinglish: care.hinglish,
    aliases: care.aliases,
    group: care.group,
    kind: care.kind,
    easy: care.easy,
    where: care.where,
    light: care.light,
    water: care.water,
    soil: care.soil,
    aeration: care.aeration,
    fertiliser: care.fertiliser,
    pruning: care.pruning,
    repotting: care.repotting,
    propagation: care.propagation,
    support: care.support,
    pests: care.pests,
    toxicity: { ...care.toxicity, checked: false },
    maturity: care.maturity.bloomMonths.length ? care.maturity : { flowers: care.maturity.flowers, fruits: care.maturity.fruits, note: care.maturity.note },
  };
  return validatePlant(plant).length === 0 ? plant : null;
}
