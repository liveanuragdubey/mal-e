// The Gemini adapter: the only caller of Google's Gemini API, over plain fetch (no SDK in the bundle).
// It uses the Interactions API, which Google's docs name the default since 2026 (generateContent is
// legacy): POST /v1beta/interactions with the photo inline, the system prompt, and a JSON schema the
// answer must follow. `store: false`, so Google keeps no interaction log of a neighbour's photo.
// Docs read 12 Dec 2026: interactions overview, structured output, thinking, troubleshooting, rate limits.
import { z } from 'zod';
import type { DiagnoseResult, IdentifyResult } from '../src/domain/types';
import type { AskClaude, AskInput, AskResult, Usage } from './claude';
import { MAX_TOKENS, type Effort } from './config';
import { systemFor, userTextFor } from './prompts';
import { CareWireSchema, DiagnoseSchema, IdentifyCareSchema, IdentifySchema, type CareWire } from './schemas';

export const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/interactions';
export const GEMINI_REVISION = '2026-05-20';
/** One try more after a busy answer, as Google's troubleshooting page advises (back off, then retry). */
export const RETRY_DELAY_MS = 1500;
const TIMEOUT_MS = 60_000;

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Gemini's thinking levels have no `max`; it maps to `xhigh`. */
export function thinkingLevel(effort: Effort): 'low' | 'medium' | 'high' | 'xhigh' {
  return effort === 'max' ? 'xhigh' : effort;
}

function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const s = z.toJSONSchema(schema) as Record<string, unknown>;
  delete s.$schema;
  return s;
}
const SCHEMAS = { identify: jsonSchema(IdentifySchema), diagnose: jsonSchema(DiagnoseSchema) };
/** Names and care guides in one answer: the question an identify photo is asked first. */
const IDENTIFY_CARE = jsonSchema(IdentifyCareSchema);

/**
 * The request body, built apart from the call so tests can read it. `care`: an identify photo is also
 * asked for a care guide for each plant outside the catalogue (owner, 12 Dec 2026: "AI can get us both
 * in one go"); false gives the plain question, which is what answers when the fuller one is refused.
 */
export function buildGeminiBody(input: AskInput, care = input.task === 'identify') {
  const full = care && input.task === 'identify';
  return {
    model: input.model,
    store: false,
    system_instruction: systemFor(input.task, full),
    input: [
      { type: 'image', data: input.image.data, mime_type: input.image.mediaType },
      { type: 'text', text: userTextFor(input.task, input.context) },
    ],
    response_format: { type: 'text', mime_type: 'application/json', schema: full ? IDENTIFY_CARE : SCHEMAS[input.task] },
    generation_config: { thinking_level: thinkingLevel(input.effort), max_output_tokens: MAX_TOKENS },
  };
}

/**
 * HTTP errors, most specific first. A 429 is either the per-minute rate (busy, try again soon) or the
 * free tier's daily allowance (quota; it resets at midnight Pacific time, 1:30 pm in India).
 */
export function classifyGemini(status: number, text: string): AskResult {
  if (status === 429) return /per ?day|perday|daily/i.test(text) ? { kind: 'quota' } : { kind: 'busy' };
  if (status === 408 || status === 500 || status === 503 || status === 504) return { kind: 'busy' };
  if (status === 401 || status === 403) return { kind: 'paused', reason: 'key' };
  if (status === 400 && /api[_ ]?key/i.test(text)) return { kind: 'paused', reason: 'key' };
  if (status === 402) return { kind: 'paused', reason: 'credits' };
  return { kind: 'failed' };
}

type Interaction = {
  status?: string;
  steps?: { type?: string; content?: { type?: string; text?: string }[] }[];
  usage?: { total_input_tokens?: number; total_output_tokens?: number; total_thought_tokens?: number };
};

function usageOf(u: Interaction['usage']): Usage {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return { input_tokens: n(u?.total_input_tokens), output_tokens: n(u?.total_output_tokens) + n(u?.total_thought_tokens) };
}

function outputText(i: Interaction): string {
  return (i.steps ?? [])
    .filter((s) => s.type === 'model_output')
    .flatMap((s) => s.content ?? [])
    .filter((c) => c.type === 'text' && typeof c.text === 'string')
    .map((c) => c.text)
    .join('');
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** An answer, and whether the plain question should be asked in its place (the fuller one was refused or cut). */
type Once = { answer: AskResult; plain?: boolean };

/** The care guides in a parsed answer that follow the wire shape; a malformed one is left out, never fatal. */
function guidesIn(parsed: unknown): CareWire[] {
  const list = (parsed as { care?: unknown } | null)?.care;
  if (!Array.isArray(list)) return [];
  return list.flatMap((g) => {
    const c = CareWireSchema.safeParse(g);
    return c.success ? [c.data] : [];
  });
}

export function createAskGemini(apiKey: string, fetchImpl: FetchLike, delayMs = RETRY_DELAY_MS): AskClaude {
  async function once(input: AskInput, care: boolean): Promise<Once> {
    let res: Response;
    try {
      res = await fetchImpl(GEMINI_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey, 'Api-Revision': GEMINI_REVISION },
        body: JSON.stringify(buildGeminiBody(input, care)),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return { answer: { kind: 'failed' } };
    }
    if (!res.ok) {
      const answer = classifyGemini(res.status, await res.text().catch(() => ''));
      // A 400 that is not about the key means the request itself was refused: with the care guides in
      // it, that is the bigger schema (Google rejects schemas past its size and nesting limits).
      return { answer, plain: care && res.status === 400 && answer.kind === 'failed' };
    }
    let body: Interaction;
    try {
      body = (await res.json()) as Interaction;
    } catch {
      return { answer: { kind: 'failed' } };
    }
    const usage = usageOf(body.usage);
    if (body.status === 'incomplete') return { answer: { kind: 'cut', usage }, plain: care };
    if (body.status !== 'completed') return { answer: { kind: 'failed', usage } };
    let parsed: unknown;
    try {
      parsed = JSON.parse(outputText(body));
    } catch {
      return { answer: { kind: 'failed', usage }, plain: care };
    }
    // The names are checked on their own, so a care guide with a fault never costs the answer.
    const check = (input.task === 'identify' ? IdentifySchema : DiagnoseSchema).safeParse(parsed);
    if (!check.success) return { answer: { kind: 'failed', usage }, plain: care };
    const result = check.data as IdentifyResult | DiagnoseResult;
    return { answer: care ? { kind: 'ok', result, usage, guides: guidesIn(parsed) } : { kind: 'ok', result, usage } };
  }

  /** One try more after a busy answer. */
  async function ask(input: AskInput, care: boolean): Promise<Once> {
    const first = await once(input, care);
    if (first.answer.kind !== 'busy') return first;
    await wait(delayMs);
    return once(input, care);
  }

  return async (input) => {
    const care = input.task === 'identify';
    const first = await ask(input, care);
    if (!first.plain) return first.answer;
    // The fuller question did not get through: ask the plain one, so the person still gets the name.
    const second = (await ask(input, false)).answer;
    return second.kind === 'ok' ? { ...second, lean: true } : second;
  };
}
