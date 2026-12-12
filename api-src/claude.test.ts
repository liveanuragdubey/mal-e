// @vitest-environment node
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import { buildParams, classifyError, createAskClaude, usesFallbacks, type AskInput, type ParseClient } from './claude';
import { IDENTIFY_SYSTEM, DIAGNOSE_SYSTEM, userTextFor } from './prompts';

const IMAGE = 'QUJDRA'.repeat(10);
const input = (over: Partial<AskInput> = {}): AskInput => ({
  task: 'identify',
  image: { mediaType: 'image/jpeg', data: IMAGE },
  model: 'claude-opus-5-5',
  effort: 'medium',
  ...over,
});

/** A fake client: records the params, answers with the given message or throws the given error. */
function fakeClient(reply: object | (() => never)) {
  const parse = vi.fn(async (params: unknown) => {
    void params;
    if (typeof reply === 'function') reply();
    return reply;
  });
  return { client: { beta: { messages: { parse } } } as unknown as ParseClient, parse };
}

const usage = { input_tokens: 3000, output_tokens: 700 };
const identifyResult = { isPlant: true, candidates: [], note: 'No idea.' };

type ApiErr = InstanceType<typeof Anthropic.APIError>;

function apiError(status: number, type: string): ApiErr {
  return Anthropic.APIError.generate(status, { type: 'error', error: { type, message: 'made-up' } }, 'made-up', new Headers());
}

describe('the request', () => {
  it('uses messages.parse with a Zod format, max_tokens 16000, the effort and no sampling or thinking fields', () => {
    const p = buildParams(input({ effort: 'high' }));
    expect(p.max_tokens).toBe(16000);
    expect(p.model).toBe('claude-opus-5-5');
    expect(p.output_config.effort).toBe('high');
    expect(p.output_config.format.type).toBe('json_schema');
    expect(typeof p.output_config.format.parse).toBe('function');
    expect(p).not.toHaveProperty('temperature');
    expect(p).not.toHaveProperty('top_p');
    expect(p).not.toHaveProperty('top_k');
    expect(p).not.toHaveProperty('thinking');
    expect(p.system).toBe(IDENTIFY_SYSTEM);
    const content = p.messages[0]!.content;
    expect(content[0]).toEqual({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: IMAGE } });
    expect(content[1]).toEqual({ type: 'text', text: userTextFor('identify', undefined) });
  });

  it('the identify schema is the IdentifyResult shape; diagnose uses its own prompt and schema', () => {
    const id = buildParams(input()).output_config.format.schema as { properties: Record<string, unknown> };
    expect(Object.keys(id.properties).sort()).toEqual(['candidates', 'isPlant', 'note']);
    const dp = buildParams(input({ task: 'diagnose', context: { plantName: 'Rose', note: 'Black spots' } }));
    expect(dp.system).toBe(DIAGNOSE_SYSTEM);
    const ds = dp.output_config.format.schema as { properties: Record<string, unknown> };
    expect(Object.keys(ds.properties).sort()).toEqual(['avoid', 'causes', 'confidence', 'doNow', 'isPlant', 'issue', 'safety', 'summary', 'worryIf']);
    expect(dp.messages[0]!.content[1]).toMatchObject({ type: 'text' });
    expect(JSON.stringify(dp.messages[0]!.content[1])).toContain('Black spots');
  });

  it('sends fallbacks "default" with the 2026-07-01 beta for Opus and Sonnet only', () => {
    for (const model of ['claude-opus-5-5', 'claude-sonnet-5-5']) {
      const p = buildParams(input({ model })) as Record<string, unknown>;
      expect(p.fallbacks).toBe('default');
      expect(p.betas).toEqual(['server-side-fallback-2026-07-01']);
      expect(usesFallbacks(model)).toBe(true);
    }
    for (const model of ['claude-haiku-5-5', 'some-other-model']) {
      const p = buildParams(input({ model })) as Record<string, unknown>;
      expect(p).not.toHaveProperty('fallbacks');
      expect(p).not.toHaveProperty('betas');
    }
  });

  it('the parse call gets those params, once', async () => {
    const { client, parse } = fakeClient({ stop_reason: 'end_turn', usage, parsed_output: identifyResult, content: [] });
    const ask = createAskClaude('sk-made-up', client);
    const r = await ask(input({ model: 'claude-haiku-5-5' }));
    expect(r).toEqual({ kind: 'ok', result: identifyResult, usage });
    expect(parse).toHaveBeenCalledTimes(1);
    expect(parse.mock.calls[0]![0]).toMatchObject({ model: 'claude-haiku-5-5', max_tokens: 16000 });
  });

  it('the lenient format gives null for text that does not match, and the value for text that does', () => {
    const f = buildParams(input()).output_config.format;
    expect(f.parse('{"isPlant": true}')).toBeNull();
    expect(f.parse('{"isPlant": tr')).toBeNull();
    expect(f.parse(JSON.stringify(identifyResult))).toEqual(identifyResult);
  });
});

describe('the answer', () => {
  it('stop_reason refusal gives refused with the category, without reading content', async () => {
    const { client } = fakeClient({ stop_reason: 'refusal', stop_details: { type: 'refusal', category: 'bio' }, usage, parsed_output: identifyResult, content: [] });
    expect(await createAskClaude('k', client)(input())).toEqual({ kind: 'refused', category: 'bio', usage });
  });

  it('stop_reason max_tokens gives cut, and parse is not called again', async () => {
    const { client, parse } = fakeClient({ stop_reason: 'max_tokens', usage, parsed_output: identifyResult, content: [] });
    expect(await createAskClaude('k', client)(input())).toEqual({ kind: 'cut', usage });
    expect(parse).toHaveBeenCalledTimes(1);
  });

  it('a null parsed_output gives failed', async () => {
    const { client } = fakeClient({ stop_reason: 'end_turn', usage, parsed_output: null, content: [] });
    expect((await createAskClaude('k', client)(input())).kind).toBe('failed');
  });

  it('a billing error pauses for credits; an authentication or permission error pauses for the key', async () => {
    const cases: [ApiErr, string][] = [
      [apiError(402, 'billing_error'), 'credits'],
      [apiError(401, 'authentication_error'), 'key'],
      [apiError(403, 'permission_error'), 'key'],
    ];
    for (const [err, reason] of cases) {
      const { client, parse } = fakeClient(() => { throw err; });
      expect(await createAskClaude('k', client)(input())).toEqual({ kind: 'paused', reason });
      expect(parse).toHaveBeenCalledTimes(1);
    }
  });

  it('an overload or a rate limit gives busy, after the SDK retries', async () => {
    for (const err of [apiError(529, 'overloaded_error'), apiError(429, 'rate_limit_error')]) {
      const { client, parse } = fakeClient(() => { throw err; });
      expect(classifyError(err)).toEqual({ kind: 'busy' });
      expect(await createAskClaude('k', client)(input())).toEqual({ kind: 'busy' });
      expect(parse).toHaveBeenCalledTimes(1);
    }
  });

  it('other errors give failed, with no retry of our own', async () => {
    for (const err of [apiError(400, 'invalid_request_error'), new Error('boom')]) {
      const { client, parse } = fakeClient(() => { throw err; });
      expect(classifyError(err)).toEqual({ kind: 'failed' });
      expect(await createAskClaude('k', client)(input())).toEqual({ kind: 'failed' });
      expect(parse).toHaveBeenCalledTimes(1);
    }
  });
});

describe('source rules', () => {
  const dir = join(process.cwd(), 'api-src');
  const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));

  it('claude.ts is the only file that imports @anthropic-ai/sdk', () => {
    const importers = files.filter((f) => /from\s+['"]@anthropic-ai\/sdk/.test(readFileSync(join(dir, f), 'utf8')));
    expect(importers).toEqual(['claude.ts']);
  });

  it('claude.ts calls messages.parse with max_tokens 16000 and no retry loop', () => {
    const src = readFileSync(join(dir, 'claude.ts'), 'utf8').replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '');
    expect(src).toMatch(/messages\.parse\(/);
    expect(src).toMatch(/MAX_TOKENS/);
    expect(src).not.toMatch(/\bwhile\s*\(|\bfor\s*\(/);
    expect(src).not.toMatch(/temperature|top_p|top_k|thinking:/);
  });

  // The two entry files log one JSON line each (vision.ts; feedback.ts since wave 25, as its brief asks).
  it('no file logs with console except the entry files vision.ts and feedback.ts', () => {
    const loggers = files.filter((f) => /console\./.test(readFileSync(join(dir, f), 'utf8')));
    expect(loggers).toEqual(['feedback.ts', 'vision.ts']);
  });
});
