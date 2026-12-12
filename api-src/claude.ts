// The only file that imports @anthropic-ai/sdk, and the only caller of the Claude API.
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type { DiagnoseResult, IdentifyResult } from '../src/domain/types';
import { FALLBACK_BETA, FALLBACK_MODELS, MAX_TOKENS, type Effort } from './config';
import { systemFor, userTextFor, type Task, type VisionContext } from './prompts';
import { DiagnoseSchema, IdentifySchema, type CareWire } from './schemas';

export type VisionImage = { mediaType: 'image/jpeg' | 'image/png' | 'image/webp'; data: string };
export type Usage = { input_tokens: number; output_tokens: number };

export type AskInput = {
  task: Task;
  image: VisionImage;
  context?: VisionContext;
  model: string;
  effort: Effort;
};

export type AskResult =
  // guides: the care guides an identify answer carried, as the model wrote them (tidy.ts pairs each with
  // its candidate). lean: the fuller question was refused or cut, so this answer came from the plain one.
  | { kind: 'ok'; result: IdentifyResult | DiagnoseResult; usage: Usage; guides?: CareWire[]; lean?: boolean }
  | { kind: 'refused'; category: string | null; usage?: Usage }
  | { kind: 'cut'; usage?: Usage }
  | { kind: 'paused'; reason: 'credits' | 'key' }
  | { kind: 'busy' }   // the service is overloaded or rate-limited for a moment
  | { kind: 'quota' }  // the service's daily allowance (Gemini's free tier) is used up
  | { kind: 'failed'; usage?: Usage };

export type AskClaude = (input: AskInput) => Promise<AskResult>;

/** The slice of the SDK client this file uses, so tests can pass a fake one. */
export type ParseClient = { beta: { messages: { parse: Anthropic['beta']['messages']['parse'] } } };

/** Server-side fallbacks only for the Opus and Sonnet ids; Haiku has none. */
export function usesFallbacks(model: string): boolean {
  return FALLBACK_MODELS.includes(model);
}

/**
 * The zod output format, made lenient: the SDK parses eagerly when the reply arrives and
 * throws on text that does not match, which would hide a refusal or a cut-off reply behind a
 * parse error. Here a mismatch becomes `parsed_output: null`, and stop_reason is read first.
 */
function lenientFormat<T>(schema: Parameters<typeof betaZodOutputFormat>[0]) {
  const strict = betaZodOutputFormat(schema);
  return {
    ...strict,
    parse(content: string): T | null {
      try {
        return strict.parse(content) as T;
      } catch {
        return null;
      }
    },
  };
}

/** The request body, built apart from the call so tests can read it. */
export function buildParams(input: AskInput) {
  const format =
    input.task === 'identify' ? lenientFormat<IdentifyResult>(IdentifySchema) : lenientFormat<DiagnoseResult>(DiagnoseSchema);
  return {
    model: input.model,
    max_tokens: MAX_TOKENS,
    system: systemFor(input.task),
    messages: [
      {
        role: 'user' as const,
        content: [
          { type: 'image' as const, source: { type: 'base64' as const, media_type: input.image.mediaType, data: input.image.data } },
          { type: 'text' as const, text: userTextFor(input.task, input.context) },
        ],
      },
    ],
    // No temperature, top_p or thinking: thinking is always on for claude-opus-5-5 and its
    // tokens count toward max_tokens, which is why the ceiling is 16,000.
    output_config: { effort: input.effort, format },
    ...(usesFallbacks(input.model) ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const } : {}),
  };
}

/** Errors, most specific first. The SDK already retries overloads and network errors twice. */
export function classifyError(e: unknown): AskResult {
  if (e instanceof Anthropic.APIError) {
    if (e.type === 'billing_error' || e.status === 402) return { kind: 'paused', reason: 'credits' };
    if (e.type === 'authentication_error' || e.type === 'permission_error' || e.status === 401 || e.status === 403) {
      return { kind: 'paused', reason: 'key' };
    }
    if (e.type === 'rate_limit_error' || e.type === 'overloaded_error' || e.status === 429 || e.status === 529) return { kind: 'busy' };
  }
  return { kind: 'failed' };
}

function usageOf(u: { input_tokens?: number | null; output_tokens?: number | null } | null | undefined): Usage {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return { input_tokens: n(u?.input_tokens), output_tokens: n(u?.output_tokens) };
}

export function createAskClaude(apiKey: string, client?: ParseClient): AskClaude {
  let c: ParseClient | undefined = client;
  return async (input) => {
    c ??= new Anthropic({ apiKey });
    let msg;
    try {
      msg = await c.beta.messages.parse(buildParams(input));
    } catch (e) {
      return classifyError(e);
    }
    const usage = usageOf(msg.usage);
    // stop_reason before content: a refusal or a cut-off reply is never parsed or retried.
    if (msg.stop_reason === 'refusal') return { kind: 'refused', category: msg.stop_details?.category ?? null, usage };
    if (msg.stop_reason === 'max_tokens') return { kind: 'cut', usage };
    const parsed = msg.parsed_output as IdentifyResult | DiagnoseResult | null;
    if (parsed == null) return { kind: 'failed', usage };
    return { kind: 'ok', result: parsed, usage };
  };
}
