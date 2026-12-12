// A care guide for a plant outside the catalogue, written by the AI with Photo help's answer and kept
// inside the person's own plant entry (PlantEntry.guide). Nobody has reviewed it, so this file is the
// one place that decides what such a guide may hold: the server runs `cleanCare` on the model's answer,
// and every screen reads an entry's guide through `guidePlant`, which checks it again.
// Pure: no React, no store, no import.meta, so the server function bundles it too.
import type { CareGuide, CareTopic, LightClass, PlantEntry, Season } from '../../domain/types';
import { namesChemical, type CatalogPlant } from './schema';

/** The line every AI-written guide carries on screen. */
export const AI_GUIDE_NOTE =
  'Written by AI from your photo. Nobody has checked it. If the name is wrong, the care is wrong too, so confirm the plant at a nursery, and do not eat any part of it on this guide’s word.';

/** What the toxicity card says when the AI's own sentence cannot be shown. */
export const AI_TOX_TEXT = 'Not checked. Keep it out of reach of pets and children, and wash hands after handling it.';

const GROUPS = ['foliage', 'flowering', 'edible', 'balcony', 'indoor'] as const;
const KINDS = ['foliage', 'succulent', 'palm', 'fern', 'flowering-shrub', 'climber', 'seasonal', 'bulb', 'herb', 'vegetable', 'fruit', 'tree', 'sacred'] as const;
const LIGHT: readonly LightClass[] = ['full-sun', 'part-sun', 'bright-indirect', 'low'];
const METHODS = ['cutting', 'seed', 'division', 'grafting', 'layering', 'offsets', 'bulb'] as const;
const SEASONS: readonly Season[] = ['summer', 'monsoon', 'autumn', 'winter'];

const TEXT_MAX = 420;
const WHY_MAX = 260;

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

function topic(v: unknown): CareTopic | null {
  if (!isObj(v)) return null;
  const text = line(v.text, TEXT_MAX);
  const why = line(v.why, WHY_MAX);
  return text && why ? { text, why } : null;
}

/** A sentence that clears a plant, or says a part of it can be eaten: never shown from an unreviewed guide. */
const CLEARS = /\b(safe|harmless|non[- ]?toxic|not toxic|not poisonous|edible|can be eaten|eaten|eat)\b/i;

/**
 * The guide as the app keeps it, or null when a part the screens need is missing. Numbers are held to
 * the catalogue's ranges (watering 1 to 45 days with summer <= autumn <= winter, months 1 to 12), the
 * chemical flag follows the pests text, and a toxicity level is never below 'caution'.
 */
export function cleanCare(raw: unknown): CareGuide | null {
  if (!isObj(raw)) return null;
  const group = oneOf(raw.group, GROUPS);
  const kind = oneOf(raw.kind, KINDS);
  if (!group || !kind) return null;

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
  const ok = [...new Set([need, ...(Array.isArray(l.ok) ? l.ok : []).filter((c): c is LightClass => oneOf(c, LIGHT) !== null)])];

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
  const feedMonths = weeks === null ? [] : months(f.months);

  const methodsRaw = (raw.propagation as Record<string, unknown>).methods;
  const methods = [...new Set((Array.isArray(methodsRaw) ? methodsRaw : []).filter((m): m is (typeof METHODS)[number] => oneOf(m, METHODS) !== null))];

  const p = isObj(raw.pests) ? raw.pests : {};
  const pestsText = line(p.text, TEXT_MAX);
  if (!pestsText) return null;

  const t = isObj(raw.toxicity) ? raw.toxicity : {};
  const level = (v: unknown): 'toxic' | 'caution' => (v === 'toxic' ? 'toxic' : 'caution');
  const toxText = line(t.text, TEXT_MAX);

  const m = isObj(raw.maturity) ? raw.maturity : {};
  const flowers = m.flowers === true;

  return {
    hindi: /[ऀ-ॿ]/.test(typeof raw.hindi === 'string' ? raw.hindi : '') ? line(raw.hindi, 60) : '',
    group,
    kind,
    light: { ...light, need, ok },
    water: { ...water, everyDays: { summer, monsoon, autumn, winter }, overSigns, underSigns },
    soil: { ...soil, mix },
    aeration,
    fertiliser: { ...fertiliser, everyWeeks: weeks, months: feedMonths },
    pruning: { ...pruning, months: months((raw.pruning as Record<string, unknown>).months) },
    repotting: { ...repotting, everyMonths: whole((raw.repotting as Record<string, unknown>).everyMonths, 6, 60, 18) },
    propagation: { ...propagation, methods },
    support,
    pests: { text: pestsText, chemical: p.chemical === true || namesChemical(pestsText) },
    toxicity: { pets: level(t.pets), children: level(t.children), text: toxText && !CLEARS.test(toxText) ? toxText : AI_TOX_TEXT },
    maturity: { flowers, fruits: m.fruits === true, bloomMonths: flowers ? months(m.bloomMonths) : [], note: line(m.note, 300) },
  };
}

/** True when a stored guide passes the checks `cleanCare` makes. */
export const isCareGuide = (v: unknown): boolean => cleanCare(v) !== null;

/** The id a guide's catalogue-shaped plant carries. No catalogue plant starts with `own-`. */
export const ownPlantId = (entryId: string) => `own-${entryId}`;

/**
 * The entry's own guide as a catalogue plant, so the care engine, the guide and the light fit read it
 * like any other plant; null when the entry has none, or the stored guide fails the checks.
 */
export function guidePlant(entry: Pick<PlantEntry, 'id' | 'customName' | 'guide'> | null | undefined): CatalogPlant | null {
  const g = entry?.guide;
  if (!entry || !isObj(g) || g.from !== 'photo-ai') return null;
  const care = cleanCare(g.care);
  if (!care) return null;
  const english = (entry.customName ?? '').trim() || 'Your plant';
  return {
    id: ownPlantId(entry.id),
    botanical: typeof g.botanical === 'string' ? g.botanical : '',
    english,
    hindi: care.hindi,
    hinglish: [],
    aliases: [],
    group: care.group,
    kind: care.kind,
    easy: 2,
    where: ['balcony'],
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
    maturity: { flowers: care.maturity.flowers, fruits: care.maturity.fruits, bloomMonths: care.maturity.bloomMonths, note: care.maturity.note },
  };
}

/** True for a plant built by `guidePlant`. */
export const isOwnPlant = (plant: { id: string }): boolean => plant.id.startsWith('own-');

