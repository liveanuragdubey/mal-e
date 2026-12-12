// GET and POST /api/feedback, with everything from outside injected so tests call nobody (ported from
// Orenda's api/_lib/handler.ts). The order of steps: sign-in, body, limits, membership, a limiter slot,
// the sender's count, the store, the mail. Every message is stored in Firestore before any mail goes; a
// store that fails sends nothing. The mail is an extra, sent only when RESEND_API_KEY and FEEDBACK_TO are
// both set. Every reason the page sees comes from REASON, so no text from Resend or Firestore reaches it,
// and the one log line per request holds numbers and booleans only: nothing of the message, the sender,
// the address or a token.

import {
  DailyLimiter,
  MAX_BODY_BYTES,
  MAX_FILES,
  MAX_MAIL_BYTES,
  MAX_SUBJECT,
  MAX_TEXT,
  MAX_TOTAL_BYTES,
  REASON,
  allowedType,
  base64Size,
  isFeedbackId,
  newFeedbackId,
  safeFileName,
  verifiedType,
  type AllowedType,
  type Refusal,
} from '../../src/feedback/core';
import { buildEmail } from './email';
import { FIRESTORE_REST_BASE, FIRESTORE_TIMEOUT_MS, firestoreMembers, type MemberCheck } from './members';
import { docTextLength, docToText } from './render';
import {
  STORE_TIMEOUT_MS,
  cut,
  docJsonOf,
  firestoreFeedbackStore,
  firestoreRateReader,
  firestoreStoredCheck,
  planRate,
  type FeedbackStore,
  type RateReader,
  type StoreResult,
  type StoredCheck,
} from './store';
import { TokenError, verifyIdToken, type KeySource, type VerifiedUser } from './token';

export const RESEND_URL = 'https://api.resend.com/emails';
/** Resend's shared test sender: works before a domain of one's own is verified with Resend. */
export const DEFAULT_FROM = 'Mal-E <onboarding@resend.dev>';
export const MAIL_TIMEOUT_MS = 10_000;

export interface Env {
  RESEND_API_KEY?: string;
  FEEDBACK_TO?: string;
  FEEDBACK_FROM?: string;
  /** The Firebase project the sign-in is checked against and the message is stored in (as api-src/config.ts). */
  FIREBASE_PROJECT_ID?: string;
}

/** The only fields the log line may hold: numbers and booleans. */
export type LogLine = {
  status: number;
  stored: boolean;
  mailed: boolean;
  /** Attachments accepted, 0 when the request was refused before they were read. */
  files: number;
  /** True when a retry found the message stored by an earlier try. */
  earlier?: boolean;
  /** Firestore's or Resend's status when it refused, 0 when it did not answer. */
  upstream?: number;
};

export interface Deps {
  env: () => Env;
  keys: KeySource;
  /** Used for Resend, and for Firestore unless the readers below are given. */
  fetch: typeof fetch;
  now: () => number;
  limiter: DailyLimiter;
  /** Whether the caller is a member. Defaults to the Firestore REST check through `fetch`. */
  members?: MemberCheck;
  /** Where the message is kept. Defaults to the Firestore REST commit through `fetch`. */
  store?: FeedbackStore;
  /** Firestore's REST address for the defaults: Google's, or the emulator's in the rules suite. */
  firestoreBase?: string;
  /** Reads the sender's feedbackRate document. Defaults to the Firestore REST read through `fetch`. */
  rate?: RateReader;
  /** Whether feedback/{id} is already the caller's. Defaults to the Firestore REST read through `fetch`. */
  stored?: StoredCheck;
  /** The message's id when the page sends none. Defaults to 20 secure random characters. */
  newId?: () => string;
  /** For tests: the Resend timeout. */
  mailTimeoutMs?: number;
  log?: (line: LogLine) => void;
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });
}

const trimmed = (v: string | undefined): string => (v ?? '').trim();

/** The project id, '' when it is not set. Storing needs nothing else, so this alone makes the route ready. */
export function projectIdOf(env: Env): string {
  return trimmed(env.FIREBASE_PROJECT_ID);
}

/** Both mail settings: the Resend key and the address the copy goes to. FEEDBACK_FROM is optional. */
export function mailConfigured(env: Env): boolean {
  return Boolean(trimmed(env.RESEND_API_KEY) && trimmed(env.FEEDBACK_TO));
}

/** One line of text, at most max UTF-16 units, never through an emoji. */
function str(v: unknown, max: number): string {
  return typeof v === 'string' ? cut(v.replace(/[\r\n\t]+/g, ' ').trim(), max) : '';
}

/** An address Resend can take as reply_to: no spaces, commas or angle brackets that would add another. */
const REPLY_TO = /^[^\s@<>,;"]+@[^\s@<>,;"]+$/;

const LIMIT_REASON: Record<Refusal, string> = { daily: REASON.daily, gap: REASON.gap, busy: REASON.busy };

/**
 * The request body as text, read while it streams: past `max` bytes the read stops at once, so a body
 * that lies about its length (or has none) cannot fill the function's memory.
 */
export async function readCapped(request: Request, max: number): Promise<string | 'too-large' | 'unreadable'> {
  if (!request.body) return '';
  const reader = request.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel().catch(() => {});
        return 'too-large';
      }
      parts.push(value);
    }
  } catch {
    return 'unreadable';
  }
  return Buffer.concat(parts).toString('utf8');
}

interface Attachment {
  filename: string;
  content: string;
  contentType: AllowedType;
  bytes: number;
}

const utf8 = new TextEncoder();

export function createFeedback(deps: Deps) {
  const log = deps.log ?? ((line: LogLine) => console.log(JSON.stringify({ fn: 'feedback', ...line })));
  const base = deps.firestoreBase ?? FIRESTORE_REST_BASE;
  const members = deps.members ?? firestoreMembers(deps.fetch, FIRESTORE_TIMEOUT_MS, base);
  const store = deps.store ?? firestoreFeedbackStore(deps.fetch, STORE_TIMEOUT_MS, base);
  const rate = deps.rate ?? firestoreRateReader(deps.fetch, FIRESTORE_TIMEOUT_MS, base);
  const storedCheck = deps.stored ?? firestoreStoredCheck(deps.fetch, FIRESTORE_TIMEOUT_MS, base);
  const newId = deps.newId ?? (() => newFeedbackId());
  const mailTimeoutMs = deps.mailTimeoutMs ?? MAIL_TIMEOUT_MS;

  async function GET(): Promise<Response> {
    return json(200, { configured: projectIdOf(deps.env()) !== '' });
  }

  async function POST(request: Request): Promise<Response> {
    // What the log line says about this request; every way out goes through answer().
    const line: LogLine = { status: 0, stored: false, mailed: false, files: 0 };
    const answer = (status: number, body: unknown): Response => {
      line.status = status;
      log({ ...line });
      return json(status, body);
    };
    const fail = (status: number, reason: string) => answer(status, { ok: false, reason });

    const env = deps.env();
    const projectId = projectIdOf(env);
    if (!projectId) return answer(503, { ok: false, configured: false });

    // 1. Who is sending: the verified token, and only the token.
    const m = /^Bearer\s+(\S+)$/i.exec((request.headers.get('authorization') ?? '').trim());
    if (!m) return fail(401, REASON.notSignedIn);
    const idToken = m[1]!;
    let user: VerifiedUser;
    try {
      user = await verifyIdToken(idToken, { projectId, keys: deps.keys, nowMs: deps.now() });
    } catch (e) {
      if (e instanceof TokenError) return fail(401, REASON.notSignedIn);
      // Google's keys did not come (KeysUnavailable), or something unexpected: the person may well be
      // signed in, so never "sign in again".
      return fail(502, REASON.signInCheck);
    }

    // 2. The body: the declared size first, then the real one while it streams.
    const declared = Number(request.headers.get('content-length') ?? '0');
    if (declared > MAX_BODY_BYTES) return fail(413, REASON.tooLarge);
    const raw = await readCapped(request, MAX_BODY_BYTES);
    if (raw === 'too-large') return fail(413, REASON.tooLarge);
    if (raw === 'unreadable') return fail(400, REASON.unreadable);
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('shape');
      body = parsed as Record<string, unknown>;
    } catch {
      return fail(400, REASON.unreadable);
    }

    // The page's draft id: kept with the draft until a send succeeds, so a retry is the same document.
    if (body.id !== undefined && !isFeedbackId(body.id)) return fail(400, REASON.unreadable);
    const pageId = body.id as string | undefined;

    // 3. Limits.
    const subjectRaw = typeof body.subject === 'string' ? body.subject.trim() : '';
    if ([...subjectRaw].length > MAX_SUBJECT) return fail(413, REASON.subjectLong);
    const subject = str(subjectRaw, 1000);
    const doc = body.doc ?? null;
    if (doc !== null && (typeof doc !== 'object' || (doc as { type?: unknown }).type !== 'doc')) return fail(400, REASON.unreadable);
    if (docTextLength(doc) > MAX_TEXT) return fail(413, REASON.textLong);

    // Files: the type is what the bytes prove, and the name gets that type's extension.
    const list = body.attachments ?? [];
    if (!Array.isArray(list)) return fail(400, REASON.filesUnreadable);
    if (list.length > MAX_FILES) return fail(413, REASON.tooManyFiles);
    const files: { name: unknown; type: string; data: string; bytes: number }[] = [];
    let total = 0;
    for (const a of list as Record<string, unknown>[]) {
      if (!a || typeof a !== 'object' || typeof a.data !== 'string' || typeof a.type !== 'string') return fail(400, REASON.filesUnreadable);
      if (!allowedType(a.type)) return fail(413, REASON.fileType);
      const bytes = base64Size(a.data);
      if (bytes === null) return fail(400, REASON.filesUnreadable);
      // The rules keep files of 1 byte and more.
      if (bytes === 0) return fail(400, REASON.fileEmpty);
      total += bytes;
      if (total > MAX_TOTAL_BYTES) return fail(413, REASON.tooLarge);
      files.push({ name: a.name, type: a.type, data: a.data, bytes });
    }
    const attachments: Attachment[] = [];
    for (const f of files) {
      // Text needs every byte checked; the other types need only their first bytes.
      const head = f.type.toLowerCase() === 'text/plain' ? f.data : f.data.slice(0, 24);
      const type = verifiedType(f.type, new Uint8Array(Buffer.from(head, 'base64')));
      if (!type) return fail(413, REASON.fileMismatch);
      attachments.push({ filename: safeFileName(typeof f.name === 'string' ? f.name : '', type), content: f.data, contentType: type, bytes: f.bytes });
    }
    line.files = attachments.length;

    // 4. Only members send: members/{uid} or admins/{uid}, read with the caller's own token.
    const member = await members({ projectId, uid: user.uid, idToken });
    if (!member.ok) return member.why === 'unreachable' ? fail(502, REASON.accountCheck) : fail(403, REASON.notMember);

    const meta = body.meta && typeof body.meta === 'object' && !Array.isArray(body.meta) ? (body.meta as Record<string, unknown>) : {};
    const now = deps.now();
    const appVersion = str(meta.appVersion, 40);
    const userAgent = str(meta.userAgent, 400) || str(request.headers.get('user-agent'), 400);
    // The mail is built whether or not it is sent, so the same message is refused or kept the same way
    // before and after the mail settings exist.
    const mail = buildEmail({
      subject,
      doc,
      senderName: user.name,
      email: user.email,
      emailVerified: user.emailVerified,
      appVersion,
      userAgent,
      sentAtMs: now,
      attachmentNames: attachments.map((a) => ({ name: a.filename, bytes: a.bytes })),
    });
    if (utf8.encode(mail.html).length + utf8.encode(mail.text).length > MAX_MAIL_BYTES) return fail(413, REASON.mailLong);

    const id = pageId ?? newId();
    // A send with the page's own id that is refused may have been stored by an earlier try whose answer
    // was lost: then it is stored, and it is not mailed again.
    const storedBefore = async () => (pageId ? storedCheck({ projectId, id, idToken }).catch(() => false) : false);
    const already = () => {
      line.stored = true;
      line.earlier = true;
      return answer(200, { ok: true, stored: true, mailed: false });
    };

    // 5. Check and count in one step; give the slot back on every way out that did not store.
    const slot = deps.limiter.reserve(user.uid, now);
    if (!slot.ok) {
      if (await storedBefore()) return already();
      return fail(429, LIMIT_REASON[slot.why]);
    }
    // Set only by this request's own commit: a message an earlier try stored gives its slot back.
    let kept = false;
    try {
      // The count the rules hold for every write: read it first, so the page hears the reason.
      const state = await rate({ projectId, uid: user.uid, idToken });
      if (state.kind === 'unreachable') return fail(502, REASON.notSaved);
      const plan = planRate(state, now);
      if (!plan.ok) {
        if (await storedBefore()) return already();
        return fail(429, LIMIT_REASON[plan.why]);
      }

      // 6. Keep it first, with the caller's own token, so the rules check what is written.
      const saved: StoreResult = await store({
        projectId,
        idToken,
        id,
        rate: plan.write,
        record: {
          senderUid: user.uid,
          senderName: user.name,
          senderEmail: user.email,
          senderEmailVerified: user.emailVerified,
          subject,
          text: docToText(doc),
          docJson: docJsonOf(doc),
          appVersion,
          userAgent,
          files: attachments.map((a) => ({ name: a.filename, type: a.contentType, data: a.content, bytes: a.bytes })),
        },
      }).catch((): StoreResult => ({ ok: false, why: 'unreachable' }));
      if (!saved.ok) {
        if (await storedBefore()) return already();
        line.upstream = saved.why === 'unreachable' ? 0 : (saved.status ?? 0);
        return fail(502, REASON.notSaved);
      }
      line.stored = true;
      kept = true;

      // 7. Then mail a copy, when mail is set up. The message is safe, so a mail that fails still answers ok.
      if (!mailConfigured(env)) return answer(200, { ok: true, stored: true, mailed: false });
      const payload: Record<string, unknown> = {
        from: trimmed(env.FEEDBACK_FROM) || DEFAULT_FROM,
        to: [trimmed(env.FEEDBACK_TO)],
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
      };
      if (REPLY_TO.test(user.email)) payload.reply_to = user.email;
      if (attachments.length) payload.attachments = attachments.map((a) => ({ filename: a.filename, content: a.content, content_type: a.contentType }));
      let res: Response;
      try {
        res = await deps.fetch(RESEND_URL, {
          method: 'POST',
          headers: { authorization: `Bearer ${trimmed(env.RESEND_API_KEY)}`, 'content-type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(mailTimeoutMs),
        });
      } catch {
        line.upstream = 0;
        return answer(200, { ok: true, stored: true, mailed: false });
      }
      try {
        await res.body?.cancel();
      } catch {
        /* already read or closed */
      }
      if (!res.ok) {
        line.upstream = res.status;
        return answer(200, { ok: true, stored: true, mailed: false });
      }
      line.mailed = true;
      return answer(200, { ok: true, stored: true, mailed: true });
    } finally {
      if (!kept) deps.limiter.release(slot.ticket);
    }
  }

  /** The whole route: GET and POST, and 405 for any other method. */
  async function handle(request: Request): Promise<Response> {
    if (request.method === 'GET') return GET();
    if (request.method === 'POST') return POST(request);
    return json(405, { ok: false }, { allow: 'GET, POST' });
  }

  return { GET, POST, handle };
}
