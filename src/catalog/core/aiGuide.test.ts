import { describe, expect, it } from 'vitest';
import { TOX_TEXT, cleanCare, photoPlantId, plantFromCare } from './aiGuide';
import { SAMPLE_CARE } from './aiGuideSample';
import { getPlant, validatePlant } from './index';

const copy = () => JSON.parse(JSON.stringify(SAMPLE_CARE)) as Record<string, any>;
const VAN = { botanical: 'Ocimum gratissimum', common: 'Van tulsi (Clove basil)' };

describe('cleanCare', () => {
  it('keeps a good record as it is', () => {
    expect(cleanCare(SAMPLE_CARE)).toEqual(SAMPLE_CARE);
  });

  it('holds watering days to 1..45 and to summer <= autumn <= winter', () => {
    const g = copy();
    g.water.everyDays = { summer: 9, monsoon: 0, autumn: 4.4, winter: 400 };
    expect(cleanCare(g)!.water.everyDays).toEqual({ summer: 9, monsoon: 1, autumn: 9, winter: 45 });
  });

  it('keeps months 1 to 12, once each, in order; no feeding means no months; easy stays 1 to 3', () => {
    const g = copy();
    g.pruning.months = [12, 3, 3, 0, 13, 2.5];
    g.fertiliser.everyWeeks = 0;
    g.easy = 7;
    const c = cleanCare(g)!;
    expect(c.pruning.months).toEqual([3, 12]);
    expect(c.fertiliser).toMatchObject({ everyWeeks: null, months: [] });
    expect(c.easy).toBe(3);
  });

  it('keeps the levels the answer gave; a sentence that says safe gives way to the catalogue wording for the stricter level', () => {
    const g = copy();
    g.toxicity = { pets: 'no-known', children: 'no-known', text: 'Safe for cats and dogs.' };
    expect(cleanCare(g)!.toxicity).toEqual({ pets: 'no-known', children: 'no-known', text: TOX_TEXT['no-known'] });
    g.toxicity = { pets: 'toxic', children: 'caution', text: 'It is not safe for cats.' };
    expect(cleanCare(g)!.toxicity.text).toBe(TOX_TEXT.toxic);
    g.toxicity = { pets: 'sometimes', children: 'caution', text: 'The sap irritates skin.' };
    expect(cleanCare(g)!.toxicity).toEqual({ pets: 'caution', children: 'caution', text: 'The sap irritates skin.' });
  });

  it('sets the chemical flag when the pests text names a pesticide, and lower-cases the names', () => {
    const g = copy();
    g.pests = { text: 'Spray imidacloprid if mealybugs persist.', chemical: false };
    g.hinglish = ['Van Tulsi', 'van tulsi', 'वन तुलसी'];
    g.aliases = ['Clove Basil'];
    const c = cleanCare(g)!;
    expect(c.pests.chemical).toBe(true);
    expect(c.hinglish).toEqual(['van tulsi']);
    expect(c.aliases).toEqual(['clove basil']);
  });

  it('drops the whole record when a part the catalogue needs is missing', () => {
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
    expect(cleanCare({ ...copy(), hindi: 'Van tulsi' }), 'Hindi must be in Devanagari').toBeNull();
    expect(cleanCare({ ...copy(), hinglish: [] })).toBeNull();
    expect(cleanCare({ ...copy(), where: ['garden'] })).toBeNull();
    expect(cleanCare({ ...copy(), propagation: { ...copy().propagation, methods: [] } })).toBeNull();
  });
});

describe('plantFromCare', () => {
  it('builds a plant the catalogue validator accepts, with an id from the botanical name', () => {
    const p = plantFromCare(VAN, SAMPLE_CARE)!;
    expect(p.id).toBe('ocimum-gratissimum');
    expect(p.english).toBe('Van tulsi (Clove basil)');
    expect(p.botanical).toBe('Ocimum gratissimum');
    expect(p.hindi).toBe('वन तुलसी');
    expect(p.toxicity.checked).toBe(false);
    expect(validatePlant(p)).toEqual([]);
    expect(getPlant(p.id), 'the sample must stay outside the bundled catalogue').toBeNull();
  });

  it('is null when the plant would fail the validator: a why under eight words, or no usable name', () => {
    const short = copy();
    short.soil.why = 'Roots need air.';
    expect(plantFromCare(VAN, short)).toBeNull();
    expect(plantFromCare({ botanical: '', common: '' }, SAMPLE_CARE)).toBeNull();
    expect(plantFromCare({ botanical: 'Ocimum gratissimum', common: ' ' }, SAMPLE_CARE)).toBeNull();
    expect(plantFromCare(VAN, null)).toBeNull();
  });

  it('makes ids from the botanical name, with marks and brackets taken out', () => {
    expect(photoPlantId("Dracaena trifasciata 'Laurentii'", 'Snake plant')).toBe('dracaena-trifasciata-laurentii');
    expect(photoPlantId('  ', 'Lucky bamboo (Sander’s dracaena)')).toBe('lucky-bamboo-sander-s-dracaena');
    expect(photoPlantId('×', '')).toBe('');
  });
});
