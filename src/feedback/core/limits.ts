// The limits of the feedback route. The page applies the same numbers before sending, the function
// decides, and firestore.rules holds the ones a stored message must meet.

import { isAllowedType } from './filetypes';

export const MAX_SUBJECT = 120;
export const MAX_FILES = 3;
/** Decoded attachments in total. Vercel refuses request bodies over 4.5 MB; base64 adds a third. */
export const MAX_TOTAL_BYTES = 3 * 1024 * 1024;
/** Characters of message text, counted as the renderer emits them. */
export const MAX_TEXT = 20_000;
/** The rendered mail (HTML and plain text together), in bytes. */
export const MAX_MAIL_BYTES = 200 * 1024;
/** Raw request body. */
export const MAX_BODY_BYTES = Math.floor(4.4 * 1024 * 1024);
/** Messages a day for each person. */
export const DAILY_LIMIT = 5;
/** The least time between two messages from one person. */
export const GAP_MS = 30_000;
/** Messages a day from everyone together, for one instance of the function. */
export const INSTANCE_DAILY_LIMIT = 40;

/** Raw bytes in one stored chunk document: under Firestore's 1 MiB document limit once encoded. */
export const CHUNK_BYTES = 700 * 1024;
/** The rich text as the editor made it, as JSON; longer is stored as '' (the plain text is still kept). */
export const MAX_DOC_JSON = 200_000;
/** The stored plain text. The mail's own 200 KB limit keeps it well under this. */
export const MAX_STORED_TEXT = 200_000;
export const MAX_STORED_NAME = 60;
export const MAX_APP_VERSION = 40;
export const MAX_USER_AGENT = 400;
export const FEEDBACK_SCHEMA = 1;

/** Photos (JPEG, PNG, GIF, WebP), PDF and plain text. The bytes are checked as well: see filetypes.ts. */
export function allowedType(type: string): boolean {
  return isAllowedType(type.toLowerCase());
}

/** Decoded size of a base64 string, or null when it is not base64. */
export function base64Size(data: string): number | null {
  if (data.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return null;
  const pad = data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0;
  return (data.length / 4) * 3 - pad;
}

export function megabytes(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export type Refusal = 'daily' | 'gap' | 'busy';

/** A held slot. Give it back with release() when the message was not stored. */
export interface Ticket {
  uid: string;
  day: string;
  previousAt: number | null;
}

export type Reservation = { ok: true; ticket: Ticket } | { ok: false; why: Refusal };

/**
 * Best-effort counts held in this instance's memory only: per person a day (India time) and a gap
 * between messages, and a cap for everyone together. reserve() checks and counts in one synchronous
 * step, so messages sent at the same moment cannot all pass the check. The count that holds across
 * instances is the sender's feedbackRate document, which the rules check on every store.
 */
export class DailyLimiter {
  private people = new Map<string, { day: string; n: number; lastAt: number | null }>();
  private everyone = { day: '', n: 0 };

  constructor(
    private readonly limit = DAILY_LIMIT,
    private readonly gapMs = GAP_MS,
    private readonly instanceLimit = INSTANCE_DAILY_LIMIT,
  ) {}

  private dayOf(nowMs: number): string {
    return new Date(nowMs + 5.5 * 3600_000).toISOString().slice(0, 10);
  }

  reserve(uid: string, nowMs: number): Reservation {
    const day = this.dayOf(nowMs);
    if (this.everyone.day !== day) {
      // A new day: forget yesterday's counts, keeping only a gap that is still running.
      this.everyone = { day, n: 0 };
      for (const [k, v] of this.people) {
        if (v.day !== day && (v.lastAt === null || nowMs - v.lastAt >= this.gapMs)) this.people.delete(k);
      }
    }
    const prev = this.people.get(uid);
    const person = prev && prev.day === day ? prev : { day, n: 0, lastAt: prev?.lastAt ?? null };
    if (person.n >= this.limit) return { ok: false, why: 'daily' };
    if (person.lastAt !== null && nowMs - person.lastAt < this.gapMs) return { ok: false, why: 'gap' };
    if (this.everyone.n >= this.instanceLimit) return { ok: false, why: 'busy' };
    this.people.set(uid, { day, n: person.n + 1, lastAt: nowMs });
    this.everyone.n += 1;
    return { ok: true, ticket: { uid, day, previousAt: person.lastAt } };
  }

  /** Gives a slot back: the message was not stored. */
  release(ticket: Ticket): void {
    const person = this.people.get(ticket.uid);
    if (person && person.day === ticket.day) {
      this.people.set(ticket.uid, { day: person.day, n: Math.max(0, person.n - 1), lastAt: ticket.previousAt });
    }
    if (this.everyone.day === ticket.day) this.everyone.n = Math.max(0, this.everyone.n - 1);
  }
}
