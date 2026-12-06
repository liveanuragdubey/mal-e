import { describe, expect, it } from 'vitest';
import terms from './search.terms.json';
import { NAMES, searchPlants } from './index';
import { editDistance, normalize } from './search';

describe('normalize', () => {
  it('lower-cases, strips punctuation and folds Hinglish swaps', () => {
    expect(normalize('  Hibiscus rosa-sinensis! ')).toBe('hibiscus rosa sinensis');
    expect(normalize('Tulsee')).toBe(normalize('tulsi'));
    expect(normalize('Phool')).toBe(normalize('ful'));
    expect(normalize('gulaab')).toBe(normalize('gulab'));
    expect(normalize('pudinah')).toBe(normalize('pudina'));
    expect(normalize('wala')).toBe(normalize('vala'));
  });
  it('folds the nukta and chandrabindu in Devanagari', () => {
    expect(normalize('गुड़हल')).toBe(normalize('गुडहल'));
    expect(normalize('ज़ेड')).toBe(normalize('जेड'));
    expect(normalize('चाँद')).toBe(normalize('चांद'));
  });
});

describe('editDistance', () => {
  it('counts a swap as one edit', () => {
    expect(editDistance('tulsi', 'tusli', 2)).toBe(1);
    expect(editDistance('money', 'mony', 2)).toBe(1);
    expect(editDistance('abc', 'xyzabc', 2)).toBe(3);
  });
});

describe('searchPlants over the 200 names', () => {
  it('has at least 12 terms of each kind, 60 in all', () => {
    expect(terms.length).toBe(60);
    for (const k of ['botanical', 'english', 'devanagari', 'hinglish', 'misspelt']) {
      expect(terms.filter((t) => t.kind === k).length, k).toBeGreaterThanOrEqual(12);
    }
    for (const t of terms) expect(NAMES.some((n) => n.id === t.id), t.id).toBe(true);
  });

  it.each(terms.map((t) => [t.kind, t.q, t.id] as const))('%s "%s" finds %s first', (_k, q, id) => {
    const hits = searchPlants(q);
    expect(hits[0]?.id).toBe(id);
    expect(hits[0]?.matched).toBeTruthy();
  });

  it('orders exact before prefix before contains', () => {
    const hits = searchPlants('basil');
    expect(hits[0]?.id).toBe('sweet-basil');
    expect(hits.map((h) => h.id)).toContain('tulsi');
    expect(hits[0]!.score).toBeGreaterThan(hits.find((h) => h.id === 'tulsi')!.score);
  });

  it('returns nothing for an empty query and respects the limit', () => {
    expect(searchPlants('   ')).toEqual([]);
    expect(searchPlants('a', 5).length).toBeLessThanOrEqual(5);
    expect(searchPlants('plant', 3)).toHaveLength(3);
  });

  it('answers in under 100 ms a call, averaged over 200 calls', () => {
    const qs = terms.map((t) => t.q);
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) searchPlants(qs[i % qs.length]!);
    const avg = (performance.now() - t0) / 200;
    expect(avg).toBeLessThan(100);
  });
});
