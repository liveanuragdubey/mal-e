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
import { DiagnoseSchema, IdentifySchema } from './schemas';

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

/** The request body, built apart from the call so tests can read it. */
export function buildGeminiBody(input: AskInput) {
  return {
    model: input.model,
    store: false,
    system_instruction: systemFor(input.task),
    input: [
      { type: 'image', data: input.image.data, mime_type: input.image.mediaType },
      { type: 'text', text: userTextFor(input.task, input.context) },
    ],
    response_format: { type: 'text', mime_type: 'application/json', schema: SCHEMAS[input.task] },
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

export function createAskGemini(apiKey: string, fetchImpl: FetchLike, delayMs = RETRY_DELAY_MS): AskClaude {
  async function once(input: AskInput): Promise<AskResult> {
    let res: Response;
    try {
      res = await fetchImpl(GEMINI_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey, 'Api-Revision': GEMINI_REVISION },
        body: JSON.stringify(buildGeminiBody(input)),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      return { kind: 'failed' };
    }
    if (!res.ok) return classifyGemini(res.status, await res.text().catch(() => ''));
    let body: Interaction;
    try {
      body = (await res.json()) as Interaction;
    } catch {
      return { kind: 'failed' };
    }
    const usage = usageOf(body.usage);
    if (body.status === 'incomplete') return { kind: 'cut', usage };
    if (body.status !== 'completed') return { kind: 'failed', usage };
    let parsed: unknown;
    try {
      parsed = JSON.parse(outputText(body));
    } catch {
      return { kind: 'failed', usage };
    }
    const check = (input.task === 'identify' ? IdentifySchema : DiagnoseSchema).safeParse(parsed);
    if (!check.success) return { kind: 'failed', usage };
    return { kind: 'ok', result: check.data as IdentifyResult | DiagnoseResult, usage };
  }

  return async (input) => {
    const first = await once(input);
    if (first.kind !== 'busy') return first;
    await wait(delayMs);
    return once(input);
  };
}
