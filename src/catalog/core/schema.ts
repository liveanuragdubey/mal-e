// The catalogue's plant shape and its validator. One JSON object per plant; each data file under
// src/catalog/data/<group>/ holds an array of them. catalog-tools/check.mjs enforces the same rules in plain Node.
import type { LightClass, Zone } from '../../domain/types';

export type Topic = { text: string; why: string }; // text: what to do, 1 to 3 sentences. why: one sentence, 8 words or more.
export type PlantGroup = 'foliage' | 'flowering' | 'edible' | 'balcony' | 'indoor';
export type PlantKind =
  | 'foliage' | 'succulent' | 'palm' | 'fern' | 'flowering-shrub' | 'climber' | 'seasonal'
  | 'bulb' | 'herb' | 'vegetable' | 'fruit' | 'tree' | 'sacred';
export type PropagationMethod = 'cutting' | 'seed' | 'division' | 'grafting' | 'layering' | 'offsets' | 'bulb';
export type ToxicLevel = 'toxic' | 'caution' | 'no-known';

export type CatalogPlant = {
  id: string;
  botanical: string; english: string; hindi: string;
  hinglish: string[];
  aliases: string[];
  group: PlantGroup;
  kind: PlantKind;
  easy: 1 | 2 | 3;
  where: ('indoor' | 'balcony' | 'terrace')[];
  light: Topic & { need: LightClass; ok: LightClass[] };
  water: Topic & { everyDays: { summer: number; monsoon: number; autumn: number; winter: number }; overSigns: string; underSigns: string };
  soil: Topic & { mix: string };
  aeration: Topic;
  fertiliser: Topic & { everyWeeks: number | null; months: number[] };
  pruning: Topic & { months: number[] };
  repotting: Topic & { everyMonths: number };
  propagation: Topic & { methods: PropagationMethod[] };
  support: Topic;
  pests: { text: string; chemical: boolean };
  toxicity: { pets: ToxicLevel; children: ToxicLevel; text: string; checked: false };
  maturity: { flowers: boolean; fruits: boolean; firstFlowerMonths?: number; firstFruitMonths?: number; bloomMonths?: number[]; note: string };
  zoneNotes?: Partial<Record<Zone, string>>;
};

/** One row of names.json: the names of a plant, known before its data file exists. */
export type PlantName = Pick<CatalogPlant, 'id' | 'botanical' | 'english' | 'hindi' | 'hinglish' | 'aliases' | 'group'>;
/** A listed plant with no data file yet: names only. */
export type PlantStub = PlantName & { stub: true };
export type AnyPlant = CatalogPlant | PlantStub;
export const isStub = (p: AnyPlant): p is PlantStub => (p as PlantStub).stub === true;

/** A registered photo; the photos slice supplies these through registerPhotos. */
export type CatalogPhoto = { url: string; credit: string; licence: string; source: string };

export const TOPICS = ['light', 'soil', 'aeration', 'water', 'fertiliser', 'pruning', 'repotting', 'propagation', 'support'] as const;
export const GROUPS: readonly PlantGroup[] = ['foliage', 'flowering', 'edible', 'balcony', 'indoor'];
const KINDS: readonly string[] = ['foliage', 'succulent', 'palm', 'fern', 'flowering-shrub', 'climber', 'seasonal', 'bulb', 'herb', 'vegetable', 'fruit', 'tree', 'sacred'];
const LIGHT: readonly string[] = ['full-sun', 'part-sun', 'bright-indirect', 'low'];
const WHERE: readonly string[] = ['indoor', 'balcony', 'terrace'];
const METHODS: readonly string[] = ['cutting', 'seed', 'division', 'grafting', 'layering', 'offsets', 'bulb'];
const TOX: readonly string[] = ['toxic', 'caution', 'no-known'];
const ZONES: readonly string[] = ['north-plains', 'west-arid', 'coastal-humid', 'deccan', 'east-humid', 'hills'];

/** Pesticide and fungicide names. Neem oil and soap water do not count. Shared with catalog-tools/check.mjs. */
export const CHEMICAL_WORDS = [
  'imidacloprid', 'chlorpyrifos', 'malathion', 'cypermethrin', 'deltamethrin', 'acephate', 'dimethoate',
  'carbendazim', 'mancozeb', 'copper oxychloride', 'copper fungicide', 'sulphur dust', 'wettable sulphur',
  'thiamethoxam', 'spinosad', 'abamectin', 'emamectin', 'profenofos', 'quinalphos', 'monocrotophos',
  'hexaconazole', 'propiconazole', 'tebuconazole', 'chlorothalonil', 'captan', 'metalaxyl', 'thiram',
  'bordeaux', 'systemic insecticide', 'systemic fungicide', 'chemical insecticide', 'chemical fungicide',
  'pesticide spray', 'fungicide', 'insecticide', 'miticide', 'acaricide',
];

/** True when a pests text names a pesticide or fungicide. */
export function namesChemical(text: string): boolean {
  const t = text.toLowerCase();
  return CHEMICAL_WORDS.some((w) => t.includes(w));
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;
const isStrArr = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string');
const isMonths = (v: unknown) => Array.isArray(v) && v.every((m) => Number.isInteger(m) && m >= 1 && m <= 12);
const DEVANAGARI = /[ऀ-ॿ]/;

/** The faults in one plant record, as short lines naming the field. An empty list means it passes. */
export function validatePlant(obj: unknown): string[] {
  const f: string[] = [];
  if (!isObj(obj)) return ['not an object'];
  const p = obj;
  if (!isStr(p.id) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(p.id)) f.push('id: missing or not lower-case-with-dashes');
  if (!isStr(p.botanical)) f.push('botanical: missing botanical name');
  if (!isStr(p.english)) f.push('english: missing English name');
  if (!isStr(p.hindi)) f.push('hindi: missing Hindi name');
  else if (!DEVANAGARI.test(p.hindi)) f.push('hindi: not in Devanagari');
  if (!isStrArr(p.hinglish) || p.hinglish.length === 0) f.push('hinglish: missing Hinglish names');
  if (!isStrArr(p.aliases)) f.push('aliases: missing (use [] when none)');
  else if (p.aliases.some((a) => a !== a.toLowerCase())) f.push('aliases: must be lower case');
  if (!GROUPS.includes(p.group as PlantGroup)) f.push('group: missing or unknown');
  if (!KINDS.includes(p.kind as string)) f.push('kind: missing or unknown');
  if (![1, 2, 3].includes(p.easy as number)) f.push('easy: must be 1, 2 or 3');
  if (!Array.isArray(p.where) || p.where.length === 0 || !p.where.every((w) => WHERE.includes(w as string))) f.push('where: missing or unknown place');

  for (const t of TOPICS) {
    const topic = p[t];
    if (!isObj(topic)) { f.push(`${t}: missing topic`); continue; }
    if (!isStr(topic.text)) f.push(`${t}.text: missing`);
    if (!isStr(topic.why)) f.push(`${t}.why: missing`);
    else if (topic.why.trim().split(/\s+/).length < 8) f.push(`${t}.why: shorter than 8 words`);
  }
  const light = p.light;
  if (isObj(light)) {
    if (!LIGHT.includes(light.need as string)) f.push('light.need: missing or unknown');
    if (!Array.isArray(light.ok) || !light.ok.every((c) => LIGHT.includes(c as string))) f.push('light.ok: missing or unknown class');
  }
  const water = p.water;
  if (isObj(water)) {
    const d = water.everyDays;
    if (!isObj(d)) f.push('water.everyDays: missing');
    else {
      const bad = (['summer', 'monsoon', 'autumn', 'winter'] as const).filter((s) => !Number.isInteger(d[s]) || (d[s] as number) < 1 || (d[s] as number) > 45);
      if (bad.length) f.push(`water.everyDays: ${bad.join(', ')} must be whole days from 1 to 45`);
      else {
        const { summer, autumn, winter } = d as Record<string, number>;
        if (summer! > autumn! || autumn! > winter!) f.push('water.everyDays: summer gap longer than autumn or winter (needs summer <= autumn <= winter)');
      }
    }
    if (!isStr(water.overSigns)) f.push('water.overSigns: missing');
    if (!isStr(water.underSigns)) f.push('water.underSigns: missing');
  }
  if (isObj(p.soil) && !isStr(p.soil.mix)) f.push('soil.mix: missing');
  if (isObj(p.fertiliser)) {
    const w = p.fertiliser.everyWeeks;
    if (!(w === null || (Number.isInteger(w) && (w as number) > 0))) f.push('fertiliser.everyWeeks: a whole number of weeks or null');
    if (!isMonths(p.fertiliser.months)) f.push('fertiliser.months: months 1 to 12');
  }
  if (isObj(p.pruning) && !isMonths(p.pruning.months)) f.push('pruning.months: months 1 to 12');
  if (isObj(p.repotting) && !(Number.isInteger(p.repotting.everyMonths) && (p.repotting.everyMonths as number) > 0)) f.push('repotting.everyMonths: a whole number of months');
  if (isObj(p.propagation)) {
    const m = p.propagation.methods;
    if (!Array.isArray(m) || m.length === 0 || !m.every((x) => METHODS.includes(x as string))) f.push('propagation.methods: missing or unknown method');
  }

  const pests = p.pests;
  if (!isObj(pests) || !isStr(pests.text) || typeof pests.chemical !== 'boolean') f.push('pests: missing text or chemical flag');
  else if (namesChemical(pests.text) && pests.chemical !== true) f.push('pests.chemical: the text names a pesticide or fungicide, so chemical must be true');

  const tox = p.toxicity;
  if (!isObj(tox)) f.push('toxicity: missing');
  else {
    if (!TOX.includes(tox.pets as string)) f.push('toxicity.pets: missing or unknown');
    if (!TOX.includes(tox.children as string)) f.push('toxicity.children: missing or unknown');
    if (!isStr(tox.text)) f.push('toxicity.text: missing');
    else if (/\bsafe(ly|r|st|ty)?\b/i.test(tox.text)) f.push('toxicity.text: says "safe"; use "No known toxicity" or "Keep out of reach"');
    if (tox.checked !== false) f.push('toxicity.checked: must be false');
  }

  const mat = p.maturity;
  if (!isObj(mat)) f.push('maturity: missing');
  else {
    if (typeof mat.flowers !== 'boolean' || typeof mat.fruits !== 'boolean') f.push('maturity: flowers and fruits must be true or false');
    if (!isStr(mat.note)) f.push('maturity.note: missing');
    if (mat.bloomMonths !== undefined && !isMonths(mat.bloomMonths)) f.push('maturity.bloomMonths: months 1 to 12');
  }
  if (p.zoneNotes !== undefined) {
    if (!isObj(p.zoneNotes) || !Object.keys(p.zoneNotes).every((z) => ZONES.includes(z))) f.push('zoneNotes: unknown zone');
  }
  return f;
}
