// @vitest-environment node
import type { IdentifyResult } from '../src/domain/types';
import { TOX_TEXT } from '../src/catalog/core/aiGuide';
import { WIRE_CARE } from './care.fixture';
import { CATALOG_IDS } from './prompts';
import { describe, expect, it, vi } from 'vitest';
import { VISION_MODEL_DEFAULT } from '../src/config/app';
import type { AskClaude, AskResult } from './claude';
import type { VisionEnv } from './config';
import { handle, type Deps, type LogLine } from './handle';

const KEY = 'sk-test-made-up-key-0001';
const NOW = Date.UTC(2026, 11, 7, 6, 0, 0);
const DAY = Math.floor(NOW / 86_400_000);
const IMAGE = 'QUJDRA'.repeat(40) + '==';   // made-up base64, never a real photo

function token(payload: object): string {
  const b = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  return `${b({ alg: 'RS256' })}.${b(payload)}.c2lnbmF0dXJl`;
}
const TOKEN = token({ user_id: 'uidAsha01', sub: 'uidAsha01', name: 'Asha Verma' });

type Call = { url: string; init?: RequestInit };

/** A fake Firestore: meter documents by name, and a list of replies for commit calls. */
function firestore(opts: { user?: number | null; all?: number | null; readStatus?: number; commits?: (number | { status: number; body: object })[] }) {
  const calls: Call[] = [];
  const commits = [...(opts.commits ?? [200])];
  const fetch = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    if (url.endsWith(':commit')) {
      const c = commits.shift() ?? 200;
      const status = typeof c === 'number' ? c : c.status;
      const body = typeof c === 'number' ? {} : c.body;
      return new Response(JSON.stringify(body), { status });
    }
    if (url.includes('api.anthropic.com')) throw new Error('Claude called over fetch');
    if (opts.readStatus) return new Response('{}', { status: opts.readStatus });
    const count = url.includes('/meters/_all/') ? opts.all : opts.user;
    if (count == null) return new Response('{}', { status: 404 });
    return new Response(JSON.stringify({ fields: { count: { integerValue: String(count) } }, updateTime: '2026-12-07T06:00:00.000000Z' }), { status: 200 });
  });
  return { fetch, calls };
}

function make(env: VisionEnv, fs = firestore({}), answer: AskResult = okIdentify()) {
  const logs: LogLine[] = [];
  const askClaude = vi.fn<AskClaude>(async () => answer);
  const deps: Deps = { env, fetch: fs.fetch, now: () => NOW, log: (l) => logs.push(l), askClaude };
  return { deps, logs, askClaude, fs };
}

function okIdentify(): AskResult {
  return {
    kind: 'ok',
    result: {
      isPlant: true,
      candidates: [
        { catalogId: 'money-plant', botanical: 'Epipremnum aureum', common: 'Money plant', confidence: 'high', why: 'Streaked heart leaves.' },
        { catalogId: 'not-a-real-id', botanical: 'X', common: 'Y', confidence: 'low', why: 'z' },
        { catalogId: null, botanical: 'A', common: 'B', confidence: 'low', why: 'c' },
        { catalogId: 'snake-plant', botanical: 'D', common: 'E', confidence: 'low', why: 'f' },
      ],
      note: 'Looks like a money plant.',
    },
    usage: { input_tokens: 4100, output_tokens: 900 },
  };
}

function post(body: unknown, auth: string | null = TOKEN): Request {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (auth) headers.Authorization = `Bearer ${auth}`;
  return new Request('http://x/api/vision', { method: 'POST', headers, body: typeof body === 'string' ? body : JSON.stringify(body) });
}
const identify = (extra: object = {}) => ({ task: 'identify', image: { mediaType: 'image/jpeg', data: IMAGE }, ...extra });
const diagnose = () => ({ task: 'diagnose', image: { mediaType: 'image/jpeg', data: IMAGE }, context: { plantName: 'Tulsi', city: 'Pune', season: 'winter', note: 'Leaves curling.' } });

const LIVE: VisionEnv = { ANTHROPIC_API_KEY: KEY, FIREBASE_PROJECT_ID: 'demo-mal-e' };

function noSecrets(text: string) {
  expect(text).not.toContain(KEY);
  expect(text).not.toContain(IMAGE.slice(0, 40));
  expect(text).not.toContain(TOKEN);
}

describe('sample mode (no ANTHROPIC_API_KEY)', () => {
  it('answers identify and diagnose from samples and calls nobody', async () => {
    for (const body of [identify(), diagnose()]) {
      const { deps, askClaude, fs } = make({});
      const res = await handle(post(body, null), deps);
      expect(res.status).toBe(200);
      const j = await res.json();
      expect(j.mode).toBe('sample');
      expect(j.task).toBe(body.task);
      expect(j.result.isPlant).toBe(true);
      expect(fs.fetch).not.toHaveBeenCalled();
      expect(askClaude).not.toHaveBeenCalled();
    }
  });

  it('GET answers { ok: true, mode: "sample" }', async () => {
    const { deps, fs } = make({});
    const res = await handle(new Request('http://x/api/vision'), deps);
    expect(await res.json()).toEqual({ ok: true, mode: 'sample' });
    expect(fs.fetch).not.toHaveBeenCalled();
  });

  it('GET with a key answers mode "live"; other methods get 405', async () => {
    const { deps } = make(LIVE);
    expect(await (await handle(new Request('http://x/api/vision'), deps)).json()).toEqual({ ok: true, mode: 'live' });
    expect((await handle(new Request('http://x/api/vision', { method: 'PUT', body: '{}' }), deps)).status).toBe(405);
  });
});

describe('input checks', () => {
  it('an image over 1,500,000 base64 characters gets 413 before anything else', async () => {
    const big = 'A'.repeat(1_500_001);
    for (const env of [{}, LIVE]) {
      const { deps, askClaude, fs } = make(env);
      const res = await handle(post({ task: 'nonsense', image: { mediaType: 'image/gif', data: big } }, null), deps);
      expect(res.status).toBe(413);
      expect(fs.fetch).not.toHaveBeenCalled();
      expect(askClaude).not.toHaveBeenCalled();
    }
  });

  it('malformed bodies get 400', async () => {
    const bad = [
      'not json',
      { task: 'other', image: { mediaType: 'image/jpeg', data: IMAGE } },
      { task: 'identify', image: { mediaType: 'image/gif', data: IMAGE } },
      { task: 'identify', image: { mediaType: 'image/jpeg', data: '' } },
      { task: 'identify', image: { mediaType: 'image/jpeg', data: 'not base64!' } },
      { task: 'identify' },
      identify({ context: 'text' }),
      identify({ context: { note: 42 } }),
    ];
    for (const b of bad) {
      const { deps } = make(LIVE);
      expect((await handle(post(b), deps)).status).toBe(400);
    }
  });
});

describe('live mode: access and meters', () => {
  it('no token gets 401 and nobody is called', async () => {
    const { deps, askClaude, fs } = make(LIVE);
    const res = await handle(post(identify(), null), deps);
    expect(res.status).toBe(401);
    expect(fs.fetch).not.toHaveBeenCalled();
    expect(askClaude).not.toHaveBeenCalled();
  });

  it('a token with no uid gets 401', async () => {
    const { deps } = make(LIVE);
    expect((await handle(post(identify(), 'abc.def.ghi'), deps)).status).toBe(401);
    expect((await handle(post(identify(), token({ email_verified: true })), deps)).status).toBe(401);
  });

  it('a meter read answered 403 gets 403; one answered 401 gets 401', async () => {
    for (const s of [403, 401]) {
      const fs = firestore({ readStatus: s });
      const { deps, askClaude } = make(LIVE, fs);
      const res = await handle(post(identify()), deps);
      expect(res.status).toBe(s);
      expect(askClaude).not.toHaveBeenCalled();
      expect(fs.calls.some((c) => c.url.includes('anthropic'))).toBe(false);
    }
  });

  it('reads both meters with the caller token at the right paths', async () => {
    const fs = firestore({ user: 2, all: 10 });
    const { deps } = make(LIVE, fs);
    await handle(post(identify()), deps);
    const base = 'https://firestore.googleapis.com/v1/projects/demo-mal-e/databases/(default)/documents';
    expect(fs.calls[0]!.url).toBe(`${base}/meters/uidAsha01/days/${DAY}`);
    expect(fs.calls[1]!.url).toBe(`${base}/meters/_all/days/${DAY}`);
    expect(fs.calls[2]!.url).toBe(`${base}:commit`);
    for (const c of fs.calls) expect(new Headers(c.init?.headers).get('Authorization')).toBe(`Bearer ${TOKEN}`);
  });

  it('a user count of 8 gets 429 scope "user"; an app count of 60 gets 429 scope "all"', async () => {
    for (const [user, all, scope] of [[8, 3, 'user'], [2, 60, 'all']] as const) {
      const fs = firestore({ user, all });
      const { deps, askClaude } = make(LIVE, fs);
      const res = await handle(post(identify()), deps);
      expect(res.status).toBe(429);
      expect(await res.json()).toEqual({ error: 'limit', scope });
      expect(askClaude).not.toHaveBeenCalled();
      expect(fs.calls.some((c) => c.url.endsWith(':commit'))).toBe(false);
      expect(fs.calls.some((c) => c.url.includes('api.anthropic.com'))).toBe(false);
    }
  });

  it('commits both +1 steps with preconditions: exists false for a new document, updateTime otherwise', async () => {
    const fs = firestore({ user: null, all: 41 });
    const { deps } = make(LIVE, fs);
    const res = await handle(post(identify()), deps);
    expect(res.status).toBe(200);
    const commit = fs.calls.find((c) => c.url.endsWith(':commit'))!;
    const body = JSON.parse(String(commit.init?.body));
    expect(body.writes).toHaveLength(2);
    expect(body.writes[0].update.name).toBe(`projects/demo-mal-e/databases/(default)/documents/meters/uidAsha01/days/${DAY}`);
    expect(body.writes[0].update.fields).toEqual({ count: { integerValue: '1' } });
    expect(body.writes[0].currentDocument).toEqual({ exists: false });
    expect(body.writes[1].update.fields).toEqual({ count: { integerValue: '42' } });
    expect(body.writes[1].currentDocument).toEqual({ updateTime: '2026-12-07T06:00:00.000000Z' });
    expect((await res.json()).remaining).toEqual({ user: 7, all: 18 });
  });

  it('a failed precondition reads again and retries twice at most, then 429 scope "all"', async () => {
    const conflict = { status: 400, body: { error: { status: 'FAILED_PRECONDITION' } } };
    const fs = firestore({ user: 1, all: 1, commits: [conflict, 409, conflict] });
    const { deps, askClaude } = make(LIVE, fs);
    const res = await handle(post(identify()), deps);
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'limit', scope: 'all' });
    expect(fs.calls.filter((c) => c.url.endsWith(':commit'))).toHaveLength(3);
    expect(askClaude).not.toHaveBeenCalled();
  });

  it('a retry that succeeds goes on to Claude', async () => {
    const fs = firestore({ user: 1, all: 1, commits: [409, 200] });
    const { deps, askClaude } = make(LIVE, fs);
    expect((await handle(post(identify()), deps)).status).toBe(200);
    expect(askClaude).toHaveBeenCalledTimes(1);
  });

  it('a commit the rules refuse every time answers 403', async () => {
    const fs = firestore({ user: 1, all: 1, commits: [403, 403, 403] });
    const { deps, askClaude } = make(LIVE, fs);
    expect((await handle(post(identify()), deps)).status).toBe(403);
    expect(askClaude).not.toHaveBeenCalled();
  });
});

describe('live mode: Claude', () => {
  it('calls askClaude once, after the commit, with VISION_MODEL_DEFAULT and effort medium by default', async () => {
    const fs = firestore({ user: 0, all: 0 });
    const { deps, askClaude } = make(LIVE, fs);
    askClaude.mockImplementation(async () => {
      expect(fs.calls.some((c) => c.url.endsWith(':commit'))).toBe(true);
      return okIdentify();
    });
    const res = await handle(post(identify()), deps);
    expect(res.status).toBe(200);
    expect(askClaude).toHaveBeenCalledTimes(1);
    const arg = askClaude.mock.calls[0]![0];
    expect(arg.model).toBe(VISION_MODEL_DEFAULT);
    expect(arg.effort).toBe('medium');
    expect(arg.task).toBe('identify');
    expect(arg.image).toEqual({ mediaType: 'image/jpeg', data: IMAGE });
  });

  it('uses VISION_MODEL and VISION_EFFORT when set', async () => {
    const { deps, askClaude } = make({ ...LIVE, VISION_MODEL: 'claude-haiku-5-5', VISION_EFFORT: 'low' });
    await handle(post(diagnose()), deps);
    expect(askClaude).toHaveBeenCalledTimes(1);
    expect(askClaude.mock.calls[0]![0]).toMatchObject({ model: 'claude-haiku-5-5', effort: 'low', task: 'diagnose', context: { plantName: 'Tulsi', city: 'Pune', season: 'winter', note: 'Leaves curling.' } });
  });

  it('an unknown VISION_EFFORT falls back to medium', async () => {
    const { deps, askClaude } = make({ ...LIVE, VISION_EFFORT: 'turbo' });
    await handle(post(identify()), deps);
    expect(askClaude.mock.calls[0]![0].effort).toBe('medium');
  });

  it('ok answers 200 live with remaining, at most 3 candidates and only known catalogue ids', async () => {
    const { deps } = make(LIVE, firestore({ user: 3, all: 20 }));
    const res = await handle(post(identify()), deps);
    const j = await res.json();
    expect(j.mode).toBe('live');
    expect(j.task).toBe('identify');
    expect(j.remaining).toEqual({ user: 4, all: 39 });
    expect(j.result.candidates).toHaveLength(3);
    expect(j.result.candidates.map((c: { catalogId: string | null }) => c.catalogId)).toEqual(['money-plant', null, null]);
  });

  it('a care guide the answer carried reaches the candidate outside the catalogue, cleaned, and is counted in the log', async () => {
    const base = okIdentify();
    if (base.kind !== 'ok') throw new Error('fixture');
    const loose = (base.result as IdentifyResult).candidates.find((c) => !c.catalogId || !CATALOG_IDS.has(c.catalogId))!;
    const { deps, logs } = make(LIVE, firestore({ user: 0, all: 0 }), { ...base, guides: [{ ...WIRE_CARE, plant: loose.botanical, toxPets: 'no-known', toxKids: 'no-known', tox: 'Safe around pets.' }] });
    const j = await (await handle(post(identify()), deps)).json();
    const withCare = j.result.candidates.filter((c: { care?: unknown }) => c.care);
    expect(withCare).toHaveLength(1);
    expect(withCare[0].catalogId).toBeNull();
    expect(withCare[0].care.water.everyDays).toEqual({ summer: 1, monsoon: 3, autumn: 2, winter: 4 });
    // The catalogue never calls a plant safe: the sentence gives way to its own wording for that level.
    expect(withCare[0].care.toxicity).toEqual({ pets: 'no-known', children: 'no-known', text: TOX_TEXT['no-known'] });
    expect(withCare[0].care.hinglish).toEqual(['van tulsi', 'ram tulsi']);
    expect(logs[0]).toMatchObject({ status: 200, guides: 1 });
    expect(logs[0]!.lean).toBeUndefined();
  });

  it('logs lean when the plain question answered in place of the fuller one', async () => {
    const base = okIdentify();
    if (base.kind !== 'ok') throw new Error('fixture');
    const { deps, logs } = make(LIVE, firestore({ user: 0, all: 0 }), { ...base, lean: true });
    await handle(post(identify()), deps);
    expect(logs[0]).toMatchObject({ status: 200, guides: 0, lean: true });
  });

  it('a refusal answers 422 { error: "refused" }', async () => {
    const { deps, logs } = make(LIVE, firestore({}), { kind: 'refused', category: 'bio' });
    const res = await handle(post(identify()), deps);
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'refused' });
    expect(logs.at(-1)).toMatchObject({ status: 422, refusal: 'bio' });
  });

  it('a cut-off answer (max_tokens) answers 502 and askClaude is called once', async () => {
    const { deps, askClaude } = make(LIVE, firestore({}), { kind: 'cut' });
    const res = await handle(post(identify()), deps);
    expect(res.status).toBe(502);
    expect(askClaude).toHaveBeenCalledTimes(1);
  });

  it('a failed answer answers 502', async () => {
    const { deps } = make(LIVE, firestore({}), { kind: 'failed' });
    expect((await handle(post(identify()), deps)).status).toBe(502);
  });

  it('a busy service answers 502 { error: "busy" } and a used-up free tier 429 { error: "quota" }, never a 503', async () => {
    const busy = await handle(post(identify()), make(LIVE, firestore({}), { kind: 'busy' }).deps);
    expect(busy.status).toBe(502);
    expect(await busy.json()).toEqual({ error: 'busy' });
    const quota = await handle(post(identify()), make(LIVE, firestore({}), { kind: 'quota' }).deps);
    expect(quota.status).toBe(429);
    expect(await quota.json()).toEqual({ error: 'quota' });
  });

  it('a Gemini key alone makes the function live, with the Gemini model', async () => {
    const { deps, askClaude } = make({ GEMINI_API_KEY: 'g-test-made-up', FIREBASE_PROJECT_ID: 'demo-mal-e' });
    const res = await handle(post(identify()), deps);
    expect(res.status).toBe(200);
    expect(askClaude).toHaveBeenCalledWith(expect.objectContaining({ model: 'gemini-4-hydrogen' }));
  });

  it('a billing error answers 503 paused credits; a refused key 503 paused key', async () => {
    for (const reason of ['credits', 'key'] as const) {
      const { deps } = make(LIVE, firestore({}), { kind: 'paused', reason });
      const res = await handle(post(identify()), deps);
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: 'paused', reason });
    }
  });

  it('no reply or log line holds the key, the token or the image', async () => {
    const answers: AskResult[] = [okIdentify(), { kind: 'refused', category: null }, { kind: 'cut' }, { kind: 'paused', reason: 'key' }, { kind: 'failed' }];
    for (const a of answers) {
      const { deps, logs } = make(LIVE, firestore({ user: 1, all: 1 }), a);
      const res = await handle(post(identify()), deps);
      noSecrets(await res.text());
      noSecrets(JSON.stringify(logs));
    }
    const { deps, logs } = make({});
    noSecrets(await (await handle(post(identify()), deps)).text());
    noSecrets(JSON.stringify(logs));
  });

  it('the log line holds only task, mode, status, counts and token numbers', async () => {
    const { deps, logs } = make(LIVE, firestore({ user: 1, all: 5 }));
    await handle(post(identify()), deps);
    expect(logs).toEqual([{ task: 'identify', mode: 'live', status: 200, user: 2, all: 6, inputTokens: 4100, outputTokens: 900, guides: 0 }]);
  });

  it('a missing FIREBASE_PROJECT_ID answers 502, never a 503 that would pause the app', async () => {
    const { deps, askClaude } = make({ ANTHROPIC_API_KEY: KEY });
    expect((await handle(post(identify()), deps)).status).toBe(502);
    expect(askClaude).not.toHaveBeenCalled();
  });
});
