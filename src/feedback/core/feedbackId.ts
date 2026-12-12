// The id of one feedback message, feedback/{id}. Shared by the page, which makes it when a draft starts
// and keeps it until a send succeeds, and the function, which stores the message under it. A retry of
// the same draft then lands on the same document, so it is never stored twice.
// No Node-only APIs here: the page imports this file.

export const FEEDBACK_ID_LENGTH = 20;
export const FEEDBACK_ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
/** What the function accepts from the page, and what the rules accept as a message id. */
export const FEEDBACK_ID_PATTERN = /^[A-Za-z0-9]{20}$/;

export function isFeedbackId(v: unknown): v is string {
  return typeof v === 'string' && FEEDBACK_ID_PATTERN.test(v);
}

/** 20 characters of [A-Za-z0-9] from a secure random source (no bias: bytes 248 and up are thrown away). */
export function newFeedbackId(random: (buf: Uint8Array<ArrayBuffer>) => Uint8Array = (b) => crypto.getRandomValues(b)): string {
  let out = '';
  while (out.length < FEEDBACK_ID_LENGTH) {
    const buf = random(new Uint8Array(32));
    for (const byte of buf) {
      if (byte >= 248) continue; // 248 = 4 * 62
      out += FEEDBACK_ID_ALPHABET[byte % 62];
      if (out.length === FEEDBACK_ID_LENGTH) break;
    }
  }
  return out;
}
