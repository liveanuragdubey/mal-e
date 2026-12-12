// Feedback: every message kept in Firestore (s59, after Orenda's tests/emulator/feedback.test.ts).
// Part 1 sends through the real handler (api-src/feedback/handler.ts) pointed at the emulator's REST
// address, with an ID token signed by a test key; only Resend is a stand-in. Part 2 checks the rules
// commit by commit: every write is built with the function's own store.ts helpers (commitBody) and then
// changed in one place, so the tests prove what the function really writes. Part 3 reads, lists and
// deletes with the SDK. Made-up people only (helpers.ts): asha, kabir members, meher a non-member,
// zoya the admin with no members document.
import { beforeAll, describe, expect, it } from 'vitest';
import { CHUNK_BYTES, DailyLimiter } from '../src/feedback/core';
import { createFeedback, type Env } from '../api-src/feedback/handler';
import { commitBody, commitUrl, utcDay, type FeedbackRecord, type RateWrite, type StoredFile } from '../api-src/feedback/store';
import { makeKeys, signToken } from '../api-src/feedback/testkit';
import { NAMES, PROJECT, assertFails, assertSucceeds, del, fs, get, list, patch, set, useRulesSuite, type Who } from './helpers';

const HOST = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080';
const REST = `http://${HOST}/v1`;
const RESEND = 'https://api.resend.com/emails';
const DAY_MS = 86_400_000;
const EMAIL: Partial<Record<Who, string>> = { asha: 'someone@example.com', kabir: 'someone.else@example.com', meher: 'meher@example.com', zoya: 'zoya@example.com' };

const s = useRulesSuite();

let keys: Awaited<ReturnType<typeof makeKeys>>;
beforeAll(async () => {
  keys = await makeKeys();
});

// ---- helpers ----

type Claims = { name?: string; email?: string; email_verified?: boolean };
const defaultClaims = (who: Who): Claims => ({ name: NAMES[who], email: EMAIL[who] });

const b64url = (o: unknown) => Buffer.from(JSON.stringify(o)).toString('base64url');
/** An unsigned ID token, as the emulator takes it; a claim given as undefined is left out. */
function mockIdToken(uid: string, claims: Claims): string {
  const iat = Math.floor(Date.now() / 1000);
  const payload = { iss: `https://securetoken.google.com/${PROJECT}`, aud: PROJECT, iat, exp: iat + 3600, auth_time: iat, sub: uid, user_id: uid, firebase: { sign_in_provider: 'google.com', identities: {} }, ...claims };
  return `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url(payload)}.`;
}

/** A token the handler verifies (signed with the test key) and the emulator takes. */
const handlerToken = (who: Who, claims: Claims = defaultClaims(who)) => signToken(keys.pair.privateKey, { sub: who, user_id: who, ...claims, name: claims.name, email: claims.email }, {}, Date.now());

const MAIL_OFF: Env = { FIREBASE_PROJECT_ID: PROJECT };
const MAIL_ON: Env = { FIREBASE_PROJECT_ID: PROJECT, RESEND_API_KEY: 're_test_key', FEEDBACK_TO: 'inbox@example.com' };

function handler(env: Env = MAIL_OFF) {
  const mails: unknown[] = [];
  const api = createFeedback({
    env: () => env,
    keys: keys.source,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input) === RESEND) {
        mails.push(JSON.parse(String(init?.body)));
        return Response.json({ id: 'email-1' });
      }
      return fetch(input, init);
    }) as typeof fetch,
    firestoreBase: REST,
    now: Date.now,
    limiter: new DailyLimiter(),
    log: () => {},
  });
  return { api, mails };
}

const textBytes = (n: number, seed = 0) => Buffer.from(Array.from({ length: n }, (_, k) => 65 + ((seed + k) % 26)));
const DOC = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'My tulsi has brown spots.' }] }] };

function post(token: string, body: Record<string, unknown>) {
  return new Request('https://mal-e.example/api/feedback', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ subject: 'Brown spots', doc: DOC, attachments: [], meta: { appVersion: '0.9.0', userAgent: 'TestPhone/1.0' }, ...body }),
  });
}

/** A message id as the rules want it: 20 letters and digits, made from a short test name. */
const fid = (name: string) => name.replace(/[^A-Za-z0-9]/g, '').padEnd(20, '0').slice(0, 20);
const today = () => utcDay(Date.now());
const ts = (ms: number) => fs.Timestamp.fromMillis(ms);

/** The record the function would store for `who` with their default token. */
const record = (who: Who, over: Partial<FeedbackRecord> = {}): FeedbackRecord => ({
  senderUid: who,
  senderName: NAMES[who],
  senderEmail: EMAIL[who] ?? '',
  senderEmailVerified: false,
  subject: 'Brown spots',
  text: 'My tulsi has brown spots.',
  docJson: JSON.stringify(DOC),
  appVersion: '0.9.0',
  userAgent: 'TestPhone/1.0',
  files: [],
  ...over,
});
const txtFile = (n: number, seed = 0, name = 'note.txt'): StoredFile => ({ name, type: 'text/plain', data: textBytes(n, seed).toString('base64'), bytes: n });

async function setRate(uid: string, data: Record<string, unknown> | null) {
  if (data) await s.seed({ [`feedbackRate/${uid}`]: data });
  else
    await s.env().withSecurityRulesDisabled(async (ctx) => {
      // The context hands out the compat instance; the modular calls need the one behind it.
      const compat = ctx.firestore() as unknown as { _delegate?: fs.Firestore };
      await fs.deleteDoc(fs.doc(compat._delegate ?? (compat as unknown as fs.Firestore), 'feedbackRate', uid));
    });
}

/** One REST write as commitBody makes it, loosely typed so a test can change it by hand. */
type Write = { update: { name: string; fields: Record<string, unknown> }; updateTransforms?: unknown[]; currentDocument?: unknown };

/** POSTs a commit to the emulator as `who` and answers the status (200 stored, 403 refused). */
async function commitAs(who: Who, writes: unknown[], claims: Claims = defaultClaims(who)): Promise<number> {
  const res = await fetch(commitUrl(PROJECT, REST), {
    method: 'POST',
    headers: { authorization: `Bearer ${mockIdToken(who, claims)}`, 'content-type': 'application/json' },
    body: JSON.stringify({ writes }),
  });
  await res.body?.cancel();
  return res.status;
}

type SendOpts = {
  rec?: Partial<FeedbackRecord>;
  claims?: Claims;
  /** The count write: n (1 by default). */
  n?: number;
  /** Keep the caller's count document as it is (by default it is cleared first) and send no precondition. */
  keepRate?: boolean;
  /** Changes the writes before they go: writes[0] the message, writes[1] the count, then the chunks. */
  edit?: (w: Write[]) => void;
};

/** One message as the function builds it (commitBody), committed as `who`. */
async function send(who: Who, name: string, o: SendOpts = {}): Promise<number> {
  if (!o.keepRate) await setRate(who, null);
  const rate: RateWrite = { dayMs: today(), n: o.n ?? 1, precondition: { exists: false } };
  const writes = commitBody(PROJECT, fid(name), record(who, o.rec), rate).writes as Write[];
  if (o.keepRate) delete writes[1]!.currentDocument;
  o.edit?.(writes);
  return commitAs(who, writes, o.claims ?? defaultClaims(who));
}

const ok = async (p: Promise<number>) => expect(await p).toBe(200);
const refused = async (p: Promise<number>) => expect(await p).toBe(403);
const fieldsOf = (w: Write[]) => w[0]!.update.fields;

// ---- Part 1: the real handler ----

describe('feedback through the handler', () => {
  it("a member's full message (three files, seven chunks, 3 MB) lands whole: message, chunks and count", async () => {
    const sizes = [CHUNK_BYTES + 1, CHUNK_BYTES + 1, 3 * 1024 * 1024 - 2 * (CHUNK_BYTES + 1)];
    const files = sizes.map((n, k) => ({ name: `log ${k}.txt`, type: 'text/plain', data: textBytes(n, k).toString('base64') }));
    const id = 'SevenChunks000000012';
    const before = Date.now();
    const { api } = handler();
    const res = await api.POST(post(await handlerToken('asha'), { id, attachments: files }));
    expect(await res.json()).toEqual({ ok: true, stored: true, mailed: false });

    const m = (await s.peek(`feedback/${id}`))!;
    expect(Object.keys(m).sort()).toEqual(['appVersion', 'docJson', 'files', 'id', 'schema', 'senderEmail', 'senderEmailVerified', 'senderName', 'senderUid', 'sentAt', 'subject', 'text', 'userAgent']);
    expect(m).toMatchObject({
      id, senderUid: 'asha', senderName: NAMES.asha, senderEmail: EMAIL.asha, senderEmailVerified: false, subject: 'Brown spots',
      text: 'My tulsi has brown spots.', docJson: JSON.stringify(DOC), appVersion: '0.9.0', userAgent: 'TestPhone/1.0', schema: 1,
    });
    expect(m.files).toEqual(sizes.map((n, k) => ({ name: `log ${k}.txt`, type: 'text/plain', bytes: n, chunks: k === 2 ? 3 : 2 })));
    const sentAt = (m.sentAt as fs.Timestamp).toMillis();
    expect(sentAt).toBeGreaterThanOrEqual(before - 5_000);
    expect(sentAt).toBeLessThanOrEqual(Date.now() + 5_000);
    expect(await s.peekIds(`feedback/${id}/files`)).toEqual(['0-0', '0-1', '1-0', '1-1', '2-0', '2-1', '2-2']);
    for (let k = 0; k < 3; k++) {
      const parts: Buffer[] = [];
      for (let c = 0; c < (k === 2 ? 3 : 2); c++) parts.push(Buffer.from(((await s.peek(`feedback/${id}/files/${k}-${c}`))!.data as fs.Bytes).toUint8Array()));
      expect(Buffer.concat(parts).equals(textBytes(sizes[k]!, k))).toBe(true);
    }
    const rate = (await s.peek('feedbackRate/asha'))!;
    expect(Object.keys(rate).sort()).toEqual(['day', 'id', 'last', 'n']);
    expect(rate).toMatchObject({ id, n: 1 });
    expect((rate.day as fs.Timestamp).toMillis()).toBe(today());
  });

  it('mail on: stored, then one mail; an admin with no members document sends too', async () => {
    const { api, mails } = handler(MAIL_ON);
    expect(await (await api.POST(post(await handlerToken('zoya'), {}))).json()).toEqual({ ok: true, stored: true, mailed: true });
    expect(mails).toHaveLength(1);
  });

  it('a non-member is 403 and nothing is stored', async () => {
    const { api } = handler();
    const res = await api.POST(post(await handlerToken('meher'), {}));
    expect(res.status).toBe(403);
    expect(await s.peekIds('feedback')).toEqual([]);
  });

  it('a token with no name and no e-mail stores \'\' for both, and the rules take it', async () => {
    const { api } = handler();
    const res = await api.POST(post(await handlerToken('kabir', {}), { id: fid('noname') }));
    expect(await res.json()).toEqual({ ok: true, stored: true, mailed: false });
    expect(await s.peek(`feedback/${fid('noname')}`)).toMatchObject({ senderName: '', senderEmail: '' });
  });

  it('a retry of one id is never stored twice', async () => {
    const id = 'PageDraftId000000042';
    const token = await handlerToken('kabir');
    const body = { id, attachments: [{ name: 'log.txt', type: 'text/plain', data: textBytes(CHUNK_BYTES + 3).toString('base64') }] };
    const first = handler(MAIL_ON);
    expect(await (await first.api.POST(post(token, body))).json()).toEqual({ ok: true, stored: true, mailed: true });
    expect(await (await first.api.POST(post(token, body))).json()).toEqual({ ok: true, stored: true, mailed: false });
    // Another instance after the count is gone: the commit is tried, refused, and found stored.
    await setRate('kabir', null);
    const second = handler(MAIL_ON);
    expect(await (await second.api.POST(post(token, body))).json()).toEqual({ ok: true, stored: true, mailed: false });
    expect(first.mails.length + second.mails.length).toBe(1);
    expect(await s.peekIds('feedback')).toEqual([id]);
    expect(await s.peekIds(`feedback/${id}/files`)).toEqual(['0-0', '0-1']);
  });

  it('the sixth today is 429 "five a day"; the fifth is stored', async () => {
    const ago = ts(Date.now() - 60_000);
    await setRate('asha', { last: ago, day: ts(today()), n: 5, id: fid('earlier') });
    const { api } = handler();
    const res = await api.POST(post(await handlerToken('asha'), {}));
    expect(res.status).toBe(429);
    expect(((await res.json()) as { reason: string }).reason).toBe('Five messages a day is the limit. Try again tomorrow.');
    await setRate('asha', { last: ago, day: ts(today()), n: 4, id: fid('earlier') });
    expect(await (await api.POST(post(await handlerToken('asha'), {}))).json()).toEqual({ ok: true, stored: true, mailed: false });
    expect((await s.peek('feedbackRate/asha'))!.n).toBe(5);
  });
});

// ---- Part 2: the rules, commit by commit ----

describe('feedback rules: what a commit may write', () => {
  it('the control: the commit the function builds lands for a member and for the admin', async () => {
    await ok(send('asha', 'ok1', { rec: { files: [txtFile(CHUNK_BYTES + 7), { name: 'leaf.png', type: 'image/png', data: textBytes(12).toString('base64'), bytes: 12 }] } }));
    await ok(send('zoya', 'ok2'));
    await ok(send('kabir', 'ok3', { rec: { subject: '🌱'.repeat(120) } }));
  });

  it('a non-member and a signed-out caller are refused', async () => {
    await refused(send('meher', 'nm1'));
    const writes = commitBody(PROJECT, fid('anon'), record('asha'), { dayMs: today(), n: 1, precondition: { exists: false } }).writes;
    const res = await fetch(commitUrl(PROJECT, REST), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ writes }) });
    await res.body?.cancel();
    expect(res.status).toBe(403);
  });

  it('a wrong id field, another uid, a name or e-mail that is not the token\'s, or a wrong verified flag is refused', async () => {
    await refused(send('asha', 'w1', { edit: (w) => (fieldsOf(w).id = { stringValue: fid('other') }) }));
    await refused(send('asha', 'w2', { rec: { senderUid: 'kabir' } }));
    await refused(send('asha', 'w3', { rec: { senderName: NAMES.kabir } }));
    await refused(send('asha', 'w4', { rec: { senderName: `${NAMES.asha} ` } }));
    await refused(send('asha', 'w5', { rec: { senderName: '' } }));
    await refused(send('asha', 'w6', { rec: { senderEmail: 'someone.else@example.com' } }));
    await refused(send('asha', 'w7', { rec: { senderEmail: '' } }));
    await refused(send('asha', 'w8', { claims: { name: NAMES.asha } }));
    await ok(send('asha', 'w8ok', { claims: { name: NAMES.asha }, rec: { senderEmail: '' } }));
    await refused(send('asha', 'w9', { rec: { senderEmailVerified: true } }));
    await refused(send('asha', 'w10', { claims: { ...defaultClaims('asha'), email_verified: true } }));
    await ok(send('asha', 'w10ok', { claims: { ...defaultClaims('asha'), email_verified: true }, rec: { senderEmailVerified: true } }));
  });

  it('a client-chosen sentAt, an extra key, a missing key, a wrong schema or values over their limits are refused', async () => {
    await refused(send('asha', 's1', { edit: (w) => {
      delete w[0]!.updateTransforms;
      fieldsOf(w).sentAt = { timestampValue: new Date().toISOString() };
    } }));
    await refused(send('asha', 's2', { edit: (w) => (fieldsOf(w).familyId = { stringValue: 'x' }) }));
    await refused(send('asha', 's3', { edit: (w) => delete fieldsOf(w).userAgent }));
    await refused(send('asha', 's4', { edit: (w) => delete fieldsOf(w).id }));
    await refused(send('asha', 's5', { edit: (w) => (fieldsOf(w).schema = { integerValue: '2' }) }));
    await refused(send('asha', 's6', { rec: { subject: 'x'.repeat(241) } }));
    await refused(send('asha', 's7', { edit: (w) => (fieldsOf(w).appVersion = { stringValue: 'v'.repeat(41) }) }));
    await refused(send('asha', 's8', { edit: (w) => (fieldsOf(w).userAgent = { stringValue: 'u'.repeat(401) }) }));
    await refused(send('asha', 's9', { edit: (w) => (fieldsOf(w).docJson = { stringValue: 'd'.repeat(200_001) }) }));
  });

  it('a files list the function never makes is refused, entry by entry', async () => {
    const entry = (f: Record<string, unknown>) => ({ mapValue: { fields: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, typeof v === 'string' ? { stringValue: v } : Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }])) } });
    const withFiles = (list: Record<string, unknown>[]) => (w: Write[]) => (fieldsOf(w).files = { arrayValue: { values: list.map(entry) } });
    const bad: Record<string, unknown>[] = [
      { name: 'a.txt', type: 'text/html', bytes: 3, chunks: 1 },
      { name: 'a.png', type: 'text/plain', bytes: 3, chunks: 1 },
      { name: 'a.txt.exe', type: 'text/plain', bytes: 3, chunks: 1 },
      { name: '.txt', type: 'text/plain', bytes: 3, chunks: 1 },
      { name: 'a/b.txt', type: 'text/plain', bytes: 3, chunks: 1 },
      { name: 'a.txt', type: 'text/plain', bytes: 0, chunks: 0 },
      { name: 'a.txt', type: 'text/plain', bytes: 3, chunks: 2 },
      { name: 'a.txt', type: 'text/plain', bytes: CHUNK_BYTES + 1, chunks: 1 },
      { name: 'a.txt', type: 'text/plain', bytes: 3.5, chunks: 1 },
      { name: 'a.txt', type: 'text/plain', bytes: 3, chunks: 1, extra: 'x' },
      { name: 'a.txt', type: 'text/plain', bytes: 3 },
      { name: `${'n'.repeat(170)}.txt`, type: 'text/plain', bytes: 3, chunks: 1 },
    ];
    for (const [k, f] of bad.entries()) await refused(send('asha', `bad${k}`, { edit: withFiles([f]) }));
    const t3 = { name: 'a.txt', type: 'text/plain', bytes: 3, chunks: 1 };
    await refused(send('asha', 'four', { edit: withFiles([t3, t3, t3, t3]) }));
    const third = 3 * 1024 * 1024 - 2 * 1_000_000;
    const sum = (last: number) => withFiles([{ ...t3, bytes: 1_000_000, chunks: 2 }, { ...t3, bytes: 1_000_000, chunks: 2 }, { ...t3, bytes: last, chunks: 2 }]);
    await ok(send('asha', 'sum', { edit: sum(third) }));
    await refused(send('asha', 'sum1', { edit: sum(third + 1) }));
  });

  it('chunks: each listed, in range, 700 KiB but the last, the last the rest; nothing added to an earlier message', async () => {
    const big = CHUNK_BYTES + 5;
    const rec = { files: [txtFile(big)] };
    const chunkData = (w: Write[], at: number, n: number) => ((w[at]!.update.fields as Record<string, unknown>).data = { bytesValue: textBytes(n).toString('base64') });
    // A chunk the list does not name, a wrong id, an extra key, data that is not bytes.
    await refused(send('asha', 'c1', { rec, edit: (w) => w.push({ ...w[2]!, update: { name: w[2]!.update.name.replace('/0-0', '/1-0'), fields: { file: { integerValue: '1' }, chunk: { integerValue: '0' }, data: { bytesValue: 'QUJD' } } } }) }));
    await refused(send('asha', 'c2', { rec, edit: (w) => (w[3]!.update.name = w[3]!.update.name.replace('/0-1', '/0-2')) }));
    await refused(send('asha', 'c3', { rec, edit: (w) => ((w[2]!.update.fields as Record<string, unknown>).extra = { booleanValue: true }) }));
    await refused(send('asha', 'c4', { rec, edit: (w) => ((w[2]!.update.fields as Record<string, unknown>).data = { stringValue: 'abc' }) }));
    // The wrong sizes.
    await refused(send('asha', 'c5', { rec, edit: (w) => chunkData(w, 2, 10) }));
    await refused(send('asha', 'c6', { rec, edit: (w) => chunkData(w, 3, 6) }));
    await ok(send('asha', 'c7', { rec }));
    // Added later to the message just stored, by its own sender.
    const later = commitBody(PROJECT, fid('c7'), record('asha', rec), { dayMs: today(), n: 1, precondition: { exists: false } }).writes as Write[];
    const extra = { ...later[3]!, update: { ...later[3]!.update, name: later[3]!.update.name.replace('/0-1', '/0-2') } };
    await refused(commitAs('asha', [extra]));
    await refused(commitAs('asha', [{ ...later[2]!, currentDocument: undefined }]));
    // A chunk under a message that is not there.
    await refused(commitAs('asha', [{ ...later[2]!, update: { ...later[2]!.update, name: later[2]!.update.name.replace(fid('c7'), fid('none')) } }]));
  });

  it('a message without the count write is refused', async () => {
    await refused(send('asha', 'nr1', { edit: (w) => w.splice(1, 1) }));
    await setRate('asha', { last: ts(Date.now() - 60_000), day: ts(today()), n: 1, id: fid('earlier') });
    await refused(send('asha', 'nr2', { keepRate: true, edit: (w) => w.splice(1, 1) }));
  });

  it('five a day: the sixth is refused, the fifth lands, a new day starts at 1', async () => {
    const ago = ts(Date.now() - 60_000);
    const yesterday = ts(today() - DAY_MS);
    await setRate('asha', { last: ago, day: ts(today()), n: 5, id: fid('earlier') });
    await refused(send('asha', 'sixth', { keepRate: true, n: 6 }));
    await refused(send('asha', 'sixth1', { keepRate: true, n: 1 }));
    await setRate('asha', { last: ago, day: ts(today()), n: 4, id: fid('earlier') });
    await refused(send('asha', 'skip', { keepRate: true, n: 6 }));
    await refused(send('asha', 'same', { keepRate: true, n: 4 }));
    await ok(send('asha', 'fifth', { keepRate: true, n: 5 }));
    await setRate('asha', { last: ago, day: yesterday, n: 5, id: fid('earlier') });
    await refused(send('asha', 'newday6', { keepRate: true, n: 6 }));
    await ok(send('asha', 'newday', { keepRate: true, n: 1 }));
  });

  it('30 s apart: a second within 30 s is refused, after 31 s it lands', async () => {
    await setRate('asha', { last: ts(Date.now() - 20_000), day: ts(today()), n: 1, id: fid('earlier') });
    await refused(send('asha', 'gap20', { keepRate: true, n: 2 }));
    await setRate('asha', { last: ts(Date.now() - 31_000), day: ts(today()), n: 1, id: fid('earlier') });
    await ok(send('asha', 'gap31', { keepRate: true, n: 2 }));
  });

  it('two messages on one count write are refused, whichever message it names', async () => {
    for (const named of ['twoA', 'twoB']) {
      await setRate('kabir', null);
      const a = commitBody(PROJECT, fid('twoA'), record('kabir'), { dayMs: today(), n: 1, precondition: { exists: false } }).writes as Write[];
      const b = commitBody(PROJECT, fid('twoB'), record('kabir', { subject: 'copy' }), { dayMs: today(), n: 1, precondition: { exists: false } }).writes as Write[];
      const rate = named === 'twoA' ? a[1]! : b[1]!;
      await refused(commitAs('kabir', [a[0]!, b[0]!, rate]));
    }
    expect(await s.peekIds('feedback')).toEqual([]);
  });

  it('the count write: its own uid, the server\'s time, today, and the message id', async () => {
    await refused(send('asha', 'r1', { edit: (w) => {
      delete w[1]!.updateTransforms;
      w[1]!.update.fields.last = { timestampValue: new Date().toISOString() };
    } }));
    await refused(send('asha', 'r2', { edit: (w) => (w[1]!.update.fields.day = { timestampValue: new Date(today() - DAY_MS).toISOString() }) }));
    await refused(send('asha', 'r3', { edit: (w) => (w[1]!.update.fields.extra = { integerValue: '1' }) }));
    await refused(send('asha', 'r4', { n: 2 }));
    await refused(send('asha', 'r5', { edit: (w) => (w[1]!.update.fields.id = { stringValue: fid('another') }) }));
    await refused(send('asha', 'r6', { edit: (w) => (w[1]!.update.name = w[1]!.update.name.replace('/asha', '/kabir')) }));
  });

  it('a message id that is not 20 letters and digits is refused', async () => {
    for (const id of ['short', 'A'.repeat(21)]) {
      await setRate('asha', null);
      const w = commitBody(PROJECT, id, record('asha'), { dayMs: today(), n: 1, precondition: { exists: false } }).writes;
      await refused(commitAs('asha', w));
    }
  });

  it('nothing is updated: not the message, not a chunk, by the sender or the admin', async () => {
    await ok(send('asha', 'u1', { rec: { files: [txtFile(3)] } }));
    const id = fid('u1');
    for (const who of ['asha', 'zoya'] as const) {
      await assertFails(patch(s.db(who), `feedback/${id}`, { subject: 'changed' }));
      await assertFails(set(s.db(who), `feedback/${id}`, { subject: 'changed' }));
      await assertFails(patch(s.db(who), `feedback/${id}/files/0-0`, { chunk: 0 }));
    }
    // The same commit again (no precondition) is an update: refused.
    await setRate('asha', null);
    const again = commitBody(PROJECT, id, record('asha', { subject: 'changed', files: [txtFile(3)] }), { dayMs: today(), n: 1, precondition: { exists: false } }).writes as Write[];
    delete again[0]!.currentDocument;
    await refused(commitAs('asha', again));
    expect((await s.peek(`feedback/${id}`))!.subject).toBe('Brown spots');
  });
});

// ---- Part 3: reads, lists and deletes ----

describe('feedback rules: who reads and deletes', () => {
  const seedTwo = async () => {
    await ok(send('asha', 'mine', { rec: { files: [txtFile(3)] } }));
    await ok(send('kabir', 'his', { rec: { files: [txtFile(3)] } }));
  };

  it('the sender gets and lists their own and nobody else\'s', async () => {
    await seedTwo();
    const asha = s.db('asha');
    await assertSucceeds(get(asha, `feedback/${fid('mine')}`));
    await assertSucceeds(list(asha, 'feedback', fs.where('senderUid', '==', 'asha')));
    await assertSucceeds(get(asha, `feedback/${fid('mine')}/files/0-0`));
    await assertSucceeds(list(asha, `feedback/${fid('mine')}/files`));
    await assertFails(get(asha, `feedback/${fid('his')}`));
    await assertFails(get(asha, `feedback/${fid('his')}/files/0-0`));
    await assertFails(list(asha, 'feedback'));
    await assertFails(list(asha, 'feedback', fs.where('senderUid', '==', 'kabir')));
    await assertFails(list(asha, 'feedback', fs.orderBy('sentAt', 'desc'), fs.limit(25)));
    // A message that is not there: refused, so the function reads "not stored".
    await assertFails(get(asha, `feedback/${fid('nothere')}`));
    for (const db of [s.db('meher'), s.anon()]) {
      await assertFails(get(db, `feedback/${fid('mine')}`));
      await assertFails(list(db, 'feedback', fs.where('senderUid', '==', 'asha')));
    }
  });

  it('the admin gets and lists all, newest first', async () => {
    await seedTwo();
    const zoya = s.db('zoya');
    await assertSucceeds(get(zoya, `feedback/${fid('his')}`));
    const page = await assertSucceeds(list(zoya, 'feedback', fs.orderBy('sentAt', 'desc'), fs.limit(25)));
    expect(page.docs.map((d) => d.id)).toEqual([fid('his'), fid('mine')]);
    expect(page.docs.map((d) => d.data().id)).toEqual([fid('his'), fid('mine')]);
    await assertSucceeds(get(zoya, `feedback/${fid('his')}/files/0-0`));
    await assertSucceeds(list(zoya, `feedback/${fid('his')}/files`));
  });

  it('the sender deletes their own chunks, then the message; a stranger cannot', async () => {
    await seedTwo();
    const mine = fid('mine');
    for (const db of [s.db('kabir'), s.db('meher'), s.anon()]) {
      await assertFails(del(db, `feedback/${mine}/files/0-0`));
      await assertFails(del(db, `feedback/${mine}`));
    }
    await assertSucceeds(del(s.db('asha'), `feedback/${mine}/files/0-0`));
    await assertSucceeds(del(s.db('asha'), `feedback/${mine}`));
    expect(await s.peek(`feedback/${mine}`)).toBeNull();
    expect(await s.peekIds(`feedback/${mine}/files`)).toEqual([]);
    // The admin removes any.
    await assertSucceeds(del(s.db('zoya'), `feedback/${fid('his')}/files/0-0`));
    await assertSucceeds(del(s.db('zoya'), `feedback/${fid('his')}`));
  });

  it('the count: read by its owner and the admin; deleted by its owner only when a day old, by the admin any time', async () => {
    await setRate('asha', { last: ts(Date.now() - 60_000), day: ts(today()), n: 1, id: fid('earlier') });
    await assertSucceeds(get(s.db('asha'), 'feedbackRate/asha'));
    await assertSucceeds(get(s.db('zoya'), 'feedbackRate/asha'));
    await assertFails(get(s.db('kabir'), 'feedbackRate/asha'));
    await assertFails(list(s.db('asha'), 'feedbackRate'));
    await assertFails(del(s.db('asha'), 'feedbackRate/asha'));
    await assertFails(del(s.db('kabir'), 'feedbackRate/asha'));
    await assertSucceeds(del(s.db('zoya'), 'feedbackRate/asha'));
    await setRate('asha', { last: ts(Date.now() - DAY_MS - 60_000), day: ts(today() - DAY_MS), n: 3, id: fid('earlier') });
    await assertFails(del(s.db('kabir'), 'feedbackRate/asha'));
    await assertSucceeds(del(s.db('asha'), 'feedbackRate/asha'));
  });
});
