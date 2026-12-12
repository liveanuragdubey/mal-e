// @vitest-environment node
// The feedback function's handler: GET, every refusal with its status and reason, the order of steps,
// mail on and off, and the log. Firestore, Resend and Google's keys are stand-ins (testkit.ts).
// Node environment: the token check needs crypto.subtle, which jsdom does not give.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { DailyLimiter, MAX_BODY_BYTES, MAX_MAIL_BYTES, MAX_TEXT, MAX_TOTAL_BYTES, REASON, isKnownReason } from '../../src/feedback/core';
import { DEFAULT_FROM, MAIL_TIMEOUT_MS, RESEND_URL, createFeedback, readCapped, type Env, type LogLine } from './handler';
import { FIRESTORE_TIMEOUT_MS, firestoreMembers } from './members';
import { googleKeySource } from './token';
import { INBOX, NOW_MS, PEOPLE, PROJECT, SENDER_EMAIL, SENDER_NAME, makeKeys, services, signToken, type World } from './testkit';

const MAIL_ON: Env = { RESEND_API_KEY: 're_test_key', FEEDBACK_TO: INBOX, FIREBASE_PROJECT_ID: PROJECT };
const MAIL_OFF: Env = { FIREBASE_PROJECT_ID: PROJECT };
const SECRET_TEXT = 'The secret words of the message';
const DOC = {
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: SECRET_TEXT }, { type: 'text', text: ' <b>bold</b>', marks: [{ type: 'bold' }] }] },
    { type: 'rawHtml', content: [{ type: 'text', text: '<iframe src="x">' }] },
  ],
};

let keys: Awaited<ReturnType<typeof makeKeys>>;
let token: string;
beforeAll(async () => {
  keys = await makeKeys();
  token = await signToken(keys.pair.privateKey);
});

type Opts = { env?: Env; limiter?: DailyLimiter; clock?: { now: number }; id?: string; mailTimeoutMs?: number; keys?: ReturnType<typeof googleKeySource> };

function setup(world: World = PEOPLE, opts: Opts = {}) {
  const svc = services(world);
  const fetchMock = vi.fn(svc.fetch);
  const logs: LogLine[] = [];
  const clock = opts.clock ?? { now: NOW_MS };
  const api = createFeedback({
    env: () => opts.env ?? MAIL_ON,
    keys: opts.keys ?? keys.source,
    fetch: fetchMock as unknown as typeof fetch,
    now: () => clock.now,
    limiter: opts.limiter ?? new DailyLimiter(),
    newId: opts.id ? () => opts.id! : undefined,
    mailTimeoutMs: opts.mailTimeoutMs ?? 30,
    log: (l) => logs.push(l),
  });
  return { api, svc, fetchMock, logs, clock };
}

const b64 = (bytes: number) => Buffer.alloc(bytes, 7).toString('base64');
const png = (bytes: number) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(bytes - 8, 7)]).toString('base64');
const text = (bytes: number) => Buffer.alloc(bytes, 65).toString('base64');

const BODY = {
  subject: 'Secret subject',
  doc: DOC,
  attachments: [{ name: 'shot.png', type: 'image/png', data: png(1000) }],
  meta: { appVersion: '0.9.0', userAgent: 'Mozilla/5.0 (iPhone) Safari' },
};

function post(body: unknown, auth: string | null = `Bearer ${token}`, headers: Record<string, string> = {}) {
  const h: Record<string, string> = { 'content-type': 'application/json', 'user-agent': 'TestPhone/1.0', ...headers };
  if (auth) h.authorization = auth;
  return new Request('https://mal-e.example/api/feedback', { method: 'POST', headers: h, body: typeof body === 'string' ? body : JSON.stringify(body) });
}

const reasonOf = async (r: Response) => ((await r.json()) as { reason?: string }).reason;

describe('GET and other methods', () => {
  it('GET answers configured true once the project id is set, and nothing else', async () => {
    for (const env of [MAIL_ON, MAIL_OFF]) {
      const res = await setup(PEOPLE, { env }).api.GET();
      const t = await res.text();
      expect(JSON.parse(t)).toEqual({ configured: true });
      expect(t).not.toContain(INBOX);
      expect(t).not.toContain('re_test_key');
    }
    expect(await (await setup(PEOPLE, { env: { RESEND_API_KEY: 'k', FEEDBACK_TO: INBOX } }).api.GET()).json()).toEqual({ configured: false });
    expect(await (await setup(PEOPLE, { env: { FIREBASE_PROJECT_ID: '  ' } }).api.GET()).json()).toEqual({ configured: false });
  });

  it('handle: GET and POST go to the handler; PUT, DELETE and PATCH answer 405 with Allow', async () => {
    const { api, fetchMock } = setup();
    expect(await (await api.handle(new Request('https://x/api/feedback'))).json()).toEqual({ configured: true });
    expect((await api.handle(post(BODY))).status).toBe(200);
    for (const method of ['PUT', 'DELETE', 'PATCH']) {
      const res = await api.handle(new Request('https://x/api/feedback', { method, body: method === 'DELETE' ? undefined : '{}' }));
      expect(res.status, method).toBe(405);
      expect(res.headers.get('allow')).toBe('GET, POST');
    }
    expect(fetchMock.mock.calls.filter((c) => String(c[0]).includes(':commit'))).toHaveLength(1);
  });
});

describe('every refusal: its status and one of REASON\'s texts, nothing stored, nothing mailed', () => {
  it('not set up: 503 configured false, nothing fetched', async () => {
    const { api, fetchMock, logs } = setup(PEOPLE, { env: { RESEND_API_KEY: 'k', FEEDBACK_TO: INBOX } });
    const res = await api.POST(post(BODY));
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ ok: false, configured: false });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(logs).toEqual([{ status: 503, stored: false, mailed: false, files: 0 }]);
  });

  it('401 not signed in: no token, junk, Basic, another project, expired, a forged signature', async () => {
    const { api, fetchMock } = setup();
    const other = await signToken(keys.pair.privateKey, { aud: 'other' });
    const expired = await signToken(keys.pair.privateKey, { iat: Math.floor(NOW_MS / 1000) - 7200, exp: Math.floor(NOW_MS / 1000) - 3600 });
    const stranger = await makeKeys();
    const forged = await signToken(stranger.pair.privateKey);
    for (const auth of [null, 'Bearer nonsense', `Basic ${token}`, `Bearer ${other}`, `Bearer ${expired}`, `Bearer ${forged}`]) {
      const res = await api.POST(post(BODY, auth));
      expect(res.status, String(auth).slice(0, 12)).toBe(401);
      expect(await reasonOf(res)).toBe(REASON.notSignedIn);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("502 when Google's keys cannot be had: never 401", async () => {
    for (const keysFetch of [
      async () => new Response('x', { status: 500 }),
      async () => new Response('<html>', { status: 200 }),
      async () => {
        throw new TypeError('fetch failed');
      },
    ]) {
      const { api, svc } = setup(PEOPLE, { keys: googleKeySource(keysFetch as unknown as typeof fetch, () => NOW_MS) });
      const res = await api.POST(post(BODY));
      expect(res.status).toBe(502);
      expect(await reasonOf(res)).toBe(REASON.signInCheck);
      expect(svc.commits).toHaveLength(0);
    }
  });

  it('413 and 400 over the body and its limits, before any Firestore call', async () => {
    const { api, fetchMock } = setup();
    const cases: [unknown, number, string][] = [
      [{ ...BODY, subject: 'x'.repeat(121) }, 413, REASON.subjectLong],
      [{ ...BODY, doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'a'.repeat(MAX_TEXT + 1) }] }] } }, 413, REASON.textLong],
      [{ ...BODY, attachments: [1, 2, 3, 4].map((i) => ({ name: `${i}.png`, type: 'image/png', data: png(20) })) }, 413, REASON.tooManyFiles],
      [{ ...BODY, attachments: [{ name: 'big.pdf', type: 'application/pdf', data: b64(MAX_TOTAL_BYTES + 3) }] }, 413, REASON.tooLarge],
      [{ ...BODY, attachments: [{ name: 'a.txt', type: 'text/plain', data: text(2 * 1024 * 1024) }, { name: 'b.txt', type: 'text/plain', data: text(1024 * 1024 + 3) }] }, 413, REASON.tooLarge],
      [{ ...BODY, attachments: [{ name: 'clip.mp4', type: 'video/mp4', data: b64(12) }] }, 413, REASON.fileType],
      [{ ...BODY, attachments: [{ name: 'x.svg', type: 'image/svg+xml', data: b64(12) }] }, 413, REASON.fileType],
      [{ ...BODY, attachments: [{ name: 'a.png', type: 'image/png', data: Buffer.from('<html><body>hi</body></html>').toString('base64') }] }, 413, REASON.fileMismatch],
      [{ ...BODY, attachments: [{ name: 'a.txt', type: 'text/plain', data: Buffer.from([0x6f, 0, 0x6b]).toString('base64') }] }, 413, REASON.fileMismatch],
      [{ ...BODY, attachments: [{ name: 'a.txt', type: 'text/plain', data: '' }] }, 400, REASON.fileEmpty],
      [{ ...BODY, attachments: [{ name: 'a.txt', type: 'text/plain', data: 'not base64!' }] }, 400, REASON.filesUnreadable],
      [{ ...BODY, attachments: [{ name: 'a.txt', type: 'text/plain' }] }, 400, REASON.filesUnreadable],
      [{ ...BODY, attachments: 'files' }, 400, REASON.filesUnreadable],
      [{ ...BODY, doc: '<p>html</p>' }, 400, REASON.unreadable],
      [{ ...BODY, doc: { type: 'paragraph' } }, 400, REASON.unreadable],
      [{ ...BODY, id: 'short' }, 400, REASON.unreadable],
      [{ ...BODY, id: 'A'.repeat(19) + '/' }, 400, REASON.unreadable],
      [{ ...BODY, id: 12345 }, 400, REASON.unreadable],
      ['<p>hi</p>', 400, REASON.unreadable],
      ['[1,2]', 400, REASON.unreadable],
    ];
    for (const [body, status, reason] of cases) {
      const res = await api.POST(post(body));
      expect(res.status, reason).toBe(status);
      expect(await reasonOf(res)).toBe(reason);
      expect(isKnownReason(reason)).toBe(true);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('413 too large: a declared length over the cap, and a body over it while it streams', async () => {
    const { api, fetchMock } = setup();
    const declared = await api.POST(post(BODY, `Bearer ${token}`, { 'content-length': String(MAX_BODY_BYTES + 1) }));
    expect(declared.status).toBe(413);
    expect(await reasonOf(declared)).toBe(REASON.tooLarge);
    // A body with no declared length, streamed in pieces past the cap: the read stops there.
    let pulled = 0;
    const piece = new Uint8Array(1024 * 1024).fill(32);
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled += 1;
        if (pulled > 50) c.close();
        else c.enqueue(piece);
      },
    });
    const req = new Request('https://x/api/feedback', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: stream, duplex: 'half' } as RequestInit);
    const res = await api.POST(req);
    expect(res.status).toBe(413);
    expect(await reasonOf(res)).toBe(REASON.tooLarge);
    expect(pulled).toBeLessThan(10);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('readCapped: the text under the cap, too-large past it', async () => {
    expect(await readCapped(new Request('https://x', { method: 'POST', body: 'नमस्ते' }), 100)).toBe('नमस्ते');
    expect(await readCapped(new Request('https://x', { method: 'POST', body: 'x'.repeat(101) }), 100)).toBe('too-large');
    expect(await readCapped(new Request('https://x'), 100)).toBe('');
  });

  it('403 not a member: no members and no admins document; nothing stored', async () => {
    const stranger = await signToken(keys.pair.privateKey, { sub: 'stranger' });
    const { api, svc } = setup();
    const res = await api.POST(post(BODY, `Bearer ${stranger}`));
    expect(res.status).toBe(403);
    expect(await reasonOf(res)).toBe(REASON.notMember);
    expect(svc.order).toEqual(['members', 'admins']);
    expect(svc.commits).toHaveLength(0);
    expect(svc.mails).toHaveLength(0);
  });

  it('502 when the account check does not answer plainly', async () => {
    for (const firestore of ['down', 500, 429] as const) {
      const { api, svc } = setup({ ...PEOPLE, firestore });
      const res = await api.POST(post(BODY));
      expect(res.status).toBe(502);
      const t = await res.text();
      expect(JSON.parse(t)).toEqual({ ok: false, reason: REASON.accountCheck });
      expect(t).not.toContain('secret-detail');
      expect(svc.commits).toHaveLength(0);
    }
    const slow = firestoreMembers(services({ ...PEOPLE, firestore: 'slow' }).fetch, 20);
    expect(await slow({ projectId: PROJECT, uid: 'user-1', idToken: token })).toEqual({ ok: false, why: 'unreachable' });
    expect(FIRESTORE_TIMEOUT_MS).toBe(5_000);
  });

  it('413 mail too long, though the text is under its limit, with mail on and off alike', async () => {
    const href = `https://example.com/${'x'.repeat(1_880)}`;
    const link = { type: 'text', text: 'a', marks: [{ type: 'link', attrs: { href } }] };
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: Array.from({ length: 120 }, () => link) }] };
    for (const env of [MAIL_ON, MAIL_OFF]) {
      const { api, svc } = setup(PEOPLE, { env });
      const res = await api.POST(post({ ...BODY, doc }));
      expect(res.status).toBe(413);
      expect(await reasonOf(res)).toBe(REASON.mailLong);
      expect(svc.commits).toHaveLength(0);
    }
    expect(MAX_MAIL_BYTES).toBe(200 * 1024);
  });

  it('429: the gap, five a day and the instance cap, each with its own reason', async () => {
    const clock = { now: NOW_MS };
    const { api } = setup(PEOPLE, { clock });
    expect((await api.POST(post(BODY))).status).toBe(200);
    clock.now += 29_000;
    const gap = await api.POST(post(BODY));
    expect(gap.status).toBe(429);
    expect(await reasonOf(gap)).toBe(REASON.gap);
    for (let k = 0; k < 4; k++) {
      clock.now += 31_000;
      expect((await api.POST(post(BODY))).status).toBe(200);
    }
    clock.now += 31_000;
    const daily = await api.POST(post(BODY));
    expect(daily.status).toBe(429);
    expect(await reasonOf(daily)).toBe(REASON.daily);
    const other = await signToken(keys.pair.privateKey, { sub: 'user-2' });
    expect((await api.POST(post(BODY, `Bearer ${other}`))).status).toBe(200);

    const full = new DailyLimiter();
    for (let k = 0; k < 40; k++) expect(full.reserve(`u${k}`, NOW_MS).ok).toBe(true);
    const busy = await setup(PEOPLE, { limiter: full }).api.POST(post(BODY));
    expect(busy.status).toBe(429);
    expect(await reasonOf(busy)).toBe(REASON.busy);
  });

  it('eight sends at once from one account: one is stored, seven wait for the gap', async () => {
    const { api, svc } = setup({ ...PEOPLE, mailDelayMs: 20 });
    const results = await Promise.all(Array.from({ length: 8 }, () => api.POST(post(BODY))));
    expect(results.map((r) => r.status).sort()).toEqual([200, 429, 429, 429, 429, 429, 429, 429]);
    expect(svc.commits).toHaveLength(1);
  });
});

describe('the order of steps and the sender', () => {
  it('sign-in, body, limits, then members, the count, the commit and the mail, each with the caller\'s token and a timeout', async () => {
    const { api, svc } = setup();
    const res = await api.POST(post(BODY));
    expect(await res.json()).toEqual({ ok: true, stored: true, mailed: true });
    expect(svc.order).toEqual(['members', 'rate', 'commit', 'mail']);
    expect(svc.memberCalls.map((c) => c.url)).toEqual([`https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents/members/user-1`]);
    for (const c of [...svc.memberCalls, ...svc.rateCalls, ...svc.commits]) {
      expect(new Headers(c.init.headers).get('authorization')).toBe(`Bearer ${token}`);
      expect(c.init.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it('an admin with no members document is a member', async () => {
    const admin = await signToken(keys.pair.privateKey, { sub: 'admin-1' });
    const { api, svc } = setup();
    expect((await api.POST(post(BODY, `Bearer ${admin}`))).status).toBe(200);
    expect(svc.order).toEqual(['members', 'admins', 'rate', 'commit', 'mail']);
  });

  it('the timeouts: 5 s for each read, 10 s for the commit and the mail', async () => {
    const spy = vi.spyOn(AbortSignal, 'timeout');
    try {
      const { api } = setup(PEOPLE, { mailTimeoutMs: MAIL_TIMEOUT_MS });
      await api.POST(post(BODY));
      expect(spy.mock.calls.map((c) => c[0])).toEqual([5_000, 5_000, 10_000, 10_000]);
    } finally {
      spy.mockRestore();
    }
  });

  it('the name and e-mail come from the token only, never the body', async () => {
    const { api, svc } = setup();
    await api.POST(post({ ...BODY, senderName: 'Forged Name', meta: { ...BODY.meta, email: 'forged@example.com', senderName: 'Forged Name' }, reply_to: 'forged@example.com' }));
    const fields = svc.commits[0]!.body.writes[0]!.update.fields;
    expect(fields.senderName).toEqual({ stringValue: SENDER_NAME });
    expect(fields.senderEmail).toEqual({ stringValue: SENDER_EMAIL });
    expect(svc.mails[0]!.body.reply_to).toBe(SENDER_EMAIL);
    expect(JSON.stringify(svc.commits[0]!.body) + JSON.stringify(svc.mails[0]!.body)).not.toMatch(/forged|Forged/);
  });

  it("the token's name exactly as it is (not trimmed, not cut), '' when missing; email_verified, false when missing", async () => {
    const long = `  ${'N'.repeat(90)}  `;
    const a = setup();
    await a.api.POST(post(BODY, `Bearer ${await signToken(keys.pair.privateKey, { name: long, email_verified: true })}`));
    const fa = a.svc.commits[0]!.body.writes[0]!.update.fields;
    expect(fa.senderName).toEqual({ stringValue: long });
    expect(fa.senderEmailVerified).toEqual({ booleanValue: true });
    const b = setup();
    await b.api.POST(post(BODY, `Bearer ${await signToken(keys.pair.privateKey, { name: undefined, email: undefined })}`));
    const fb = b.svc.commits[0]!.body.writes[0]!.update.fields;
    expect(fb.senderName).toEqual({ stringValue: '' });
    expect(fb.senderEmail).toEqual({ stringValue: '' });
    expect(fb.senderEmailVerified).toEqual({ booleanValue: false });
    // No address: no reply_to, and the mail says so.
    expect(b.svc.mails[0]!.body.reply_to).toBeUndefined();
    expect(String(b.svc.mails[0]!.body.text)).toContain('Account e-mail: none on the account');
  });
});

describe('mail on and off', () => {
  it('mail on: stored, then mailed through Resend with the fixed template', async () => {
    const { api, svc, logs } = setup();
    const res = await api.POST(post(BODY));
    expect(res.status).toBe(200);
    const t = await res.text();
    expect(JSON.parse(t)).toEqual({ ok: true, stored: true, mailed: true });
    expect(t).not.toContain(INBOX);
    expect(svc.mails).toHaveLength(1);
    const mail = svc.mails[0]!;
    expect(mail.url).toBe(RESEND_URL);
    expect(new Headers(mail.init.headers).get('authorization')).toBe('Bearer re_test_key');
    const b = mail.body;
    expect(b.to).toEqual([INBOX]);
    expect(b.from).toBe(DEFAULT_FROM);
    expect(b.subject).toBe('Mal-E feedback: Secret subject');
    expect(b.attachments).toEqual([{ filename: 'shot.png', content: png(1000), content_type: 'image/png' }]);
    const html = String(b.html);
    const plain = String(b.text);
    for (const field of ['Mal-E feedback', SENDER_NAME, SENDER_EMAIL, '(not verified)', '0.9.0', 'Mozilla/5.0 (iPhone) Safari', '30 Nov 2026', 'IST', 'shot.png']) {
      expect(html).toContain(field);
      expect(plain).toContain(field);
    }
    expect(html).toContain('<strong> &lt;b&gt;bold&lt;/b&gt;</strong>');
    expect(html).not.toMatch(/iframe|<b>/);
    expect(html + plain).not.toMatch(/Orenda|(?<!font-)[Ff]amily/);
    expect(logs).toEqual([{ status: 200, stored: true, mailed: true, files: 1 }]);
  });

  it('mail off: stored, 200 mailed false, Resend never called', async () => {
    for (const env of [MAIL_OFF, { ...MAIL_ON, RESEND_API_KEY: '' }, { ...MAIL_ON, FEEDBACK_TO: ' ' }]) {
      const { api, svc, fetchMock, logs } = setup(PEOPLE, { env });
      const res = await api.POST(post(BODY));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, stored: true, mailed: false });
      expect(svc.commits).toHaveLength(1);
      expect(fetchMock.mock.calls.some((c) => String(c[0]) === RESEND_URL)).toBe(false);
      expect(logs).toEqual([{ status: 200, stored: true, mailed: false, files: 1 }]);
    }
  });

  it('FEEDBACK_FROM when set; the user agent from the request when meta has none', async () => {
    const { api, svc } = setup(PEOPLE, { env: { ...MAIL_ON, FEEDBACK_FROM: 'Mal-E <feedback@example.com>' } });
    await api.POST(post({ ...BODY, meta: {} }));
    expect(svc.mails[0]!.body.from).toBe('Mal-E <feedback@example.com>');
    expect(String(svc.mails[0]!.body.text)).toContain('TestPhone/1.0');
  });

  it('a mail that fails after the store: 200 stored, mailed false, the slot kept', async () => {
    for (const mail of [422, 500, 'down', 'slow'] as const) {
      const { api, svc, logs } = setup({ ...PEOPLE, mail });
      const res = await api.POST(post(BODY));
      expect(res.status, String(mail)).toBe(200);
      const t = await res.text();
      expect(JSON.parse(t)).toEqual({ ok: true, stored: true, mailed: false });
      expect(t).not.toMatch(/secret-detail|inbox@/);
      expect(svc.commits).toHaveLength(1);
      expect(logs).toEqual([{ status: 200, stored: true, mailed: false, files: 1, upstream: typeof mail === 'number' ? mail : 0 }]);
      const next = await api.POST(post(BODY));
      expect(next.status).toBe(429);
      expect(await reasonOf(next)).toBe(REASON.gap);
    }
  });
});

describe('the log holds nothing of the message', () => {
  it('numbers and booleans only, on every way out', async () => {
    const all: LogLine[] = [];
    const worlds: World[] = [PEOPLE, { ...PEOPLE, store: 403 }, { ...PEOPLE, store: 'down' }, { ...PEOPLE, mail: 500 }, { ...PEOPLE, mail: 'slow' }, { ...PEOPLE, firestore: 500 }, { ...PEOPLE, rate: 500 }, { members: [] }];
    for (const world of worlds) {
      const { api, logs } = setup(world);
      await api.POST(post({ ...BODY, attachments: [{ name: 'secret-name.txt', type: 'text/plain', data: text(50) }] }));
      await api.POST(post(BODY, null));
      all.push(...logs);
    }
    expect(all.length).toBe(worlds.length * 2);
    for (const line of all) {
      expect(Object.keys(line).every((k) => ['status', 'stored', 'mailed', 'files', 'earlier', 'upstream'].includes(k))).toBe(true);
      for (const v of Object.values(line)) expect(['number', 'boolean']).toContain(typeof v);
    }
    const joined = JSON.stringify(all);
    for (const secret of [SECRET_TEXT, 'Secret subject', 'secret-name', SENDER_EMAIL, SENDER_NAME, INBOX, 'PERMISSION_DENIED', 'Mozilla', token.slice(0, 20)]) {
      expect(joined).not.toContain(secret);
    }
  });

  it('the default log is one console.log line with fn feedback', async () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const svc = services(PEOPLE);
      const api = createFeedback({ env: () => MAIL_OFF, keys: keys.source, fetch: svc.fetch, now: () => NOW_MS, limiter: new DailyLimiter() });
      await api.POST(post(BODY));
      expect(spy.mock.calls).toEqual([[JSON.stringify({ fn: 'feedback', status: 200, stored: true, mailed: false, files: 1 })]]);
    } finally {
      spy.mockRestore();
    }
  });
});
