// Labelled sample answers for the demo and for pages with no Firebase adapter. They call nobody.
// Catalogue ids come from docs/catalogue-list.md.
import { SAMPLE_CARE } from '../catalog/core/aiGuideSample';
import type { DiagnoseResult, IdentifyResult } from '../domain/types';

/** The label every sample result screen carries. */
export const SAMPLE_LABEL = 'Sample result. Real answers start when photo credits are switched on.';

const NOT_YOURS = 'Sample answer, so it is not about your photo.';
const SAFETY = 'Wash hands after handling the soil, and keep the plant away from children and pets.';

export const IDENTIFY_SAMPLES: readonly IdentifyResult[] = [
  {
    isPlant: true,
    candidates: [
      { catalogId: 'money-plant', botanical: 'Epipremnum aureum', common: 'Money plant (Pothos)', confidence: 'high', why: 'Heart-shaped leaves with yellow streaks on a trailing stem.' },
      { catalogId: 'philodendron-heartleaf', botanical: 'Philodendron hederaceum', common: 'Heartleaf philodendron', confidence: 'low', why: 'Similar heart-shaped leaves, but thinner and without the streaks.' },
    ],
    note: `${NOT_YOURS} When you are unsure, photograph one leaf close up in daylight.`,
  },
  {
    isPlant: true,
    candidates: [
      { catalogId: 'tulsi', botanical: 'Ocimum tenuiflorum', common: 'Tulsi (Holy basil)', confidence: 'medium', why: 'Small toothed leaves in pairs with a purple tinge on the stem.' },
      { catalogId: 'sweet-basil', botanical: 'Ocimum basilicum', common: 'Sweet basil', confidence: 'low', why: 'Larger, smoother leaves would point to sweet basil instead.' },
      { catalogId: null, botanical: 'Ocimum gratissimum', common: 'Van tulsi (Clove basil)', confidence: 'low', why: 'Bigger, hairy leaves with a clove smell. It is not in the catalogue yet.', care: SAMPLE_CARE },
    ],
    note: `${NOT_YOURS} A photo of the flower spike would settle it.`,
  },
];

export const DIAGNOSE_SAMPLES: readonly DiagnoseResult[] = [
  {
    isPlant: true,
    issue: 'Overwatering',
    confidence: 'high',
    summary: `${NOT_YOURS} Yellow lower leaves and damp soil usually mean the roots are sitting wet.`,
    causes: ['Watering on a fixed day instead of when the top soil is dry', 'A pot with no drainage hole', 'Less light than the plant needs'],
    doNow: ['Stop watering until the top 3 cm of soil is dry', 'Empty the saucer under the pot', 'Move the pot to brighter light'],
    avoid: ['Fertiliser until new leaves appear', 'Repotting while the plant is stressed'],
    worryIf: 'The stem turns soft or black at the soil line.',
    safety: SAFETY,
  },
  {
    isPlant: true,
    issue: 'Mealybugs',
    confidence: 'medium',
    summary: `${NOT_YOURS} White cottony spots in the leaf joints are usually mealybugs.`,
    causes: ['Mealybugs carried in on a new plant', 'Dry, still air that suits them'],
    doNow: ['Keep the plant away from your other plants', 'Wipe the spots off with cotton dipped in soap water', 'Spray neem oil in the evening, once a week for three weeks'],
    avoid: ['Spraying in hot sun, which scorches wet leaves'],
    worryIf: 'The spots come back after three weeks of wiping.',
    safety: SAFETY,
  },
  {
    isPlant: true,
    issue: 'Sunburn',
    confidence: 'low',
    summary: `${NOT_YOURS} Pale or brown, papery patches on the side facing the sun often mean sunburn.`,
    causes: ['A move from shade to strong afternoon sun', 'May and June sun through glass'],
    doNow: ['Move the pot out of the afternoon sun, or put up a green net', 'Leave the burnt leaves on until new ones come'],
    avoid: ['Watering more to make up for it', 'Spraying the leaves in the middle of the day'],
    worryIf: 'New leaves burn too after a week in shade.',
    safety: SAFETY,
  },
];

/** A cheap, stable pick: the same photo size gives the same sample. */
export function pickIndex(n: number, size: number): number {
  let h = 2166136261;
  const s = String(n);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % size;
}

export function sampleFor(task: 'identify' | 'diagnose', seed: number): IdentifyResult | DiagnoseResult {
  const list: readonly (IdentifyResult | DiagnoseResult)[] = task === 'identify' ? IDENTIFY_SAMPLES : DIAGNOSE_SAMPLES;
  return list[pickIndex(seed, list.length)]!;
}
