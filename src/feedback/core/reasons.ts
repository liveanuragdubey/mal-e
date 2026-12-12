// Every reason the feedback function can give, in plain words. The page shows a reason only when it is
// one of these, so no text from Resend, Firestore or anywhere else can reach the screen.

import { MAX_FILES, MAX_SUBJECT, MAX_TEXT, MAX_TOTAL_BYTES, megabytes } from './limits';

export const REASON = {
  notSignedIn: 'Not signed in. Sign in again, then send.',
  signInCheck: 'Could not check your sign-in. Try again in a minute.',
  accountCheck: 'Could not check your account. Try again in a minute.',
  notMember: 'Feedback opens once you have joined with an invite code.',
  unreadable: 'The message could not be read.',
  filesUnreadable: 'The files could not be read.',
  subjectLong: `The subject can be up to ${MAX_SUBJECT} characters.`,
  textLong: `The message can be up to ${MAX_TEXT.toLocaleString('en-IN')} characters.`,
  mailLong: 'The message is too long to send in one piece. Make it shorter or use fewer links.',
  tooManyFiles: `Up to ${MAX_FILES} files can be sent.`,
  tooLarge: `Too large. Files can add up to ${megabytes(MAX_TOTAL_BYTES)} in all.`,
  fileType: 'Only photos (JPEG, PNG, GIF, WebP), PDF and text files can be sent.',
  fileEmpty: 'A file is empty. Remove it, then send.',
  fileMismatch: 'A file is not what it says it is. Only photos, PDF and text files can be sent.',
  daily: 'Five messages a day is the limit. Try again tomorrow.',
  gap: 'Wait half a minute between messages, then send again.',
  busy: 'Feedback is busy today. Try again tomorrow.',
  // The message is stored before it is mailed; a store that fails sends nothing.
  notSaved: 'Your message could not be saved. It is kept here; try again in a minute.',
} as const;

const KNOWN: ReadonlySet<string> = new Set(Object.values(REASON));

/** True when the text is one of the function's own reasons. */
export function isKnownReason(text: unknown): text is string {
  return typeof text === 'string' && KNOWN.has(text);
}
