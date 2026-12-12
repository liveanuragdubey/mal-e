// What travels between the feedback page and /api/feedback, and what a stored message looks like.
// Types only, plus the route's address. The page, the function and the inbox all import this file.

import type { AllowedType } from './filetypes';
import type { Ms } from '../../domain/types';

export const FEEDBACK_URL = '/api/feedback';

/** One attachment as the page sends it: the file's bytes as base64. */
export type WireAttachment = { name: string; type: string; data: string };

/**
 * POST /api/feedback, with `Authorization: Bearer <the person's ID token>`.
 * `id` is the draft's id (newFeedbackId): the same on every try of one message, so a retry is never
 * stored twice. `doc` is the editor's document (Tiptap JSON; the plain editor sends the same shape).
 * The sender's name and e-mail are read from the token on the server, never from the body.
 */
export type FeedbackBody = {
  id?: string;
  subject: string;
  doc: unknown;
  attachments: WireAttachment[];
  meta: { appVersion: string; userAgent: string };
};

/** GET /api/feedback: whether a message can be stored (the function knows the Firebase project). */
export type FeedbackCheck = { configured: boolean };

/**
 * The answers to a POST. 200: stored (`mailed` says whether a copy went by e-mail as well).
 * 401 not signed in, 403 not a member, 413 too large, 429 too many, 503 not set up, 400 and the
 * rest refused; each carries one of REASON's texts.
 */
export type FeedbackOk = { ok: true; stored: true; mailed: boolean };
export type FeedbackRefused = { ok: false; reason?: string; configured?: false };

/** One entry of a stored message's files list. The bytes sit in chunk documents under the message. */
export type StoredFileMeta = { name: string; type: AllowedType; bytes: number; chunks: number };

/**
 * feedback/{id} as the rules accept it and the inbox reads it. `sentAt` is the server's time: a
 * Firestore timestamp in the database, milliseconds once the inbox has read it.
 */
export type FeedbackMessage = {
  id: string;
  senderUid: string;
  senderName: string;
  senderEmail: string;
  senderEmailVerified: boolean;
  sentAt: Ms;
  subject: string;
  text: string;
  /** The editor's document as JSON, or '' when it was too long to keep. */
  docJson: string;
  appVersion: string;
  userAgent: string;
  files: StoredFileMeta[];
  schema: 1;
};

/** feedbackRate/{uid}: the sender's count, moved in the same commit as each message. */
export type FeedbackRate = { last: Ms; day: Ms; n: number; id: string };
