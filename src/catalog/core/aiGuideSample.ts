// A sample of the record Photo help's answer carries for a plant outside the catalogue: the demo's answer
// and the tests use it. Sample data only.
import type { CareGuide } from '../../domain/types';

/** Van tulsi (Clove basil, Ocimum gratissimum): a plant outside the catalogue. */
export const SAMPLE_CARE: CareGuide = {
  hindi: 'वन तुलसी',
  hinglish: ['van tulsi', 'ram tulsi'],
  aliases: ['clove basil', 'african basil'],
  group: 'edible',
  kind: 'herb',
  easy: 1,
  where: ['balcony', 'terrace'],
  light: {
    text: 'Give it four to six hours of direct sun. A south or west balcony suits it well.',
    why: 'Basils grow thin and lose their smell when they sit in shade.',
    need: 'full-sun',
    ok: ['full-sun', 'part-sun'],
  },
  water: {
    text: 'Water when the top 2 cm of soil feels dry, and pour until it runs out of the hole.',
    why: 'The roots like steady moisture but rot quickly in soil that stays wet.',
    everyDays: { summer: 1, monsoon: 3, autumn: 2, winter: 4 },
    overSigns: 'Lower leaves turn yellow and the stem goes soft near the soil.',
    underSigns: 'Leaves droop by afternoon and the tips turn crisp.',
  },
  soil: {
    text: 'Use a loose mix that drains fast, in a pot with a clear drainage hole.',
    why: 'Loose soil lets air reach the roots between two waterings.',
    mix: '2 parts garden soil, 1 part cocopeat, 1 part compost',
  },
  aeration: {
    text: 'Loosen the top 2 cm of soil with a stick once a month.',
    why: 'A hard crust on top keeps water and air away from the roots.',
  },
  fertiliser: {
    text: 'Add a handful of vermicompost to the top soil and water it in.',
    why: 'A plant that is cut often needs steady food to grow new leaves.',
    everyWeeks: 4,
    months: [3, 4, 5, 6, 7, 8, 9, 10],
  },
  pruning: {
    text: 'Pinch the growing tips and remove flower spikes as they appear.',
    why: 'Pinching makes the plant branch out and stay leafy for much longer.',
    months: [3, 4, 5, 6, 7, 8, 9],
  },
  repotting: {
    text: 'Move it to a pot 5 cm wider when roots show at the drainage hole.',
    why: 'A crowded root ball dries out within hours in the summer heat.',
    everyMonths: 12,
  },
  propagation: {
    text: 'Sow the seeds in spring, or root a 10 cm tip cutting in water.',
    why: 'Both ways give a young plant within a month in warm weather.',
    methods: ['seed', 'cutting'],
  },
  support: {
    text: 'It stands on its own. Stake a tall stem only in a windy spot.',
    why: 'The woody stem holds the plant up once it is a few months old.',
  },
  pests: { text: 'Aphids and whiteflies gather on new growth. Wash them off with water, then spray neem oil in the evening.', chemical: false },
  toxicity: { pets: 'caution', children: 'no-known', text: 'The strong oils can upset a cat or a dog that chews a lot of it.' },
  maturity: { flowers: true, fruits: false, bloomMonths: [8, 9, 10, 11], note: 'Flower spikes come from the third month.' },
};
