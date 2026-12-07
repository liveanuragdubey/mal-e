// Small text helpers every screen shares. Dates are local time; money is whole paise.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 86_400_000;

/** "6 Dec" */
export function formatDay(ms: number): string {
  const d = new Date(ms);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
}

function localMidnight(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Whole local days from `now` to `ms`: positive in the future. */
export function dayDiff(ms: number, now: number): number {
  return Math.round((localMidnight(ms) - localMidnight(now)) / DAY_MS);
}

/** "today", "tomorrow", "yesterday", "in 2 days", "3 days ago" */
export function relDay(ms: number, now: number): string {
  const n = dayDiff(ms, now);
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  return n > 0 ? `in ${n} days` : `${-n} days ago`;
}

/** "Rs 120", "Rs 1,250", "Rs 99.50" */
export function formatRs(paise: number): string {
  const rupees = Math.round(paise) / 100;
  const whole = Number.isInteger(rupees);
  const text = rupees.toLocaleString('en-IN', {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `Rs ${text}`;
}

const PHOTO_TEXT: Record<string, string> = {
  PhotoTooLarge: 'This photo is too big even after shrinking. Try another.',
  PhotoUnreadable: 'This photo format could not be read. Take a new photo with the camera button.',
  // s36: names the places where a photo can be removed.
  PhotoCapReached: "You have reached 60 photos. To free one, remove a plant's photo, a light photo, a saved photo check or a plant request.",
  PhotoNeedsConnection: 'Photos need a connection. Try again when you are online.',
  PhotoOldGone: 'The old photo was removed to make room, and the new one did not save. Try adding it again.',
};

/** s36: a write the server has not confirmed yet. It stays queued on the phone and syncs later. */
export const SAVED_ON_PHONE = 'Saved on this phone. It will sync when the connection improves.';

/**
 * The toast after a save: `done` when the server has every write, SAVED_ON_PHONE while some are queued
 * (offline, or a weak connection that did not answer within 10 seconds).
 */
export function savedText(store: { pendingWrites?(): number }, done = 'Saved.'): string {
  return (store.pendingWrites?.() ?? 0) > 0 ? SAVED_ON_PHONE : done;
}

/**
 * The message for a photo error from src/data/core/photos.ts.
 * Matched by `name` (or `code`), so it does not depend on class identity or on minified class names.
 */
export function photoErrorText(e: unknown): string {
  if (e && typeof e === 'object') {
    const o = e as { name?: unknown; code?: unknown; constructor?: { name?: unknown } };
    for (const key of [o.name, o.code, o.constructor?.name]) {
      if (typeof key === 'string' && key in PHOTO_TEXT) return PHOTO_TEXT[key]!;
    }
  }
  return 'Something went wrong with this photo. Try again.';
}
