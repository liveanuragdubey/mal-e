// The per-plant rules in plain JavaScript, for check.mjs. Mirrors validatePlant in src/catalog/core/schema.ts;
// src/catalog/core/check.test.ts runs both over the fixtures and fails if they disagree.

export const TOPICS = ['light', 'soil', 'aeration', 'water', 'fertiliser', 'pruning', 'repotting', 'propagation', 'support'];
export const GROUPS = ['foliage', 'flowering', 'edible', 'balcony', 'indoor'];
const KINDS = ['foliage', 'succulent', 'palm', 'fern', 'flowering-shrub', 'climber', 'seasonal', 'bulb', 'herb', 'vegetable', 'fruit', 'tree', 'sacred'];
const LIGHT = ['full-sun', 'part-sun', 'bright-indirect', 'low'];
const WHERE = ['indoor', 'balcony', 'terrace'];
const METHODS = ['cutting', 'seed', 'division', 'grafting', 'layering', 'offsets', 'bulb'];
const TOX = ['toxic', 'caution', 'no-known'];
const ZONES = ['north-plains', 'west-arid', 'coastal-humid', 'deccan', 'east-humid', 'hills'];

export const CHEMICAL_WORDS = [
  'imidacloprid', 'chlorpyrifos', 'malathion', 'cypermethrin', 'deltamethrin', 'acephate', 'dimethoate',
  'carbendazim', 'mancozeb', 'copper oxychloride', 'copper fungicide', 'sulphur dust', 'wettable sulphur',
  'thiamethoxam', 'spinosad', 'abamectin', 'emamectin', 'profenofos', 'quinalphos', 'monocrotophos',
  'hexaconazole', 'propiconazole', 'tebuconazole', 'chlorothalonil', 'captan', 'metalaxyl', 'thiram',
  'bordeaux', 'systemic insecticide', 'systemic fungicide', 'chemical insecticide', 'chemical fungicide',
  'pesticide spray', 'fungicide', 'insecticide', 'miticide', 'acaricide',
];
export const namesChemical = (text) => CHEMICAL_WORDS.some((w) => text.toLowerCase().includes(w));

const isObj = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
const isStrArr = (v) => Array.isArray(v) && v.every((s) => typeof s === 'string');
const isMonths = (v) => Array.isArray(v) && v.every((m) => Number.isInteger(m) && m >= 1 && m <= 12);
const DEVANAGARI = /[ऀ-ॿ]/;

export function validatePlant(p) {
  const f = [];
  if (!isObj(p)) return ['not an object'];
  if (!isStr(p.id) || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(p.id)) f.push('id: missing or not lower-case-with-dashes');
  if (!isStr(p.botanical)) f.push('botanical: missing botanical name');
  if (!isStr(p.english)) f.push('english: missing English name');
  if (!isStr(p.hindi)) f.push('hindi: missing Hindi name');
  else if (!DEVANAGARI.test(p.hindi)) f.push('hindi: not in Devanagari');
  if (!isStrArr(p.hinglish) || p.hinglish.length === 0) f.push('hinglish: missing Hinglish names');
  if (!isStrArr(p.aliases)) f.push('aliases: missing (use [] when none)');
  else if (p.aliases.some((a) => a !== a.toLowerCase())) f.push('aliases: must be lower case');
  if (!GROUPS.includes(p.group)) f.push('group: missing or unknown');
  if (!KINDS.includes(p.kind)) f.push('kind: missing or unknown');
  if (![1, 2, 3].includes(p.easy)) f.push('easy: must be 1, 2 or 3');
  if (!Array.isArray(p.where) || p.where.length === 0 || !p.where.every((w) => WHERE.includes(w))) f.push('where: missing or unknown place');

  for (const t of TOPICS) {
    const topic = p[t];
    if (!isObj(topic)) { f.push(`${t}: missing topic`); continue; }
    if (!isStr(topic.text)) f.push(`${t}.text: missing`);
    if (!isStr(topic.why)) f.push(`${t}.why: missing`);
    else if (topic.why.trim().split(/\s+/).length < 8) f.push(`${t}.why: shorter than 8 words`);
  }
  if (isObj(p.light)) {
    if (!LIGHT.includes(p.light.need)) f.push('light.need: missing or unknown');
    if (!Array.isArray(p.light.ok) || !p.light.ok.every((c) => LIGHT.includes(c))) f.push('light.ok: missing or unknown class');
  }
  if (isObj(p.water)) {
    const d = p.water.everyDays;
    if (!isObj(d)) f.push('water.everyDays: missing');
    else {
      const bad = ['summer', 'monsoon', 'autumn', 'winter'].filter((s) => !Number.isInteger(d[s]) || d[s] < 1 || d[s] > 45);
      if (bad.length) f.push(`water.everyDays: ${bad.join(', ')} must be whole days from 1 to 45`);
      else if (d.summer > d.autumn || d.autumn > d.winter) f.push('water.everyDays: summer gap longer than autumn or winter (needs summer <= autumn <= winter)');
    }
    if (!isStr(p.water.overSigns)) f.push('water.overSigns: missing');
    if (!isStr(p.water.underSigns)) f.push('water.underSigns: missing');
  }
  if (isObj(p.soil) && !isStr(p.soil.mix)) f.push('soil.mix: missing');
  if (isObj(p.fertiliser)) {
    const w = p.fertiliser.everyWeeks;
    if (!(w === null || (Number.isInteger(w) && w > 0))) f.push('fertiliser.everyWeeks: a whole number of weeks or null');
    if (!isMonths(p.fertiliser.months)) f.push('fertiliser.months: months 1 to 12');
  }
  if (isObj(p.pruning) && !isMonths(p.pruning.months)) f.push('pruning.months: months 1 to 12');
  if (isObj(p.repotting) && !(Number.isInteger(p.repotting.everyMonths) && p.repotting.everyMonths > 0)) f.push('repotting.everyMonths: a whole number of months');
  if (isObj(p.propagation)) {
    const m = p.propagation.methods;
    if (!Array.isArray(m) || m.length === 0 || !m.every((x) => METHODS.includes(x))) f.push('propagation.methods: missing or unknown method');
  }
  const pests = p.pests;
  if (!isObj(pests) || !isStr(pests.text) || typeof pests.chemical !== 'boolean') f.push('pests: missing text or chemical flag');
  else if (namesChemical(pests.text) && pests.chemical !== true) f.push('pests.chemical: the text names a pesticide or fungicide, so chemical must be true');

  const tox = p.toxicity;
  if (!isObj(tox)) f.push('toxicity: missing');
  else {
    if (!TOX.includes(tox.pets)) f.push('toxicity.pets: missing or unknown');
    if (!TOX.includes(tox.children)) f.push('toxicity.children: missing or unknown');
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
  if (p.zoneNotes !== undefined && (!isObj(p.zoneNotes) || !Object.keys(p.zoneNotes).every((z) => ZONES.includes(z)))) f.push('zoneNotes: unknown zone');
  return f;
}

/** Every free text of a plant, labelled, for the shared-text check. */
export function textsOf(p) {
  const out = [];
  if (!isObj(p)) return out;
  for (const t of TOPICS) {
    if (!isObj(p[t])) continue;
    if (isStr(p[t].text)) out.push([`${t}.text`, p[t].text]);
    if (isStr(p[t].why)) out.push([`${t}.why`, p[t].why]);
  }
  if (isObj(p.water)) for (const k of ['overSigns', 'underSigns']) if (isStr(p.water[k])) out.push([`water.${k}`, p.water[k]]);
  if (isObj(p.pests) && isStr(p.pests.text)) out.push(['pests.text', p.pests.text]);
  if (isObj(p.maturity) && isStr(p.maturity.note)) out.push(['maturity.note', p.maturity.note]);
  return out;
}
