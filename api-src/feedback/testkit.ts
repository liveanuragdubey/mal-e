// Test helpers for the feedback function (after Orenda's src/ui/feedback/server/testkit.ts): a key pair
// made in the test, tokens signed with it, and one fetch that stands in for Firestore's REST API and for
// Resend. Nothing here leaves the machine. Made-up people only. Imported by the unit tests beside it and
// by tests-rules/feedback.test.ts (keys and tokens only).

import type { KeySource } from './token';

export const PROJECT = 'demo-mal-e';
/** 30 Nov 2026, 12:00 in India. */
export const NOW_MS = Date.UTC(2026, 10, 30, 6, 30);
/** The address a copy goes to in the tests. */
export const INBOX = 'inbox@example.com';
/** The sender's address in the default token. */
export const SENDER_EMAIL = 'someone@example.com';
export const SENDER_NAME = 'Asha Rao';

export async function makeKeys() {
  const pair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const source: KeySource = async (kid) => (kid === 'k1' ? pair.publicKey : null);
  return { pair, source };
}

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');

/** A Firebase-shaped ID token signed with the test key. A claim given as undefined is left out. */
export async function signToken(key: CryptoKey, claims: Record<string, unknown> = {}, header: Record<string, unknown> = {}, nowMs = NOW_MS) {
  const nowS = Math.floor(nowMs / 1000);
  const h = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT', ...header });
  const p = b64({
    aud: PROJECT,
    iss: `https://securetoken.google.com/${PROJECT}`,
    sub: 'user-1',
    iat: nowS - 60,
    exp: nowS + 3600,
    name: SENDER_NAME,
    email: SENDER_EMAIL,
    ...claims,
  });
  const sig = await crypto.subtle.sign({ name: 'RSASSA-PKCS1-v1_5' }, key, new TextEncoder().encode(`${h}.${p}`));
  return `${h}.${p}.${Buffer.from(sig).toString('base64url')}`;
}

// ---- A stand-in for Firestore's REST API and for Resend, behind one fetch ----

export interface World {
  /** uids with a members/{uid} document. */
  members?: string[];
  /** uids with an admins/{uid} document. */
  admins?: string[];
  /** The membership reads: this status to everything, a throw ('down'), or a wait for the abort ('slow'). */
  firestore?: number | 'down' | 'slow';
  /** Resend's answer status (200 by default), a throw ('down'), or 'slow' to wait for the abort. */
  mail?: number | 'down' | 'slow';
  /** Resend answers after this many milliseconds. */
  mailDelayMs?: number;
  /** The commit: 200 by default, another status, a throw ('down') or a wait for the abort ('slow'). */
  store?: number | 'down' | 'slow';
  /** feedbackRate/{uid} as read before the commit: none (404) by default, the document, a status, or 'down'. */
  rate?: { lastMs: number; dayMs: number; n: number } | number | 'down';
  /** A commit for a message id already held is refused with this status (409 by default; the rules may answer 403). */
  duplicate?: number;
  /** Message ids stored before the test began. */
  held?: string[];
}

export interface Call {
  url: string;
  init: RequestInit;
}

/** One write of a Firestore REST commit, as the store sends it. */
export interface CommitWrite {
  update: { name: string; fields: Record<string, any> };
  updateTransforms?: { fieldPath: string; setToServerValue: string }[];
  currentDocument?: Record<string, unknown>;
}

const waitForAbort = (signal: AbortSignal | null | undefined) =>
  new Promise<never>((_, reject) => {
    if (!signal) return;
    signal.addEventListener('abort', () => reject(signal.reason ?? new Error('aborted')));
  });

const subOf = (auth: string): string => {
  const payload = auth.replace(/^Bearer\s+/i, '').split('.')[1] ?? '';
  try {
    return String((JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { sub?: unknown }).sub ?? '');
  } catch {
    return '';
  }
};

/** An error answer whose text must never reach the page or the log. */
const LEAK = '{"error":{"message":"inbox@example.com PERMISSION_DENIED secret-detail"}}';

export function services(world: World) {
  const memberCalls: Call[] = [];
  const commits: (Call & { body: { writes: CommitWrite[] } })[] = [];
  const mails: (Call & { body: Record<string, unknown> })[] = [];
  const rateCalls: Call[] = [];
  const storedCalls: Call[] = [];
  const held = new Set(world.held ?? []);
  /** Every request in the order it was made: 'members', 'admins', 'rate', 'commit', 'stored' or 'mail'. */
  const order: string[] = [];
  const FS = 'https://firestore.googleapis.com/';

  const fetchImpl = async (input: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    const url = String(input);
    if (url.startsWith(FS) && url.endsWith('/documents:commit')) {
      order.push('commit');
      const body = JSON.parse(String(init.body)) as { writes: CommitWrite[] };
      commits.push({ url, init, body });
      if (world.store === 'down') throw new TypeError('fetch failed');
      if (world.store === 'slow') return waitForAbort(init.signal);
      const id = body.writes[0]?.update.name.split('/feedback/')[1] ?? '';
      const status = held.has(id) ? (world.duplicate ?? 409) : (world.store ?? 200);
      if (status === 200) held.add(id);
      return status === 200 ? Response.json({ writeResults: [], commitTime: '2026-11-30T06:30:00.000000Z' }) : new Response(LEAK, { status });
    }
    const rateAt = /\/documents\/feedbackRate\/([^/]+)$/.exec(url);
    if (url.startsWith(FS) && rateAt) {
      order.push('rate');
      rateCalls.push({ url, init });
      const r = world.rate;
      if (r === 'down') throw new TypeError('fetch failed');
      if (r === undefined) return new Response('{"error":{"code":404,"status":"NOT_FOUND"}}', { status: 404 });
      if (typeof r === 'number') return new Response(LEAK, { status: r });
      return Response.json({
        name: `projects/x/databases/(default)/documents/feedbackRate/${rateAt[1]}`,
        fields: {
          last: { timestampValue: new Date(r.lastMs).toISOString().replace('Z', '123Z') },
          day: { timestampValue: new Date(r.dayMs).toISOString() },
          n: { integerValue: String(r.n) },
          id: { stringValue: 'PrevMessageId0000000' },
        },
        updateTime: '2026-11-30T06:00:00.000000Z',
      });
    }
    const storedAt = /\/documents\/feedback\/([^/]+)$/.exec(url);
    if (url.startsWith(FS) && storedAt) {
      order.push('stored');
      storedCalls.push({ url, init });
      return held.has(storedAt[1]!)
        ? Response.json({ name: `projects/x/databases/(default)/documents/feedback/${storedAt[1]}`, fields: {} })
        : new Response('{"error":{"code":403,"status":"PERMISSION_DENIED"}}', { status: 403 });
    }
    const memberAt = /\/documents\/(members|admins)\/([^/]+)$/.exec(url);
    if (url.startsWith(FS) && memberAt) {
      const [, col, uid] = memberAt as unknown as [string, 'members' | 'admins', string];
      order.push(col);
      memberCalls.push({ url, init });
      if (world.firestore === 'down') throw new TypeError('fetch failed');
      if (world.firestore === 'slow') return waitForAbort(init.signal);
      if (typeof world.firestore === 'number') return new Response(LEAK, { status: world.firestore });
      // The rules: a caller gets only their own members and admins documents.
      const caller = subOf(new Headers(init.headers).get('authorization') ?? '');
      if (caller !== uid) return new Response('{"error":{"code":403,"status":"PERMISSION_DENIED"}}', { status: 403 });
      const list = col === 'members' ? world.members : world.admins;
      return list?.includes(uid)
        ? Response.json({ name: `projects/x/databases/(default)/documents/${col}/${uid}`, fields: {} })
        : new Response('{"error":{"code":404,"status":"NOT_FOUND"}}', { status: 404 });
    }
    if (url === 'https://api.resend.com/emails') {
      order.push('mail');
      mails.push({ url, init, body: JSON.parse(String(init.body)) as Record<string, unknown> });
      if (world.mail === 'down') throw new TypeError('fetch failed');
      if (world.mail === 'slow') return waitForAbort(init.signal);
      if (world.mailDelayMs) await new Promise((r) => setTimeout(r, world.mailDelayMs));
      const status = world.mail ?? 200;
      return new Response(status === 200 ? '{"id":"email-1"}' : LEAK, { status });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  return { fetch: fetchImpl as unknown as typeof fetch, memberCalls, commits, mails, order, rateCalls, storedCalls, held };
}

/** Two members (user-1, the default token's subject, and user-2) and an admin with no members document. */
export const PEOPLE: World = { members: ['user-1', 'user-2'], admins: ['admin-1'] };
