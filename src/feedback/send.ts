// Talks to /api/feedback (ported from Orenda's send.ts). The owner's address never reaches the phone:
// the function answers only whether it is set up, and ok or a reason. Only a reason that is one of the
// function's own (isKnownReason) is shown; any other text from an answer stays off the screen.

import { FEEDBACK_URL, REASON, isKnownReason, type FeedbackBody } from './core';
import type { Attachment } from './files';

export { FEEDBACK_URL };

/** The page gives up on a send after this long. */
export const SEND_TIMEOUT_MS = 60_000;
/** The setup check gives up after this long and answers "unknown". */
export const CHECK_TIMEOUT_MS = 10_000;

export type FeedbackMeta = FeedbackBody['meta'];

/** yes: sending is set up. no: it is not (or there is no function, as in local development). unknown: no network. */
export type Configured = 'yes' | 'no' | 'unknown';

export type SendFailure = 'offline' | 'timeout' | 'too-large' | 'too-many' | 'signed-out' | 'not-member' | 'setup' | 'refused';
export type SendResult = { ok: true } | { ok: false; kind: SendFailure; reason: string };

export const NO_NETWORK_LINE = 'No network. You can write now; sending opens when you are online.';
export const OFFLINE_REASON = 'No network. Your message is kept; send it again when you are online.';
export const SETUP_REASON = 'Feedback is being set up. Your message is kept.';
/** The line when a send gets no answer in time. */
export const TIMEOUT_REASON = 'No answer after a minute. Your message is kept. It may still arrive, so wait a little before sending it again.';
/** A refusal with no reason of the function's own (Orenda shows its mail text here). */
export const REFUSED_REASON = 'That did not go through. Your message is kept; try again in a while.';

export const REASONS: Record<SendFailure, string> = {
  offline: OFFLINE_REASON,
  timeout: TIMEOUT_REASON,
  'too-large': REASON.tooLarge,
  'too-many': REASON.daily,
  'signed-out': REASON.notSignedIn,
  'not-member': REASON.notMember,
  setup: SETUP_REASON,
  refused: REFUSED_REASON,
};

const isOffline = () => typeof navigator !== 'undefined' && navigator.onLine === false;

/**
 * A timer-based signal (AbortSignal.timeout is missing on older phones). It also aborts when `outer`
 * does: the page's own minute for the whole Send.
 */
function timeoutSignal(ms: number, outer?: AbortSignal): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const stop = () => controller.abort(new DOMException('No answer in time.', 'TimeoutError'));
  const timer = setTimeout(stop, ms);
  if (outer?.aborted) stop();
  outer?.addEventListener('abort', stop);
  return {
    signal: controller.signal,
    done: () => {
      clearTimeout(timer);
      outer?.removeEventListener('abort', stop);
    },
  };
}

/**
 * Asks the function whether sending is set up. A request that never reaches it, or gets no answer within
 * CHECK_TIMEOUT_MS, is "unknown", never "no".
 */
export async function checkConfigured(url = FEEDBACK_URL, timeoutMs = CHECK_TIMEOUT_MS): Promise<Configured> {
  if (isOffline()) return 'unknown';
  const timer = timeoutSignal(timeoutMs);
  try {
    let res: Response;
    try {
      res = await fetch(url, { headers: { accept: 'application/json' }, signal: timer.signal });
    } catch {
      return 'unknown';
    }
    try {
      if (!res.ok) return 'no';
      const body = (await res.json()) as { configured?: unknown };
      return body?.configured === true ? 'yes' : 'no';
    } catch {
      // A body cut off by the time limit is "unknown"; a body that is not ours is "no".
      return timer.signal.aborted ? 'unknown' : 'no';
    }
  } finally {
    timer.done();
  }
}

/** The request body, exactly FeedbackBody: the id, subject, document, files and meta, nothing else. */
export function feedbackBody(input: { id: string; subject: string; doc: unknown; attachments: readonly Attachment[]; meta: FeedbackMeta }): FeedbackBody {
  return {
    id: input.id,
    subject: input.subject,
    doc: input.doc,
    attachments: input.attachments.map((a) => ({ name: a.name, type: a.type, data: a.data })),
    meta: { appVersion: input.meta.appVersion, userAgent: input.meta.userAgent },
  };
}

export type SendInput = {
  token: string | null;
  /** The draft's id: the same on every try of one message. */
  id: string;
  subject: string;
  doc: unknown;
  attachments: readonly Attachment[];
  meta: FeedbackMeta;
  url?: string;
  /** For tests. */
  timeoutMs?: number;
  /** The page's minute for the whole Send: aborting it ends the request as a timeout. */
  signal?: AbortSignal;
};

export async function sendFeedback(input: SendInput): Promise<SendResult> {
  if (!input.token) return { ok: false, kind: 'signed-out', reason: REASONS['signed-out'] };
  if (isOffline()) return { ok: false, kind: 'offline', reason: REASONS.offline };
  const timer = timeoutSignal(input.timeoutMs ?? SEND_TIMEOUT_MS, input.signal);
  let res: Response;
  try {
    res = await fetch(input.url ?? FEEDBACK_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${input.token}` },
      body: JSON.stringify(feedbackBody(input)),
      signal: timer.signal,
    });
  } catch {
    if (timer.signal.aborted) return { ok: false, kind: 'timeout', reason: REASONS.timeout };
    return { ok: false, kind: 'offline', reason: REASONS.offline };
  } finally {
    timer.done();
  }
  // The answer's `mailed` flag changes nothing on the page.
  if (res.ok) return { ok: true };
  let serverReason: unknown = null;
  try {
    serverReason = ((await res.json()) as { reason?: unknown })?.reason;
  } catch {
    // No body, or not ours (Vercel's own 413 page, for one).
  }
  const kind: SendFailure =
    res.status === 401
      ? 'signed-out'
      : res.status === 403
        ? 'not-member'
        : res.status === 413
          ? 'too-large'
          : res.status === 429
            ? 'too-many'
            : res.status === 503
              ? 'setup'
              : 'refused';
  const reason = isKnownReason(serverReason) ? serverReason : REASONS[kind];
  return { ok: false, kind, reason };
}

/** True when the document holds any text. */
export function hasText(doc: unknown, depth = 0): boolean {
  if (!doc || typeof doc !== 'object' || depth > 12) return false;
  const n = doc as { text?: unknown; content?: unknown };
  if (typeof n.text === 'string' && n.text.trim()) return true;
  return Array.isArray(n.content) && n.content.some((c) => hasText(c, depth + 1));
}
