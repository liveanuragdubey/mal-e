import { WIRE_CARE } from './care.fixture';
import { describe, expect, it } from 'vitest';
import type { DiagnoseResult, IdentifyResult } from '../src/domain/types';
import { tidy, tidyLine, tidyName } from './tidy';

// The name Gemini returned on the owner's phone, 12 Dec 2026.
const RAMBLE =
  "Kamini (Orange jasmine or Table kamini variant in pots; let's just say Kamini (Orange jasmine) as Indians say it) -> Kamini (Orange jasmine) actually let's write Kamini (Orange jasmine) or just Kamini";

describe('tidyName', () => {
  it('leaves a clean name as it is', () => {
    expect(tidyName('Kamini (Orange jasmine)')).toBe('Kamini (Orange jasmine)');
    expect(tidyName('  Money   plant (Pothos) ')).toBe('Money plant (Pothos)');
    expect(tidyName('Murraya paniculata', 80)).toBe('Murraya paniculata');
  });

  it('cuts a name the model argued with itself about back to its first clean form', () => {
    expect(tidyName(RAMBLE)).toBe('Kamini');
    expect(tidyName('Van tulsi (Clove basil) -> actually Ram tulsi')).toBe('Van tulsi (Clove basil)');
    expect(tidyName("Areca palm, let's say Golden cane palm")).toBe('Areca palm');
    expect(tidyName('Jade plant or just Jade')).toBe('Jade plant');
  });

  it('never ends on an open bracket or loose punctuation, and keeps to the length', () => {
    expect(tidyName('Croton (Codiaeum')).toBe('Croton');
    expect(tidyName('Hibiscus - ')).toBe('Hibiscus');
    const long = tidyName('A very long plant name that keeps going well past what a card title can hold on a phone screen');
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith(' ')).toBe(false);
  });

  it('gives an empty name for nothing', () => {
    expect(tidyName('')).toBe('');
    expect(tidyName(undefined)).toBe('');
  });
});

describe('tidyLine', () => {
  it('makes one line and caps it at a word', () => {
    expect(tidyLine('Glossy  leaves\nin pairs.', 100)).toBe('Glossy leaves in pairs.');
    const cut = tidyLine('word '.repeat(100), 50);
    expect(cut.length).toBeLessThanOrEqual(51);
    expect(cut.endsWith('…')).toBe(true);
  });
});

describe('tidy', () => {
  it('shows the catalogue name for a plant we know, whatever the model wrote', () => {
    const raw: IdentifyResult = {
      isPlant: true,
      candidates: [{ catalogId: 'kamini', botanical: 'Murraya paniculata (probably)', common: RAMBLE, confidence: 'low', why: 'Thin woody stems and small glossy leaflets.' }],
      note: 'A close-up in daylight will help confirm.',
    };
    const out = tidy('identify', raw) as IdentifyResult;
    expect(out.candidates).toEqual([
      { catalogId: 'kamini', botanical: 'Murraya paniculata', common: 'Kamini (Orange jasmine)', confidence: 'low', why: 'Thin woody stems and small glossy leaflets.' },
    ]);
  });

  it('cleans a plant outside the catalogue, drops an unknown id, a repeat and a fourth candidate', () => {
    const c = (catalogId: string | null, common: string, botanical: string) => ({ catalogId, common, botanical, confidence: 'low' as const, why: 'x' });
    const out = tidy('identify', {
      isPlant: true,
      candidates: [
        c('not-a-real-id', 'Ram tulsi; or Van tulsi', 'Ocimum gratissimum'),
        c('tulsi', 'Holy basil', 'Ocimum tenuiflorum'),
        c('tulsi', 'Tulsi again', 'Ocimum sanctum'),
        c(null, '', 'Ocimum basilicum'),
        c(null, 'One too many', 'Ocimum americanum'),
      ],
      note: 'n',
    }) as IdentifyResult;
    expect(out.candidates.map((x) => [x.catalogId, x.common])).toEqual([
      [null, 'Ram tulsi'],
      ['tulsi', 'Tulsi (Holy basil)'],
      [null, 'Ocimum basilicum'],
    ]);
  });

  it('pairs a care guide with its candidate outside the catalogue by botanical name, else by order, and never with a catalogue plant', () => {
    const c = (catalogId: string | null, common: string, botanical: string) => ({ catalogId, common, botanical, confidence: 'low' as const, why: 'x' });
    const raw = { isPlant: true, candidates: [c('tulsi', 'Tulsi', 'Ocimum tenuiflorum'), c(null, 'Van tulsi', 'Ocimum gratissimum'), c(null, 'Lemon basil', 'Ocimum americanum')], note: 'n' };
    const lemon = { ...WIRE_CARE, plant: 'ocimum  Americanum', hindi: 'नींबू तुलसी' };
    const byName = tidy('identify', raw, [lemon, WIRE_CARE]) as IdentifyResult;
    expect(byName.candidates.map((x) => x.care?.hindi)).toEqual([undefined, 'वन तुलसी', 'नींबू तुलसी']);
    expect('care' in byName.candidates[0]!).toBe(false);
    // Names that match nothing: two guides for two plants outside the catalogue pair in order.
    const byOrder = tidy('identify', raw, [{ ...WIRE_CARE, plant: 'A' }, { ...lemon, plant: 'B' }]) as IdentifyResult;
    expect(byOrder.candidates.map((x) => x.care?.hindi)).toEqual([undefined, 'वन तुलसी', 'नींबू तुलसी']);
    // One unmatched guide for two plants is given to neither.
    const stray = tidy('identify', raw, [{ ...WIRE_CARE, plant: 'Something else' }]) as IdentifyResult;
    expect(stray.candidates.some((x) => x.care)).toBe(false);
    // A record whose plant would fail the catalogue's validator (a why under eight words) is dropped too.
    const thin = tidy('identify', raw, [{ ...WIRE_CARE, soilWhy: 'Roots need air.' }]) as IdentifyResult;
    expect(thin.candidates.some((x) => x.care)).toBe(false);
    // A guide with a hole in it is dropped and the candidate stays.
    const holed = tidy('identify', raw, [{ ...WIRE_CARE, light: ' ' }]) as IdentifyResult;
    expect(holed.candidates).toHaveLength(3);
    expect(holed.candidates.some((x) => x.care)).toBe(false);
  });

  it('caps a diagnosis: a short issue name, at most eight steps, one line each', () => {
    const raw: DiagnoseResult = {
      isPlant: true,
      issue: 'Overwatering -> actually root rot',
      confidence: 'medium',
      summary: 'Leaves are yellow.\nSoil looks wet.',
      causes: ['Too much water', '', 'Poor drainage'],
      doNow: Array.from({ length: 12 }, (_, i) => `Step ${i + 1}`),
      avoid: ['More water'],
      worryIf: 'The stem turns soft.',
      safety: 'Wash hands after handling.',
    };
    const out = tidy('diagnose', raw) as DiagnoseResult;
    expect(out.issue).toBe('Overwatering');
    expect(out.summary).toBe('Leaves are yellow. Soil looks wet.');
    expect(out.causes).toEqual(['Too much water', 'Poor drainage']);
    expect(out.doNow).toHaveLength(8);
  });
});
