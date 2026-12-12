// Zod schemas for the two answers the model must give. They mirror IdentifyResult and
// DiagnoseResult in src/domain/types.ts; the type checks at the bottom fail the build if
// the two drift apart. No length limits in the schemas (structured outputs supports few
// of them); `tidy` trims the list and the text instead. The descriptions travel in the JSON schema
// and tell the model what each field may hold.
import { z } from 'zod';
import type { DiagnoseResult, IdentifyResult } from '../src/domain/types';

const Confidence = z.enum(['high', 'medium', 'low']);

export const IdentifySchema = z.object({
  isPlant: z.boolean(),
  candidates: z.array(
    z.object({
      catalogId: z.string().nullable().describe('The id from the catalogue when the plant is in it, else null.'),
      botanical: z.string().describe('The botanical name only, for example "Murraya paniculata".'),
      common: z.string().describe('One short common name, at most six words, for example "Kamini (Orange jasmine)". The final name only: no alternatives, no reasoning.'),
      confidence: Confidence,
      why: z.string().describe('One short sentence about what is visible in the photo.'),
    }),
  ),
  note: z.string().describe('One or two short sentences for the person.'),
});

const Light = z.enum(['full-sun', 'part-sun', 'bright-indirect', 'low']);
const Tox = z.enum(['toxic', 'caution', 'no-known']);

/**
 * One catalogue record as the model writes it: flat, with short names and no numeric bounds. Google's
 * structured-output page (read 12 Dec 2026) says large or deeply nested schemas are refused with a 400,
 * and that nesting, bounds and long property names all add to the count. `careFromWire` (care.ts)
 * turns it into the catalogue's shape and holds every number to its range.
 */
export const CareWireSchema = z.object({
  plant: z.string().describe('The botanical name of the candidate this guide is for, copied exactly.'),
  hindi: z.string().describe('The Hindi name in Devanagari script. When the plant has no Hindi name of its own, its common name written in Devanagari.'),
  hinglish: z.array(z.string()).describe('The names people say in Hindi, typed in Roman letters, lower case. At least one.'),
  aliases: z.array(z.string()).describe('Other English or trade names, lower case. May be empty.'),
  group: z.enum(['foliage', 'flowering', 'edible', 'balcony', 'indoor']),
  kind: z.enum(['foliage', 'succulent', 'palm', 'fern', 'flowering-shrub', 'climber', 'seasonal', 'bulb', 'herb', 'vegetable', 'fruit', 'tree', 'sacred']),
  easy: z.number().describe('How easy it is for a beginner: 1 easy, 2 needs some care, 3 hard.'),
  where: z.array(z.enum(['indoor', 'balcony', 'terrace'])).describe('Every place it grows well in. At least one.'),
  lightNeed: Light,
  lightOk: z.array(Light),
  light: z.string(),
  lightWhy: z.string(),
  water: z.string(),
  waterWhy: z.string(),
  daysSummer: z.number().describe('Whole days between two waterings in summer, 1 to 45.'),
  daysMonsoon: z.number(),
  daysAutumn: z.number(),
  daysWinter: z.number(),
  overSigns: z.string(),
  underSigns: z.string(),
  soil: z.string(),
  soilWhy: z.string(),
  soilMix: z.string(),
  air: z.string(),
  airWhy: z.string(),
  feed: z.string(),
  feedWhy: z.string(),
  feedWeeks: z.number().describe('Weeks between two feeds; 0 when the plant needs no feeding.'),
  feedMonths: z.array(z.number()).describe('Months to feed in, as numbers 1 to 12.'),
  prune: z.string(),
  pruneWhy: z.string(),
  pruneMonths: z.array(z.number()),
  repot: z.string(),
  repotWhy: z.string(),
  repotMonths: z.number().describe('Months between two repottings, for example 12, 18, 24 or 36.'),
  grow: z.string(),
  growWhy: z.string(),
  growBy: z.array(z.enum(['cutting', 'seed', 'division', 'grafting', 'layering', 'offsets', 'bulb'])),
  support: z.string(),
  supportWhy: z.string(),
  pests: z.string(),
  chemical: z.boolean(),
  toxPets: Tox,
  toxKids: Tox,
  tox: z.string(),
  flowers: z.boolean(),
  fruits: z.boolean(),
  bloomMonths: z.array(z.number()),
  maturity: z.string(),
});
export type CareWire = z.infer<typeof CareWireSchema>;

/** The identify answer with a care guide for each candidate outside the catalogue (owner, 12 Dec 2026: "AI can get us both in one go"). */
export const IdentifyCareSchema = IdentifySchema.extend({
  care: z.array(CareWireSchema).describe('One care guide for each candidate whose catalogId is null. Empty when every candidate is in the catalogue.'),
});

export const DiagnoseSchema = z.object({
  isPlant: z.boolean(),
  issue: z.string().describe('A short name for the most likely problem, at most six words. The final name only.'),
  confidence: Confidence,
  summary: z.string(),
  causes: z.array(z.string()),
  doNow: z.array(z.string()),
  avoid: z.array(z.string()),
  worryIf: z.string(),
  safety: z.string(),
});

// Compile-time checks: each schema's output must be assignable both ways to the spine type.
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const identifyMatches: Same<z.infer<typeof IdentifySchema>, IdentifyResult> = true;
const diagnoseMatches: Same<z.infer<typeof DiagnoseSchema>, DiagnoseResult> = true;
void identifyMatches;
void diagnoseMatches;
