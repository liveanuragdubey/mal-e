import { describe, expect, it } from 'vitest';
import { AI_TOX_TEXT, cleanCare, guidePlant, isCareGuide, isOwnPlant } from './aiGuide';
import { SAMPLE_CARE } from './aiGuideSample';
import { getPlant, validatePlant } from './index';

const copy = () => JSON.parse(JSON.stringify(SAMPLE_CARE)) as Record<string, any>;

describe('cleanCare', () => {
  it('keeps a good guide as it is', () => {
    expect(cleanCare(SAMPLE_CARE)).toEqual(SAMPLE_CARE);
    expect(isCareGuide(SAMPLE_CARE)).toBe(true);
  });

  it('holds watering days to 1..45 and to summer <= autumn <= winter', () => {
    const g = copy();
    g.water.everyDays = { summer: 9, monsoon: 0, autumn: 4.4, winter: 400 };
    expect(cleanCare(g)!.water.everyDays).toEqual({ summer: 9, monsoon: 1, autumn: 9, winter: 45 });
  });

  it('keeps months 1 to 12, once each, in order; no feeding means no months', () => {
    const g = copy();
    g.pruning.months = [12, 3, 3, 0, 13, 2.5];
    g.fertiliser.everyWeeks = 0;
    const c = cleanCare(g)!;
    expect(c.pruning.months).toEqual([3, 12]);
    expect(c.fertiliser).toMatchObject({ everyWeeks: null, months: [] });
  });

  it('never clears a plant: levels start at caution, and a sentence that says safe or edible is replaced', () => {
    const g = copy();
    g.toxicity = { pets: 'no-known', children: 'toxic', text: 'Safe for cats and the leaves are edible.' };
    expect(cleanCare(g)!.toxicity).toEqual({ pets: 'caution', children: 'toxic', text: AI_TOX_TEXT });
  });

  it('sets the chemical flag when the pests text names a pesticide', () => {
    const g = copy();
    g.pests = { text: 'Spray imidacloprid if mealybugs persist.', chemical: false };
    expect(cleanCare(g)!.pests.chemical).toBe(true);
  });

  it('drops the whole guide when a topic has no text or no why, or a number is missing', () => {
    for (const hole of ['light.text', 'water.why', 'soil.mix', 'support.text', 'pests.text', 'water.overSigns']) {
      const g = copy();
      const [a, b] = hole.split('.') as [string, string];
      g[a][b] = '  ';
      expect(cleanCare(g), hole).toBeNull();
    }
    const g = copy();
    delete g.water.everyDays.winter;
    expect(cleanCare(g)).toBeNull();
    expect(cleanCare(null)).toBeNull();
    expect(cleanCare({ ...copy(), kind: 'shrub' })).toBeNull();
  });

  it('cuts very long text and keeps a Hindi name only in Devanagari', () => {
    const g = copy();
    g.light.text = 'sun '.repeat(400);
    g.hindi = 'Van tulsi';
    const c = cleanCare(g)!;
    expect(c.light.text.length).toBeLessThanOrEqual(421);
    expect(c.hindi).toBe('');
  });
});

describe('guidePlant', () => {
  const entry = { id: 'e1', customName: 'Van tulsi (Clove basil)', guide: { from: 'photo-ai' as const, at: 1, botanical: 'Ocimum gratissimum', care: SAMPLE_CARE } };

  it('builds a catalogue plant the validator accepts, apart from the names an AI guide does not carry', () => {
    const p = guidePlant(entry)!;
    expect(p.id).toBe('own-e1');
    expect(isOwnPlant(p)).toBe(true);
    expect(p.english).toBe('Van tulsi (Clove basil)');
    expect(p.botanical).toBe('Ocimum gratissimum');
    expect(p.toxicity.checked).toBe(false);
    expect(validatePlant(p).filter((f) => !f.startsWith('hinglish'))).toEqual([]);
    expect(getPlant(p.id)).toBeNull();
  });

  it('is null without a guide, for another source, or for a guide that fails the checks', () => {
    expect(guidePlant({ id: 'e2', customName: 'Fern' })).toBeNull();
    expect(guidePlant(null)).toBeNull();
    expect(guidePlant({ ...entry, guide: { ...entry.guide, from: 'web' as never } })).toBeNull();
    expect(guidePlant({ ...entry, guide: { ...entry.guide, care: { ...SAMPLE_CARE, light: { text: '', why: '' } } as never } })).toBeNull();
  });
});
