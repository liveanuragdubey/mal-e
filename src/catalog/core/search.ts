// Plant search that forgives how people in India type plant names: botanical, English, Devanagari,
// Hinglish spellings and common slips. Pure: the index is built from name rows passed in.
import type { PlantName } from './schema';

const NUKTA = /़/g;
const CHANDRABINDU = /ँ/g;
const ANUSVARA = 'ं';

/** Lower case, trim, strip punctuation, fold Hinglish spelling swaps; Devanagari is NFC with nukta and chandrabindu folded. */
export function normalize(s: string): string {
  let t = s.normalize('NFC').toLowerCase();
  // Precomposed nukta letters (U+0958..U+095F) decompose under NFC; drop the nukta, fold chandrabindu to anusvara.
  t = t.replace(NUKTA, '').replace(CHANDRABINDU, ANUSVARA);
  t = t.replace(/['’]/g, '');
  t = t.replace(/[^a-z0-9ऀ-ॣ०-ॿ]+/g, ' ').trim();
  if (!t) return '';
  return t.split(' ').map(foldWord).join(' ');
}

function foldWord(w: string): string {
  if (!/[a-z]/.test(w)) return w;
  let x = w
    .replace(/ph/g, 'f')
    .replace(/w/g, 'v')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/z/g, 'j')
    .replace(/([a-z])\1+/g, '$1'); // doubled letters: aa -> a, tt -> t
  if (x.length > 2 && /[aeiou]h$/.test(x)) x = x.slice(0, -1); // final h: "pudinah" -> "pudina"
  return x;
}

export type SearchHit<P> = { id: string; plant: P; score: number; matched: string };

type Term = { norm: string; words: string[]; raw: string };
type Entry = { id: string; order: number; terms: Term[] };

/** Tier scores; a hit's score is its tier plus a small bonus for covering more of the matched name. */
export const TIER = { exact: 100, prefix: 80, wordPrefix: 60, contains: 40, fuzzy: 20 } as const;

function termsOf(row: PlantName): string[] {
  const out = [row.botanical, row.english, row.hindi, ...row.hinglish, ...row.aliases, row.id.replace(/-/g, ' ')];
  // "Money plant (Pothos)" also answers to "Money plant" and to "Pothos".
  const m = row.english.match(/^(.*?)\s*\((.*)\)\s*$/);
  if (m) out.push(m[1]!, m[2]!);
  const genus = row.botanical.split(' ')[0];
  if (genus) out.push(genus);
  return out;
}

export function buildIndex(rows: readonly PlantName[]): Entry[] {
  return rows.map((row, order) => {
    const seen = new Set<string>();
    const terms: Term[] = [];
    for (const raw of termsOf(row)) {
      const norm = normalize(raw);
      if (!norm || seen.has(norm)) continue;
      seen.add(norm);
      terms.push({ norm, words: norm.split(' '), raw });
    }
    return { id: row.id, order, terms };
  });
}

/** Damerau (adjacent swap) edit distance, giving up once it passes max. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const n = b.length;
  let prev2: number[] = [];
  let prev: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur: number[] = [i];
    let rowMin = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2]! + 1);
      cur.push(v);
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[n]!;
}

function scoreTerm(q: string, qWords: string[], t: Term, maxD: number): number {
  const cover = (0.99 * q.length) / Math.max(q.length, t.norm.length); // below 1, so Math.floor(score) is the tier
  if (t.norm === q) return TIER.exact;
  if (t.norm.startsWith(q)) return TIER.prefix + cover;
  if (t.norm.includes(' ' + q)) return TIER.wordPrefix + cover;
  if (q.length >= 2 && t.norm.includes(q)) return TIER.contains + cover;
  if (maxD === 0) return 0;
  // Fuzzy: the whole name, a single word of it, or (for a multi-word query) the same number of words.
  let d = editDistance(q, t.norm, maxD);
  if (d > maxD && qWords.length === 1) {
    for (const w of t.words) d = Math.min(d, editDistance(q, w, maxD));
  }
  if (d > maxD && t.norm.length > q.length) d = Math.min(d, editDistance(q, t.norm.slice(0, q.length), maxD));
  if (d <= maxD) return TIER.fuzzy - d * 5 + cover;
  return 0;
}

export function runSearch<P>(index: readonly Entry[], q: string, limit: number, resolve: (id: string) => P | null): SearchHit<P>[] {
  const nq = normalize(q);
  if (!nq) return [];
  const qWords = nq.split(' ');
  const letters = nq.replace(/ /g, '').length;
  const maxD = letters >= 7 ? 2 : letters >= 4 ? 1 : 0;
  const hits: { e: Entry; score: number; matched: string }[] = [];
  for (const e of index) {
    let best = 0;
    let matched = '';
    for (const t of e.terms) {
      const s = scoreTerm(nq, qWords, t, maxD);
      if (s > best) { best = s; matched = t.raw; }
    }
    if (best > 0) hits.push({ e, score: best, matched });
  }
  // Higher tier first; inside a tier, earlier in the list (the more common plant) first.
  hits.sort((a, b) => {
    const ta = Math.floor(a.score), tb = Math.floor(b.score);
    if (ta !== tb) return tb - ta;
    return a.e.order - b.e.order || b.score - a.score;
  });
  const out: SearchHit<P>[] = [];
  for (const h of hits) {
    if (out.length >= limit) break;
    const plant = resolve(h.e.id);
    if (plant) out.push({ id: h.e.id, plant, score: Math.round(h.score * 100) / 100, matched: h.matched });
  }
  return out;
}
