// @vitest-environment node
// The Gemini adapter against a fake fetch: Google is never called.
import { describe, expect, it, vi } from 'vitest';
import type { AskInput } from './claude';
import { WIRE_CARE } from './care.fixture';
import { GEMINI_URL, buildGeminiBody, classifyGemini, createAskGemini, thinkingLevel } from './gemini';

const KEY = 'g-test-made-up-key-0001';
const IMAGE = 'QUJDRA'.repeat(40) + '==';
const INPUT: AskInput = { task: 'identify', image: { mediaType: 'image/jpeg', data: IMAGE }, model: 'gemini-4-hydrogen', effort: 'medium' };
const IDENTIFY = {
  isPlant: true,
  candidates: [{ catalogId: 'money-plant', botanical: 'Epipremnum aureum', common: 'Money plant', confidence: 'high', why: 'Heart leaves.' }],
  note: 'Looks like a money plant.',
};

function reply(status: number, body: unknown) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
}
function done(text: string, status = 'completed') {
  return reply(200, {
    id: 'int_1',
    status,
    steps: [
      { type: 'user_input', content: [{ type: 'text', text: 'Which plant is this?' }] },
      { type: 'model_output', status: 'done', content: [{ type: 'text', text }] },
    ],
    usage: { total_input_tokens: 900, total_output_tokens: 120, total_thought_tokens: 300 },
  });
}
function fakeFetch(...replies: Response[]) {
  return vi.fn(async (_url: string, _init?: RequestInit) => replies.shift() ?? reply(500, '{}'));
}

describe('gemini adapter', () => {
  it('sends the photo inline with the system prompt, the JSON schema, no storage and the key in a header', async () => {
    const f = fakeFetch(done(JSON.stringify(IDENTIFY)));
    await createAskGemini(KEY, f, 0)(INPUT);
    const [url, init] = f.mock.calls[0]!;
    expect(url).toBe(GEMINI_URL);
    expect((init!.headers as Record<string, string>)['x-goog-api-key']).toBe(KEY);
    expect(url).not.toContain(KEY);
    const body = JSON.parse(init!.body as string);
    expect(body.store).toBe(false);
    expect(body.model).toBe('gemini-4-hydrogen');
    expect(body.system_instruction).toContain('Catalogue');
    expect(body.input[0]).toEqual({ type: 'image', data: IMAGE, mime_type: 'image/jpeg' });
    expect(body.response_format.mime_type).toBe('application/json');
    expect(body.response_format.schema.required).toContain('candidates');
    expect(body.response_format.schema.$schema).toBeUndefined();
    expect(body.generation_config.thinking_level).toBe('medium');
  });

  it('a completed answer that fits the schema is ok, with input and output tokens counted', async () => {
    const r = await createAskGemini(KEY, fakeFetch(done(JSON.stringify(IDENTIFY))), 0)(INPUT);
    expect(r).toEqual({ kind: 'ok', result: IDENTIFY, usage: { input_tokens: 900, output_tokens: 420 }, guides: [] });
  });

  it('an answer that breaks the schema, or is not JSON, is failed; an incomplete one is cut', async () => {
    const D: AskInput = { ...INPUT, task: 'diagnose' };
    expect((await createAskGemini(KEY, fakeFetch(done('{"isPlant":"yes"}')), 0)(D)).kind).toBe('failed');
    expect((await createAskGemini(KEY, fakeFetch(done('not json')), 0)(D)).kind).toBe('failed');
    expect((await createAskGemini(KEY, fakeFetch(done('{"isPl', 'incomplete')), 0)(D)).kind).toBe('cut');
    expect((await createAskGemini(KEY, fakeFetch(done('', 'failed')), 0)(D)).kind).toBe('failed');
    // An identify photo that fails both questions (names with care, then names alone) is failed or cut too.
    expect((await createAskGemini(KEY, fakeFetch(done('not json'), done('not json')), 0)(INPUT)).kind).toBe('failed');
    expect((await createAskGemini(KEY, fakeFetch(done('{"isPl', 'incomplete'), done('{"isPl', 'incomplete')), 0)(INPUT)).kind).toBe('cut');
  });

  it('an identify photo is asked for names and care guides in one go; diagnose is not', () => {
    const full = buildGeminiBody(INPUT);
    expect(full.system_instruction).toContain('Care guides');
    expect(full.system_instruction).toContain('Catalogue');
    const schema = full.response_format.schema as { required: string[]; properties: Record<string, unknown> };
    expect(schema.required).toContain('care');
    // Google counts bounds and nesting against a schema: the care guide is flat and carries none.
    expect(JSON.stringify(schema)).not.toMatch(/minimum|maximum|minItems|maxItems|\$ref/);
    const plain = buildGeminiBody(INPUT, false);
    expect(plain.system_instruction).not.toContain('Care guides');
    expect((plain.response_format.schema as { properties: Record<string, unknown> }).properties.care).toBeUndefined();
    expect(buildGeminiBody({ ...INPUT, task: 'diagnose' }).system_instruction).not.toContain('Care guides');
  });

  it('care guides that follow the shape come back with the names; a malformed one is left out', async () => {
    const answer = { ...IDENTIFY, care: [WIRE_CARE, { ...WIRE_CARE, daysSummer: 'often' }, 'nonsense'] };
    const r = await createAskGemini(KEY, fakeFetch(done(JSON.stringify(answer))), 0)(INPUT);
    expect(r).toMatchObject({ kind: 'ok', result: IDENTIFY, guides: [WIRE_CARE] });
    expect((r as { lean?: boolean }).lean).toBeUndefined();
  });

  it('when Google refuses or cuts the fuller question, the plain one answers and the result says so', async () => {
    for (const first of [reply(400, { error: { status: 'INVALID_ARGUMENT', message: 'schema too complex' } }), done('{"isPl', 'incomplete'), done('not json')]) {
      const f = fakeFetch(first, done(JSON.stringify(IDENTIFY)));
      const r = await createAskGemini(KEY, f, 0)(INPUT);
      expect(r).toMatchObject({ kind: 'ok', result: IDENTIFY, lean: true });
      expect((r as { guides?: unknown }).guides).toBeUndefined();
      expect(f).toHaveBeenCalledTimes(2);
      const second = JSON.parse(f.mock.calls[1]![1]!.body as string);
      expect(second.response_format.schema.properties.care).toBeUndefined();
      expect(second.system_instruction).not.toContain('Care guides');
    }
  });

  it('a bad key, the daily allowance and a busy service are never asked the plain question', async () => {
    const key = fakeFetch(reply(400, { error: { message: 'API key not valid. Please pass a valid API key.' } }));
    expect((await createAskGemini(KEY, key, 0)(INPUT)).kind).toBe('paused');
    expect(key).toHaveBeenCalledTimes(1);
    const diag = fakeFetch(reply(400, { error: { message: 'bad schema' } }));
    expect((await createAskGemini(KEY, diag, 0)({ ...INPUT, task: 'diagnose' })).kind).toBe('failed');
    expect(diag).toHaveBeenCalledTimes(1);
  });

  it('a busy answer is tried once more; busy twice stays busy', async () => {
    const f = fakeFetch(reply(503, { error: { code: 503, status: 'UNAVAILABLE' } }), done(JSON.stringify(IDENTIFY)));
    expect((await createAskGemini(KEY, f, 0)(INPUT)).kind).toBe('ok');
    expect(f).toHaveBeenCalledTimes(2);
    const g = fakeFetch(reply(429, { error: { status: 'RESOURCE_EXHAUSTED', message: 'per minute' } }), reply(503, '{}'));
    expect((await createAskGemini(KEY, g, 0)(INPUT)).kind).toBe('busy');
    expect(g).toHaveBeenCalledTimes(2);
  });

  it('the daily free allowance is quota and is not retried', async () => {
    const body = { error: { code: 429, status: 'RESOURCE_EXHAUSTED', details: [{ violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } };
    const f = fakeFetch(reply(429, body));
    expect((await createAskGemini(KEY, f, 0)(INPUT)).kind).toBe('quota');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('maps the other errors: a bad key pauses, anything else fails, a dropped connection fails', async () => {
    expect(classifyGemini(400, '{"error":{"message":"API key not valid. Please pass a valid API key."}}')).toEqual({ kind: 'paused', reason: 'key' });
    expect(classifyGemini(403, '{}')).toEqual({ kind: 'paused', reason: 'key' });
    expect(classifyGemini(400, '{"error":{"message":"bad schema"}}')).toEqual({ kind: 'failed' });
    expect(classifyGemini(504, '')).toEqual({ kind: 'busy' });
    const dropped = vi.fn(async () => {
      throw new Error('ENOTFOUND');
    });
    expect((await createAskGemini(KEY, dropped, 0)(INPUT)).kind).toBe('failed');
  });

  it('effort max becomes thinking level xhigh; diagnose carries the owner note', () => {
    expect(thinkingLevel('max')).toBe('xhigh');
    const b = buildGeminiBody({ ...INPUT, task: 'diagnose', context: { note: 'Yellow lower leaves' } });
    expect(b.input[1]).toMatchObject({ type: 'text' });
    expect((b.input[1] as { text: string }).text).toContain('Yellow lower leaves');
    expect(b.response_format.schema.required).toContain('doNow');
  });
});
