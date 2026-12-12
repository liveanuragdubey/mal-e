// @vitest-environment node
// The store: the one commit (message with its id, the count, the chunks), the ways out around it, and a
// retry of one id that is never stored twice. tests-rules/feedback.test.ts runs the same handler against
// the real rules.
import { beforeAll, describe, expect, it } from 'vitest';
import { CHUNK_BYTES, DailyLimiter, FEEDBACK_ID_LENGTH, MAX_DOC_JSON, REASON, isKnownReason, newFeedbackId } from '../../src/feedback/core';
import type { FeedbackMessage } from '../../src/feedback/core';
import { createFeedback, type Env, type LogLine } from './handler';
import { docToText } from './render';
import { chunkFile, commitBody, commitUrl, cut, docJsonOf, firestoreFeedbackStore, planRate, utcDay } from './store';
import { INBOX, NOW_MS, PEOPLE, PROJECT, SENDER_EMAIL, SENDER_NAME, makeKeys, services, signToken, type World } from './testkit';

const ENV: Env = { RESEND_API_KEY: 're_test_key', FEEDBACK_TO: INBOX, FIREBASE_PROJECT_ID: PROJECT };
const BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;
const NAME = `projects/${PROJECT}/databases/(default)/documents`;
const PAGE_ID = 'PageDraftId000000001';

let keys: Awaited<ReturnType<typeof makeKeys>>;
let token: string;
beforeAll(async () => {
  keys = await makeKeys();
  token = await signToken(keys.pair.privateKey);
});

function setup(world: World = PEOPLE, opts: { limiter?: DailyLimiter; clock?: { now: number }; id?: string; env?: Env } = {}) {
  const svc = services(world);
  const logs: LogLine[] = [];
  const clock = opts.clock ?? { now: NOW_MS };
  const api = createFeedback({
    env: () => opts.env ?? ENV,
    keys: keys.source,
    fetch: svc.fetch,
    now: () => clock.now,
    limiter: opts.limiter ?? new DailyLimiter(),
    newId: opts.id ? () => opts.id! : undefined,
    mailTimeoutMs: 30,
    log: (l) => logs.push(l),
  });
  return { api, svc, logs, clock };
}

const DOC = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'The secret words of the message' }] }] };

function post(body: Record<string, unknown>, tok: string | null = token) {
  const headers: Record<string, string> = { 'content-type': 'application/json', 'user-agent': 'TestPhone/1.0' };
  if (tok) headers.authorization = `Bearer ${tok}`;
  return new Request('https://mal-e.example/api/feedback', {
    method: 'POST',
    headers,
    body: JSON.stringify({ subject: 'Secret subject', doc: DOC, attachments: [], meta: { appVersion: '0.9.0', userAgent: 'Mozilla/5.0 (iPhone)' }, ...body }),
  });
}

const msg = (r: Response) => r.json() as Promise<{ ok: boolean; reason?: string; stored?: boolean; mailed?: boolean }>;
/** n bytes of text: passes the text check, every byte known. */
const textBytes = (n: number, seed = 65) => Buffer.from(Array.from({ length: n }, (_, k) => 65 + ((seed + k) % 26)));
const textFile = (name: string, n: number, seed?: number) => ({ name, type: 'text/plain', data: textBytes(n, seed).toString('base64') });
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 3)]);

describe('the commit', () => {
  it('one POST to documents:commit with the caller\'s own token, after the reads and before the mail', async () => {
    const { api, svc } = setup(PEOPLE, { id: 'AbCdEfGhIjKlMnOpQrSt' });
    expect(await msg(await api.POST(post({})))).toEqual({ ok: true, stored: true, mailed: true });
    expect(svc.order).toEqual(['members', 'rate', 'commit', 'mail']);
    const c = svc.commits[0]!;
    expect(c.url).toBe(`${BASE}:commit`);
    expect(commitUrl(PROJECT)).toBe(`${BASE}:commit`);
    expect(c.init.method).toBe('POST');
    expect(new Headers(c.init.headers).get('authorization')).toBe(`Bearer ${token}`);
  });

  it('the message holds its id and every field of FeedbackMessage; then the count; then the chunks', async () => {
    const { api, svc } = setup(PEOPLE, { id: 'AbCdEfGhIjKlMnOpQrSt' });
    await api.POST(post({ attachments: [{ name: 'C:\\shots\\screen.png', type: 'image/png', data: PNG.toString('base64') }], meta: { appVersion: '0.9.0', userAgent: 'Mozilla/5.0 (iPhone)', senderName: 'Forged' } }));
    const [message, rate, ...chunks] = svc.commits[0]!.body.writes;
    expect(message).toEqual({
      update: {
        name: `${NAME}/feedback/AbCdEfGhIjKlMnOpQrSt`,
        fields: {
          id: { stringValue: 'AbCdEfGhIjKlMnOpQrSt' },
          senderUid: { stringValue: 'user-1' },
          senderName: { stringValue: SENDER_NAME },
          senderEmail: { stringValue: SENDER_EMAIL },
          senderEmailVerified: { booleanValue: false },
          subject: { stringValue: 'Secret subject' },
          text: { stringValue: docToText(DOC) },
          docJson: { stringValue: JSON.stringify(DOC) },
          appVersion: { stringValue: '0.9.0' },
          userAgent: { stringValue: 'Mozilla/5.0 (iPhone)' },
          files: {
            arrayValue: {
              values: [{ mapValue: { fields: { name: { stringValue: 'screen.png' }, type: { stringValue: 'image/png' }, bytes: { integerValue: '108' }, chunks: { integerValue: '1' } } } }],
            },
          },
          schema: { integerValue: '1' },
        },
      },
      updateTransforms: [{ fieldPath: 'sentAt', setToServerValue: 'REQUEST_TIME' }],
      currentDocument: { exists: false },
    });
    // The stored keys are FeedbackMessage's keys: sentAt is the server's, everything else the function's.
    const keysOf: (keyof FeedbackMessage)[] = ['id', 'senderUid', 'senderName', 'senderEmail', 'senderEmailVerified', 'sentAt', 'subject', 'text', 'docJson', 'appVersion', 'userAgent', 'files', 'schema'];
    expect([...Object.keys(message!.update.fields), 'sentAt'].sort()).toEqual([...keysOf].sort());
    expect(rate).toEqual({
      update: {
        name: `${NAME}/feedbackRate/user-1`,
        fields: { day: { timestampValue: '2026-11-30T00:00:00.000Z' }, n: { integerValue: '1' }, id: { stringValue: 'AbCdEfGhIjKlMnOpQrSt' } },
      },
      updateTransforms: [{ fieldPath: 'last', setToServerValue: 'REQUEST_TIME' }],
      currentDocument: { exists: false },
    });
    expect(chunks).toEqual([
      {
        update: { name: `${NAME}/feedback/AbCdEfGhIjKlMnOpQrSt/files/0-0`, fields: { file: { integerValue: '0' }, chunk: { integerValue: '0' }, data: { bytesValue: PNG.toString('base64') } } },
        currentDocument: { exists: false },
      },
    ]);
  });

  it('no doc and no files: text and docJson \'\', files [], just the message and the count', async () => {
    const { api, svc } = setup();
    expect((await api.POST(post({ doc: null }))).status).toBe(200);
    const f = svc.commits[0]!.body.writes[0]!.update.fields;
    expect(f.docJson).toEqual({ stringValue: '' });
    expect(f.text).toEqual({ stringValue: '' });
    expect(f.files).toEqual({ arrayValue: { values: [] } });
    expect(svc.commits[0]!.body.writes).toHaveLength(2);
  });

  it('a fresh 20-character id when the page sends none', async () => {
    const ids = new Set(Array.from({ length: 200 }, () => newFeedbackId()));
    expect(ids.size).toBe(200);
    expect(FEEDBACK_ID_LENGTH).toBe(20);
    const { api, svc } = setup();
    await api.POST(post({}));
    const name = svc.commits[0]!.body.writes[0]!.update.name;
    const id = name.split('/feedback/')[1];
    expect(id).toMatch(/^[A-Za-z0-9]{20}$/);
    expect(svc.commits[0]!.body.writes[0]!.update.fields.id).toEqual({ stringValue: id });
  });

  it('docJson is the editor\'s JSON up to 200,000 characters, else \'\'', () => {
    expect(docJsonOf(null)).toBe('');
    expect(docJsonOf(DOC)).toBe(JSON.stringify(DOC));
    const big = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x'.repeat(MAX_DOC_JSON) }] }] };
    expect(docJsonOf(big)).toBe('');
    const edge = { type: 'doc', x: 'y'.repeat(MAX_DOC_JSON - JSON.stringify({ type: 'doc', x: '' }).length) };
    expect(docJsonOf(edge)).toBe(JSON.stringify(edge));
  });

  it('commitBody cuts app version and user agent to the rules\' limits, never the name', () => {
    const body = commitBody(PROJECT, 'X'.repeat(20), {
      senderUid: 'u', senderName: 'N'.repeat(90), senderEmail: '', senderEmailVerified: false, subject: 's', text: 't', docJson: '', appVersion: 'v'.repeat(50), userAgent: 'a'.repeat(500),
      files: [{ name: 'a.txt', type: 'text/plain', data: textBytes(10).toString('base64'), bytes: 10 }],
    }, { dayMs: Date.UTC(2026, 10, 30), n: 3, precondition: { updateTime: 't1' } }) as { writes: { update: { name: string; fields: Record<string, { stringValue?: string }> }; currentDocument?: unknown }[] };
    expect(body.writes.map((w) => w.update.name.split('/documents/')[1])).toEqual([`feedback/${'X'.repeat(20)}`, 'feedbackRate/u', `feedback/${'X'.repeat(20)}/files/0-0`]);
    expect(body.writes[1]!.currentDocument).toEqual({ updateTime: 't1' });
    expect(body.writes[0]!.update.fields.senderName!.stringValue).toHaveLength(90);
    expect(body.writes[0]!.update.fields.appVersion!.stringValue).toHaveLength(40);
    expect(body.writes[0]!.update.fields.userAgent!.stringValue).toHaveLength(400);
  });

  it('strings are cut in UTF-16 units, never through an emoji; a subject of 120 emoji is stored whole', async () => {
    expect(cut('a' + '🌱'.repeat(40), 40)).toBe('a' + '🌱'.repeat(19));
    expect(cut('🌱'.repeat(40), 40)).toBe('🌱'.repeat(20));
    const { api, svc } = setup();
    expect((await api.POST(post({ subject: '🌱'.repeat(120), meta: { appVersion: '🌱'.repeat(30) } }))).status).toBe(200);
    const f = svc.commits[0]!.body.writes[0]!.update.fields;
    expect(f.subject).toEqual({ stringValue: '🌱'.repeat(120) });
    expect(f.appVersion).toEqual({ stringValue: '🌱'.repeat(20) });
  });
});

describe('chunks of at most 700 KiB', () => {
  const sizesOf = (chunks: string[]) => chunks.map((c) => Buffer.from(c, 'base64').length);

  it('cuts at the edge: 700 KiB is one chunk, one byte more is two; they join back byte for byte', () => {
    expect(CHUNK_BYTES).toBe(700 * 1024);
    expect(sizesOf(chunkFile(textBytes(CHUNK_BYTES).toString('base64')))).toEqual([CHUNK_BYTES]);
    expect(sizesOf(chunkFile(textBytes(CHUNK_BYTES + 1).toString('base64')))).toEqual([CHUNK_BYTES, 1]);
    expect(chunkFile('')).toEqual([]);
    const file = textBytes(CHUNK_BYTES * 2 + 1234, 7);
    expect(Buffer.concat(chunkFile(file.toString('base64')).map((c) => Buffer.from(c, 'base64'))).equals(file)).toBe(true);
  });

  it('three files, 3 MB in all: seven chunk documents named file-chunk, in order, and the count in the files list', async () => {
    const sizes = [CHUNK_BYTES + 1, CHUNK_BYTES + 1, 3 * 1024 * 1024 - 2 * (CHUNK_BYTES + 1)];
    const files = sizes.map((n, k) => textFile(`f${k}.txt`, n, k));
    const { api, svc } = setup(PEOPLE, { id: 'Z'.repeat(20) });
    expect((await api.POST(post({ attachments: files }))).status).toBe(200);
    const [message, , ...chunks] = svc.commits[0]!.body.writes;
    expect(chunks.map((w) => w.update.name.split('/files/')[1])).toEqual(['0-0', '0-1', '1-0', '1-1', '2-0', '2-1', '2-2']);
    expect(chunks.map((w) => Buffer.from(w.update.fields.data.bytesValue, 'base64').length)).toEqual([CHUNK_BYTES, 1, CHUNK_BYTES, 1, CHUNK_BYTES, CHUNK_BYTES, sizes[2]! - 2 * CHUNK_BYTES]);
    for (const w of chunks) {
      expect(Object.keys(w.update.fields).sort()).toEqual(['chunk', 'data', 'file']);
      expect(w.currentDocument).toEqual({ exists: false });
    }
    expect(message!.update.fields.files.arrayValue.values.map((v: { mapValue: { fields: unknown } }) => v.mapValue.fields)).toEqual(
      sizes.map((n, k) => ({ name: { stringValue: `f${k}.txt` }, type: { stringValue: 'text/plain' }, bytes: { integerValue: String(n) }, chunks: { integerValue: k === 2 ? '3' : '2' } })),
    );
    expect(String(svc.commits[0]!.init.body).length).toBeLessThan(5 * 1024 * 1024);
  });
});

describe('the ways out around the store', () => {
  it('store refused or no answer: 502 not saved, the slot given back, no mail', async () => {
    for (const store of [403, 500, 'down'] as const) {
      const { api, svc, logs } = setup({ ...PEOPLE, store });
      const res = await api.POST(post({}));
      expect(res.status).toBe(502);
      const t = await res.text();
      expect(JSON.parse(t)).toEqual({ ok: false, reason: REASON.notSaved });
      expect(isKnownReason(REASON.notSaved)).toBe(true);
      expect(t).not.toContain('secret-detail');
      expect(svc.mails).toHaveLength(0);
      expect(logs).toEqual([{ status: 502, stored: false, mailed: false, files: 0, upstream: store === 'down' ? 0 : store }]);
      // The slot was given back: a second try at once is not told to wait.
      expect(await (await api.POST(post({}))).json()).toEqual({ ok: false, reason: REASON.notSaved });
    }
  });

  it('a store that does not answer in time, or throws, is no answer', async () => {
    const svc = services(PEOPLE);
    const slow = services({ ...PEOPLE, store: 'slow' });
    const limiter = new DailyLimiter();
    const api = createFeedback({ env: () => ENV, keys: keys.source, fetch: svc.fetch, now: () => NOW_MS, limiter, store: firestoreFeedbackStore(slow.fetch, 30), log: () => {} });
    expect(await msg(await api.POST(post({})))).toEqual({ ok: false, reason: REASON.notSaved });
    expect(svc.mails).toHaveLength(0);
    expect(limiter.reserve('user-1', NOW_MS).ok).toBe(true);
    const throwing = createFeedback({ env: () => ENV, keys: keys.source, fetch: svc.fetch, now: () => NOW_MS, limiter: new DailyLimiter(), log: () => {}, store: async () => { throw new Error('boom'); } });
    expect((await throwing.POST(post({}))).status).toBe(502);
  });

  it('nothing is stored for a refused message', async () => {
    const stranger = await signToken(keys.pair.privateKey, { sub: 'stranger' });
    const { api, svc, clock } = setup();
    expect((await api.POST(post({}, null))).status).toBe(401);
    expect((await api.POST(post({}, stranger))).status).toBe(403);
    expect((await api.POST(post({ subject: 'x'.repeat(121) }))).status).toBe(413);
    expect(svc.commits).toHaveLength(0);
    expect((await api.POST(post({}))).status).toBe(200);
    clock.now += 1_000;
    expect((await api.POST(post({}))).status).toBe(429);
    expect(svc.commits).toHaveLength(1);
  });
});

describe('the sender\'s count, read before the commit', () => {
  const DAY = utcDay(NOW_MS);

  it('planRate makes the rules\' own checks: first, same day, new day, five a day, more than 30 s apart', () => {
    expect(DAY).toBe(Date.UTC(2026, 10, 30));
    expect(planRate({ kind: 'none' }, NOW_MS)).toEqual({ ok: true, write: { dayMs: DAY, n: 1, precondition: { exists: false } } });
    const some = (n: number, agoMs: number, dayMs = DAY) => ({ kind: 'some' as const, lastMs: NOW_MS - agoMs, dayMs, n, updateTime: 'u1' });
    expect(planRate(some(4, 31_000), NOW_MS)).toEqual({ ok: true, write: { dayMs: DAY, n: 5, precondition: { updateTime: 'u1' } } });
    expect(planRate(some(5, 3600_000), NOW_MS)).toEqual({ ok: false, why: 'daily' });
    expect(planRate(some(1, 30_000), NOW_MS)).toEqual({ ok: false, why: 'gap' });
    expect(planRate(some(1, 30_001), NOW_MS).ok).toBe(true);
    expect(planRate(some(5, 3600_000, DAY - 86_400_000), NOW_MS)).toEqual({ ok: true, write: { dayMs: DAY, n: 1, precondition: { updateTime: 'u1' } } });
  });

  it('the next n goes into the commit with the read updateTime', async () => {
    const { api, svc } = setup({ ...PEOPLE, rate: { lastMs: NOW_MS - 60_000, dayMs: DAY, n: 2 } });
    expect((await api.POST(post({}))).status).toBe(200);
    expect(svc.rateCalls.map((c) => c.url)).toEqual([`${BASE}/feedbackRate/user-1`]);
    const rate = svc.commits[0]!.body.writes[1]!;
    expect(rate.update.fields.n).toEqual({ integerValue: '3' });
    expect(rate.currentDocument).toEqual({ updateTime: '2026-11-30T06:00:00.000000Z' });
  });

  it('five today, or the last 10 s ago: 429 with the function\'s reason, nothing stored, the slot back', async () => {
    for (const [rate, reason] of [
      [{ lastMs: NOW_MS - 3600_000, dayMs: DAY, n: 5 }, REASON.daily],
      [{ lastMs: NOW_MS - 10_000, dayMs: DAY, n: 1 }, REASON.gap],
    ] as const) {
      const limiter = new DailyLimiter();
      const { api, svc } = setup({ ...PEOPLE, rate }, { limiter });
      const res = await api.POST(post({}));
      expect(res.status).toBe(429);
      expect((await msg(res)).reason).toBe(reason);
      expect(svc.commits).toHaveLength(0);
      expect(limiter.reserve('user-1', NOW_MS).ok).toBe(true);
    }
  });

  it('a count read that fails: 502 not saved, nothing stored, the slot back', async () => {
    for (const rate of ['down', 500] as const) {
      const limiter = new DailyLimiter();
      const { api, svc } = setup({ ...PEOPLE, rate }, { limiter });
      const res = await api.POST(post({}));
      expect(res.status).toBe(502);
      expect((await msg(res)).reason).toBe(REASON.notSaved);
      expect(svc.commits).toHaveLength(0);
      expect(limiter.reserve('user-1', NOW_MS).ok).toBe(true);
    }
  });
});

describe('a retry of one id is never stored twice', () => {
  it('the page\'s id is the document id and the message\'s own id field', async () => {
    const { api, svc } = setup();
    expect((await api.POST(post({ id: PAGE_ID }))).status).toBe(200);
    expect(svc.commits[0]!.body.writes[0]!.update.name).toBe(`${NAME}/feedback/${PAGE_ID}`);
    expect(svc.commits[0]!.body.writes[0]!.update.fields.id).toEqual({ stringValue: PAGE_ID });
  });

  it('the same message sent again, its first answer lost: 200 stored, mailed false, one message and one mail in all', async () => {
    const { api, svc, clock, logs } = setup();
    expect(await msg(await api.POST(post({ id: PAGE_ID })))).toEqual({ ok: true, stored: true, mailed: true });
    // At once: the limiter's gap, but the message is there.
    expect(await msg(await api.POST(post({ id: PAGE_ID })))).toEqual({ ok: true, stored: true, mailed: false });
    // A minute later: the commit is refused (the message exists), and the check finds it stored.
    clock.now += 60_000;
    expect(await msg(await api.POST(post({ id: PAGE_ID })))).toEqual({ ok: true, stored: true, mailed: false });
    expect(svc.commits).toHaveLength(2);
    expect(svc.held.size).toBe(1);
    expect(svc.mails).toHaveLength(1);
    expect(svc.storedCalls.map((c) => c.url)).toEqual([`${BASE}/feedback/${PAGE_ID}`, `${BASE}/feedback/${PAGE_ID}`]);
    expect(logs.slice(1)).toEqual([
      { status: 200, stored: true, mailed: false, files: 0, earlier: true },
      { status: 200, stored: true, mailed: false, files: 0, earlier: true },
    ]);
  });

  it('a refusal for an existing message may come as 409 or as the rules\' 403: both are "stored before"', async () => {
    for (const duplicate of [409, 403]) {
      const { api, svc } = setup({ ...PEOPLE, held: [PAGE_ID], duplicate });
      expect(await msg(await api.POST(post({ id: PAGE_ID })))).toEqual({ ok: true, stored: true, mailed: false });
      expect(svc.mails).toHaveLength(0);
    }
  });

  it('stored by an earlier try whose answer timed out, the count still in its gap: stored, no commit', async () => {
    const { api, svc } = setup({ ...PEOPLE, held: [PAGE_ID], rate: { lastMs: NOW_MS - 5_000, dayMs: utcDay(NOW_MS), n: 1 } });
    expect(await msg(await api.POST(post({ id: PAGE_ID })))).toEqual({ ok: true, stored: true, mailed: false });
    expect(svc.commits).toHaveLength(0);
  });

  it('a refused commit for a message that is not there is still 502; with no page id nothing is asked', async () => {
    const withId = setup({ ...PEOPLE, store: 403 });
    expect((await withId.api.POST(post({ id: PAGE_ID }))).status).toBe(502);
    expect(withId.svc.storedCalls).toHaveLength(1);
    const without = setup({ ...PEOPLE, store: 403 });
    expect((await without.api.POST(post({}))).status).toBe(502);
    expect(without.svc.storedCalls).toHaveLength(0);
  });
});
