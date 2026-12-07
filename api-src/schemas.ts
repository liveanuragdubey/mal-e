// Zod schemas for the two answers the model must give. They mirror IdentifyResult and
// DiagnoseResult in src/domain/types.ts; the type checks at the bottom fail the build if
// the two drift apart. No length limits in the schemas (structured outputs supports few
// of them); the handler trims the candidate list to three instead.
import { z } from 'zod';
import type { DiagnoseResult, IdentifyResult } from '../src/domain/types';

const Confidence = z.enum(['high', 'medium', 'low']);

export const IdentifySchema = z.object({
  isPlant: z.boolean(),
  candidates: z.array(
    z.object({
      catalogId: z.string().nullable(),
      botanical: z.string(),
      common: z.string(),
      confidence: Confidence,
      why: z.string(),
    }),
  ),
  note: z.string(),
});

export const DiagnoseSchema = z.object({
  isPlant: z.boolean(),
  issue: z.string(),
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
