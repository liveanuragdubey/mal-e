// Keeps a model's answer inside what the screens can show. A model sometimes writes its second
// thoughts into a field ("Kamini (Orange jasmine or ...; let's just say ...) -> Kamini ... or just
// Kamini", seen from Gemini on 12 Dec 2026). The catalogue's own names are used for a plant we know;
// every other name is cut back to its first clean form; free text is capped.
import type { DiagnoseResult, IdentifyResult } from '../src/domain/types';
import { plantFromCare } from '../src/catalog/core/aiGuide';
import { careFromWire } from './care';
import { CATALOG_IDS, CATALOG_NAMES, type Task } from './prompts';
import type { CareWire } from './schemas';

const NAME_MAX = 60;

/** Where a name stops being a name: an arrow, a semicolon, a new line, or words of someone changing their mind. */
const RAMBLE = /\s*(?:->|=>|→|;|\n|\s(?:actually|let'?s|i mean|or just|or rather|or simply|to be precise|as indians say)\b)/i;

/** One line, single spaces, at most `max` characters, cut at a word where it can be. */
export function tidyLine(s: unknown, max: number): string {
  const t = (typeof s === 'string' ? s : '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  const at = cut.lastIndexOf(' ');
  return `${(at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,;:.(-]+$/, '')}…`;
}

/** A plant or problem name: its first clean form, with no reasoning, no dangling bracket and no trailing punctuation. */
export function tidyName(s: unknown, max = NAME_MAX): string {
  let t = (typeof s === 'string' ? s : '').replace(/[ \t]+/g, ' ').trim();
  const m = RAMBLE.exec(t);
  if (m && m.index > 0) t = t.slice(0, m.index);
  t = t.replace(/\s+/g, ' ').trim();
  // A bracket that never closes takes what follows it away.
  let depth = 0;
  let open = -1;
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '(') {
      if (depth === 0) open = i;
      depth++;
    } else if (t[i] === ')' && depth > 0) depth--;
  }
  if (depth > 0 && open >= 0) t = t.slice(0, open);
  t = t.replace(/[\s,;:(\/-]+$/, '').trim();
  if (t.length > max) {
    const cut = t.slice(0, max);
    const at = cut.lastIndexOf(' ');
    t = (at > max * 0.5 ? cut.slice(0, at) : cut).replace(/[\s,;:(\/-]+$/, '');
    // Cutting can leave a bracket open again.
    if ((t.match(/\(/g)?.length ?? 0) > (t.match(/\)/g)?.length ?? 0)) t = t.slice(0, t.lastIndexOf('(')).trim();
  }
  return t;
}

const list = (items: unknown, n: number, max: number): string[] =>
  (Array.isArray(items) ? items : []).map((x) => tidyLine(x, max)).filter(Boolean).slice(0, n);

/** A botanical name with case, spaces and marks taken out, for pairing a guide with its candidate. */
const nameKey = (v: string) => v.toLowerCase().replace(/[^a-z]/g, '');

function tidyIdentify(r: IdentifyResult, guides: readonly CareWire[] = []): IdentifyResult {
  const inCatalogue = (c: IdentifyResult['candidates'][number]) => !!c.catalogId && CATALOG_IDS.has(c.catalogId);
  // A guide belongs to the candidate whose botanical name it repeats; when every plant outside the
  // catalogue got a guide and a name does not match, the order pairs them.
  const loose = r.candidates.filter((c) => !inCatalogue(c));
  const guideFor = (c: IdentifyResult['candidates'][number], botanical: string): CareWire | undefined => {
    const keys = [nameKey(c.botanical), nameKey(botanical)].filter(Boolean);
    return guides.find((g) => keys.includes(nameKey(g.plant))) ?? (guides.length === loose.length ? guides[loose.indexOf(c)] : undefined);
  };
  const seen = new Set<string>();
  const candidates: IdentifyResult['candidates'] = [];
  for (const c of r.candidates) {
    const catalogId = inCatalogue(c) ? c.catalogId : null;
    const known = catalogId ? CATALOG_NAMES.get(catalogId) : undefined;
    const botanical = known ? known.botanical : tidyName(c.botanical, 80);
    const common = known ? known.english : tidyName(c.common) || botanical;
    if (!common) continue;
    const key = catalogId ?? `${common.toLowerCase()}|${botanical.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    // A record only for a plant outside the catalogue, and only one whose plant passes the catalogue's
    // validator: what the person confirms is what every member's catalogue will hold.
    const wire = catalogId || !guides.length ? undefined : guideFor(c, botanical);
    const cleaned = wire ? careFromWire(wire) : null;
    const care = cleaned && plantFromCare({ botanical, common }, cleaned) ? cleaned : null;
    candidates.push({ catalogId, botanical, common, confidence: c.confidence, why: tidyLine(c.why, 240), ...(care ? { care } : {}) });
    if (candidates.length === 3) break;
  }
  return { isPlant: r.isPlant, candidates, note: tidyLine(r.note, 360) };
}

function tidyDiagnose(r: DiagnoseResult): DiagnoseResult {
  return {
    isPlant: r.isPlant,
    issue: tidyName(r.issue, 80) || tidyLine(r.issue, 80),
    confidence: r.confidence,
    summary: tidyLine(r.summary, 700),
    causes: list(r.causes, 6, 300),
    doNow: list(r.doNow, 8, 300),
    avoid: list(r.avoid, 6, 300),
    worryIf: tidyLine(r.worryIf, 400),
    safety: tidyLine(r.safety, 400),
  };
}

/** Three candidates at most, only catalogue ids we know, the catalogue's names for those, and clean text everywhere. */
export function tidy(task: Task, result: IdentifyResult | DiagnoseResult, guides?: readonly CareWire[]): IdentifyResult | DiagnoseResult {
  return task === 'identify' ? tidyIdentify(result as IdentifyResult, guides) : tidyDiagnose(result as DiagnoseResult);
}
