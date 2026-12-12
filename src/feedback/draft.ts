// The draft is kept on this phone (localStorage), so leaving Feedback, a reload or the app being closed
// keeps the subject and the message (ported from Orenda's draft.ts, which kept it in memory). Files are
// left out: up to 3 MB held for nothing. Cleared after a send that succeeded.
//
// The draft also carries the message's id (newFeedbackId), made on first use and kept until a send
// succeeds: a retry after an answer that was lost sends the same id, so the message is stored once.
// Beside the id it keeps a fingerprint of what the last try sent (subject, document, and each file's pick
// id, name, type and size). A Send whose draft differs from that try gets a new id first: if the earlier
// try had in fact landed, the function would answer "stored" for the old id and the edit would be lost;
// a second message is better than a lost one. An unchanged retry keeps the id.
//
// Each draft belongs to one person in one mode (`owner`: the demo, or a uid), so the demo's draft never
// shows in the real app and one person's draft never shows to another on a shared phone.

import { newFeedbackId } from './core';

export const DRAFT_KEY = 'mal-e-feedback-draft';

export interface FeedbackDraft {
  subject: string;
  doc: unknown;
}

type Stored = { v: 1; owner: string; subject: string; doc: unknown; id: string | null; tried: string | null };

const EMPTY: FeedbackDraft = { subject: '', doc: null };

/** Whose draft: the demo's, or a signed-in person's. */
export function draftOwner(demo: boolean, uid: string | null): string {
  return demo ? 'demo' : `uid:${uid ?? ''}`;
}

// Where localStorage cannot be used (private mode with no room), the draft lives for this page only.
let memory: Stored | null = null;

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function load(): Stored | null {
  const s = storage();
  if (s) {
    try {
      const raw = s.getItem(DRAFT_KEY);
      if (raw === null) return memory;
      const v = JSON.parse(raw) as Partial<Stored> | null;
      if (!v || v.v !== 1 || typeof v.owner !== 'string') return null;
      return {
        v: 1,
        owner: v.owner,
        subject: typeof v.subject === 'string' ? v.subject : '',
        doc: v.doc ?? null,
        id: typeof v.id === 'string' ? v.id : null,
        tried: typeof v.tried === 'string' ? v.tried : null,
      };
    } catch {
      return memory;
    }
  }
  return memory;
}

function store(next: Stored | null): void {
  memory = next;
  const s = storage();
  if (!s) return;
  try {
    if (next === null) s.removeItem(DRAFT_KEY);
    else s.setItem(DRAFT_KEY, JSON.stringify(next));
  } catch {
    // Full or refused: the memory copy holds it for this page.
  }
}

function mine(owner: string): Stored {
  const d = load();
  return d && d.owner === owner ? d : { v: 1, owner, subject: '', doc: null, id: null, tried: null };
}

export function readFeedbackDraft(owner: string): FeedbackDraft {
  const d = load();
  return d && d.owner === owner ? { subject: d.subject, doc: d.doc } : EMPTY;
}

export function saveFeedbackDraft(owner: string, next: FeedbackDraft): void {
  const d = mine(owner);
  const empty = !next.subject && (next.doc === null || next.doc === undefined);
  // Nothing written and no try made: nothing to keep. A try's id stays, so an undo and retry keeps it.
  if (empty && d.id === null) {
    const cur = load();
    if (cur === null || cur.owner === owner) store(null);
    return;
  }
  store({ ...d, subject: next.subject, doc: next.doc ?? null });
}

/** The id of the message being written: made on first use, the same until the draft is cleared. */
export function feedbackDraftId(owner: string): string {
  const d = mine(owner);
  if (d.id) return d.id;
  const id = newFeedbackId();
  store({ ...d, id });
  return id;
}

/** What one try sends, as far as the message goes: subject, document, and each file's pick id, name, type and size. */
export function feedbackFingerprint(subject: string, doc: unknown, files: readonly { id: string; name: string; type: string; bytes: number }[]): string {
  return JSON.stringify([subject, JSON.stringify(doc ?? null), files.map((f) => [f.id, f.name, f.type, f.bytes])]);
}

/**
 * The id for a try that sends what `fingerprint` describes: the draft's id when nothing was tried yet or
 * the last try sent the same; else a new id. Remembers the fingerprint as the last try.
 */
export function feedbackSendId(owner: string, fingerprint: string): string {
  const d = mine(owner);
  const id = d.id && (d.tried === null || d.tried === fingerprint) ? d.id : newFeedbackId();
  store({ ...d, id, tried: fingerprint });
  return id;
}

/** Forgets the draft, its id and its last try. Called after a send that succeeded; also fit for sign-out. */
export function clearFeedbackDraft(): void {
  store(null);
}
