// Every feedback message is kept in Firestore before any mail goes (ported from Orenda's api/_lib/store.ts).
// The function writes with the caller's own ID token through Firestore's REST API, as members.ts reads:
// no service account, no new secret. The rules decide what may be written, so a message written straight
// from a client meets the same checks (firestore.rules, the block "feedback: Settings, Write to us").
//
// One message is one atomic `documents:commit`: the message feedback/{id} (precondition: does not exist;
// sentAt is the server's REQUEST_TIME), the sender's count feedbackRate/{uid}, and one document per
// attachment chunk, feedback/{id}/files/{file}-{chunk}, each at most CHUNK_BYTES of raw bytes. All of it
// lands or none of it. The id is the page's draft id when it sends one, so a retry lands on the same
// document and is refused instead of stored twice.
// Nothing here logs: the handler's one log line holds only numbers and booleans.

import {
  CHUNK_BYTES,
  DAILY_LIMIT,
  FEEDBACK_SCHEMA,
  GAP_MS,
  MAX_APP_VERSION,
  MAX_DOC_JSON,
  MAX_STORED_TEXT,
  MAX_USER_AGENT,
  type AllowedType,
} from '../../src/feedback/core';
import { FIRESTORE_REST_BASE, documentUrl, drop } from './members';

/** The commit carries up to 3 MB of attachments as base64: give it longer than a read. */
export const STORE_TIMEOUT_MS = 10_000;

export interface StoredFile {
  /** After safeFileName. */
  name: string;
  /** The type the bytes proved. */
  type: AllowedType;
  /** The file as base64, as the page sent it. */
  data: string;
  /** Decoded size. */
  bytes: number;
}

export interface FeedbackRecord {
  senderUid: string;
  /** The token's name claim exactly as it is: the rules compare it with token.get('name', ''). */
  senderName: string;
  /** The token's email claim, or ''. */
  senderEmail: string;
  /** The token's email_verified claim: the inbox marks an address that is not verified. */
  senderEmailVerified: boolean;
  subject: string;
  text: string;
  docJson: string;
  appVersion: string;
  userAgent: string;
  files: StoredFile[];
}

/** The raw bytes of one file cut into chunks of at most CHUNK_BYTES, each as base64. */
export function chunkFile(base64: string, size = CHUNK_BYTES): string[] {
  const raw = Buffer.from(base64, 'base64');
  const out: string[] = [];
  for (let at = 0; at < raw.length; at += size) out.push(raw.subarray(at, at + size).toString('base64'));
  return out;
}

/** `JSON.stringify(doc)`, or '' when there is no doc or it is longer than MAX_DOC_JSON. */
export function docJsonOf(doc: unknown): string {
  if (doc === null || doc === undefined) return '';
  const json = JSON.stringify(doc);
  return json.length <= MAX_DOC_JSON ? json : '';
}

export function documentName(projectId: string, path: string): string {
  return `projects/${projectId}/databases/(default)/documents/${path}`;
}

export function commitUrl(projectId: string, base = FIRESTORE_REST_BASE): string {
  // documentUrl(...) ends in "documents/"; the commit is "documents:commit".
  return documentUrl(projectId, '', base).replace(/\/$/, ':commit');
}

/**
 * At most n UTF-16 units (the rules' string size() counts these: an emoji is 2), never splitting a
 * surrogate pair, which Firestore would refuse as a string that is not UTF-8.
 */
export function cut(v: string, n: number): string {
  if (v.length <= n) return v;
  const head = v.slice(0, n);
  return /[\uD800-\uDBFF]$/.test(head) ? head.slice(0, -1) : head;
}

const s = (v: string) => ({ stringValue: v });
const i = (v: number) => ({ integerValue: String(v) });
const ts = (ms: number) => ({ timestampValue: new Date(ms).toISOString() });

// ---- The sender's count, feedbackRate/{uid} ----
//
// { last: timestamp, day: timestamp, n: int, id: string }, written in the same commit as every message, so
// a message written straight from a client meets the same limit as one sent through the function. The
// rules: last is the commit's time, day that time's date (midnight UTC, as request.time.date()), n is 1 on
// a new day and one more on the same day, at most DAILY_LIMIT, an update comes more than GAP_MS after the
// last, and id names the message of the commit, so one count write lets one message through.

const DAY_MS = 86_400_000;

/** Midnight UTC of the day of ms: what the rules' request.time.date() gives. */
export function utcDay(ms: number): number {
  return Math.floor(ms / DAY_MS) * DAY_MS;
}

/** What the function read of feedbackRate/{uid} before it commits. */
export type RateState =
  | { kind: 'none' }
  | { kind: 'some'; lastMs: number; dayMs: number; n: number; updateTime: string }
  | { kind: 'unreachable' };

/** The count write that goes into the commit. */
export interface RateWrite {
  dayMs: number;
  n: number;
  /** exists:false for a first message; else the updateTime read, so two sends at once cannot both pass. */
  precondition: { exists: false } | { updateTime: string };
}

export type RatePlan = { ok: true; write: RateWrite } | { ok: false; why: 'daily' | 'gap' };

/**
 * The rules' own checks on the document read just before, so the page hears "five a day" or "half a
 * minute" rather than "could not be saved". A clock a second off from Google's can still be refused by
 * the rules; that is the 502 "could not be saved", and the page keeps the draft.
 */
export function planRate(state: Exclude<RateState, { kind: 'unreachable' }>, nowMs: number): RatePlan {
  const day = utcDay(nowMs);
  if (state.kind === 'none') return { ok: true, write: { dayMs: day, n: 1, precondition: { exists: false } } };
  const sameDay = state.dayMs === day;
  if (sameDay && state.n >= DAILY_LIMIT) return { ok: false, why: 'daily' };
  // The rules need request.time > last + 30 s.
  if (nowMs - state.lastMs <= GAP_MS) return { ok: false, why: 'gap' };
  return { ok: true, write: { dayMs: day, n: sameDay ? state.n + 1 : 1, precondition: { updateTime: state.updateTime } } };
}

const msOf = (v: unknown): number => {
  if (typeof v !== 'string') return NaN;
  return Date.parse(v.replace(/(\.\d{3})\d+/, '$1'));
};

export type RateReader = (args: { projectId: string; uid: string; idToken: string }) => Promise<RateState>;

/** Reads feedbackRate/{uid} with the caller's own token. Not found is 'none'; anything odd is 'unreachable'. */
export function firestoreRateReader(fetchImpl: typeof fetch, timeoutMs = 5_000, baseUrl = FIRESTORE_REST_BASE): RateReader {
  return async ({ projectId, uid, idToken }) => {
    try {
      const res = await fetchImpl(documentUrl(projectId, `feedbackRate/${uid}`, baseUrl), {
        headers: { authorization: `Bearer ${idToken}`, accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.status === 404) {
        await drop(res);
        return { kind: 'none' };
      }
      if (!res.ok) {
        await drop(res);
        return { kind: 'unreachable' };
      }
      const doc = (await res.json()) as { updateTime?: unknown; fields?: Record<string, { timestampValue?: unknown; integerValue?: unknown }> };
      const f = doc?.fields ?? {};
      const lastMs = msOf(f.last?.timestampValue);
      const dayMs = msOf(f.day?.timestampValue);
      const n = Number(f.n?.integerValue);
      if (!Number.isFinite(lastMs) || !Number.isFinite(dayMs) || !Number.isSafeInteger(n) || typeof doc.updateTime !== 'string') {
        return { kind: 'unreachable' };
      }
      return { kind: 'some', lastMs, dayMs, n, updateTime: doc.updateTime };
    } catch {
      return { kind: 'unreachable' };
    }
  };
}

export type StoredCheck = (args: { projectId: string; id: string; idToken: string }) => Promise<boolean>;

/**
 * True when feedback/{id} is already there and is the caller's: the rules let a sender get their own
 * message and nothing else of the collection. Asked only when a send with the page's own id is refused
 * or did not answer, to tell "stored by an earlier try" from a real refusal. Any error is false.
 */
export function firestoreStoredCheck(fetchImpl: typeof fetch, timeoutMs = 5_000, baseUrl = FIRESTORE_REST_BASE): StoredCheck {
  return async ({ projectId, id, idToken }) => {
    try {
      const res = await fetchImpl(documentUrl(projectId, `feedback/${id}`, baseUrl), {
        headers: { authorization: `Bearer ${idToken}`, accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      await drop(res);
      return res.ok;
    } catch {
      return false;
    }
  };
}

/** The message's fields as the rules accept them (FeedbackMessage in src/feedback/core/wire.ts, sentAt aside). */
export function messageFields(id: string, r: FeedbackRecord, chunkCounts: number[]): Record<string, unknown> {
  return {
    // Mal-E's Store lists documents without their ids, so every message carries its own.
    id: s(id),
    senderUid: s(r.senderUid),
    senderName: s(r.senderName),
    senderEmail: s(r.senderEmail),
    senderEmailVerified: { booleanValue: r.senderEmailVerified },
    subject: s(r.subject),
    text: s(cut(r.text, MAX_STORED_TEXT)),
    docJson: s(r.docJson.length <= MAX_DOC_JSON ? r.docJson : ''),
    appVersion: s(cut(r.appVersion, MAX_APP_VERSION)),
    userAgent: s(cut(r.userAgent, MAX_USER_AGENT)),
    files: {
      arrayValue: {
        values: r.files.map((f, n) => ({
          mapValue: { fields: { name: s(f.name), type: s(f.type), bytes: i(f.bytes), chunks: i(chunkCounts[n] ?? 0) } },
        })),
      },
    },
    schema: i(FEEDBACK_SCHEMA),
  };
}

/** The body of the one commit: the message first, then the sender's count, then the chunks in file and chunk order. */
export function commitBody(projectId: string, id: string, r: FeedbackRecord, rate: RateWrite): { writes: unknown[] } {
  const chunks = r.files.map((f) => chunkFile(f.data));
  const message = {
    update: { name: documentName(projectId, `feedback/${id}`), fields: messageFields(id, r, chunks.map((c) => c.length)) },
    // sentAt is the server's time: the rules check sentAt == request.time.
    updateTransforms: [{ fieldPath: 'sentAt', setToServerValue: 'REQUEST_TIME' }],
    currentDocument: { exists: false },
  };
  const rateWrite = {
    update: {
      name: documentName(projectId, `feedbackRate/${r.senderUid}`),
      // id: the message of this commit; the message rule requires getAfter(rate).id == its id.
      fields: { day: ts(rate.dayMs), n: i(rate.n), id: s(id) },
    },
    // last is the server's time: the rules check last == request.time.
    updateTransforms: [{ fieldPath: 'last', setToServerValue: 'REQUEST_TIME' }],
    currentDocument: rate.precondition,
  };
  const parts = chunks.flatMap((list, file) =>
    list.map((data, chunk) => ({
      update: {
        name: documentName(projectId, `feedback/${id}/files/${file}-${chunk}`),
        fields: { file: i(file), chunk: i(chunk), data: { bytesValue: data } },
      },
      currentDocument: { exists: false },
    })),
  );
  return { writes: [message, rateWrite, ...parts] };
}

export type StoreResult = { ok: true } | { ok: false; why: 'refused' | 'unreachable'; status?: number };

export type FeedbackStore = (args: { projectId: string; idToken: string; id: string; record: FeedbackRecord; rate: RateWrite }) => Promise<StoreResult>;

/** The Firestore REST store. fetchImpl is the function's fetch; tests pass a stub or the emulator. */
export function firestoreFeedbackStore(fetchImpl: typeof fetch, timeoutMs = STORE_TIMEOUT_MS, baseUrl = FIRESTORE_REST_BASE): FeedbackStore {
  return async ({ projectId, idToken, id, record, rate }) => {
    let res: Response;
    try {
      res = await fetchImpl(commitUrl(projectId, baseUrl), {
        method: 'POST',
        headers: { authorization: `Bearer ${idToken}`, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(commitBody(projectId, id, record, rate)),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      return { ok: false, why: 'unreachable' };
    }
    // The answer's text is never passed on or logged.
    await drop(res);
    return res.ok ? { ok: true } : { ok: false, why: 'refused', status: res.status };
  };
}
