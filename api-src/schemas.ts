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
