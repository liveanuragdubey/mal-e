// Labelled sample answers, used while no ANTHROPIC_API_KEY is set. They call nobody.
import type { DiagnoseResult, IdentifyResult } from '../src/domain/types';

const LABEL = 'Sample answer: photo help is not switched on yet, so this is not about your photo.';

export const IDENTIFY_SAMPLES: readonly IdentifyResult[] = [
  {
    isPlant: true,
    candidates: [
      { catalogId: 'money-plant', botanical: 'Epipremnum aureum', common: 'Money plant (Pothos)', confidence: 'high', why: 'Heart-shaped leaves with yellow streaks on a trailing stem.' },
      { catalogId: 'philodendron-heartleaf', botanical: 'Philodendron hederaceum', common: 'Heartleaf philodendron', confidence: 'low', why: 'Similar heart-shaped leaves, but thinner and without the streaks.' },
    ],
    note: `${LABEL} When you are unsure, photograph one leaf close up in daylight.`,
  },
  {
    isPlant: true,
    candidates: [
      { catalogId: 'tulsi', botanical: 'Ocimum tenuiflorum', common: 'Tulsi (Holy basil)', confidence: 'medium', why: 'Small toothed leaves in pairs with a purple tinge on the stem.' },
      { catalogId: 'sweet-basil', botanical: 'Ocimum basilicum', common: 'Sweet basil', confidence: 'low', why: 'Larger, smoother leaves would point to sweet basil instead.' },
    ],
    note: `${LABEL} A photo of the flower spike would settle it.`,
  },
];

export const DIAGNOSE_SAMPLES: readonly DiagnoseResult[] = [
  {
    isPlant: true,
    issue: 'Overwatering',
    confidence: 'medium',
    summary: `${LABEL} Yellow lower leaves and damp soil usually mean the roots are sitting wet.`,
    causes: ['Watering on a fixed day instead of when the top soil is dry', 'A pot with no drainage hole', 'Less light than the plant needs'],
    doNow: ['Stop watering until the top 3 cm of soil is dry', 'Empty the saucer under the pot', 'Move the pot to brighter light'],
    avoid: ['Fertiliser until new leaves appear', 'Repotting while the plant is stressed'],
    worryIf: 'The stem turns soft or black at the soil line: take a leaf and a photo of the roots to a nursery.',
    safety: 'Wash hands after handling the soil, and keep the plant away from children and pets.',
  },
  {
    isPlant: true,
    issue: 'Mealybugs',
    confidence: 'medium',
    summary: `${LABEL} White cottony spots in the leaf joints are usually mealybugs.`,
    causes: ['Mealybugs carried in on a new plant', 'Dry, still air that suits them'],
    doNow: ['Keep the plant away from your other plants', 'Wipe the spots off with cotton dipped in soap water', 'Spray neem oil in the evening, once a week for three weeks'],
    avoid: ['Spraying in hot sun, which scorches wet leaves'],
    worryIf: 'The spots come back after three weeks of wiping: take a leaf to a nursery and ask about an insecticidal soap.',
    safety: 'Wash hands after handling the soil, and keep the plant away from children and pets.',
  },
];

/** A cheap, stable pick: the same photo length gives the same sample. */
export function pickIndex(n: number, size: number): number {
  let h = 2166136261;
  const s = String(n);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) % size;
}

export function sampleFor(task: 'identify', imageLength: number): IdentifyResult;
export function sampleFor(task: 'diagnose', imageLength: number): DiagnoseResult;
export function sampleFor(task: 'identify' | 'diagnose', imageLength: number): IdentifyResult | DiagnoseResult;
export function sampleFor(task: 'identify' | 'diagnose', imageLength: number): IdentifyResult | DiagnoseResult {
  const list = task === 'identify' ? IDENTIFY_SAMPLES : DIAGNOSE_SAMPLES;
  return list[pickIndex(imageLength, list.length)]!;
}
