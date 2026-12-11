// Photo help's words: confidence, error messages and the paused state.
import { LIMITS } from '../config/app';
import type { VisionState } from '../domain/types';
import { photoErrorText } from '../ui';
import type { VisionError } from './client';

export const CONFIDENCE_WORDS = { high: 'Likely', medium: 'Possibly', low: 'Not sure' } as const;

export const IDENTIFY_TIP = 'One plant, in daylight, leaves in focus.';
export const DIAGNOSE_TIP = 'Get close to the trouble: the spotted leaf, the bug, the fuzz. Daylight helps.';
export const NOTE_HINT = 'For example: Started a week ago, lower leaves first.';
export const NO_PLANT = 'We could not see a plant in this photo. Try again with one plant, in daylight.';
export const NURSERY_LINE = 'If it spreads in a week, take a leaf to a nursery.';

export const PAUSED_TEXT =
  "Photo help is paused for now. Meanwhile, search the plant in Plants and read the 'Common problems' part of its guide.";
export const PAUSED_REASON: Record<NonNullable<VisionState['paused']>, string> = {
  credits: 'The photo credits for this month are used up.',
  key: 'Photo help is switched off for a moment.',
};

export const REMOVE_TITLE = 'Remove this photo check?';
export const REMOVE_BODY = `The answer and its photo are deleted for good. That frees one of your ${LIMITS.photosPerUser} photo spaces.`;
export const REMOVE_BODY_NO_PHOTO = 'The answer is deleted for good.';
export const REMOVED_TEXT = 'Photo check removed.';
export const REMOVE_FAILED_TEXT = 'The check could not be removed. Check the connection and try again.';

export const LIMIT_TEXT = "Today's photo help is used up. It resets tomorrow morning.";
export const LIMIT_ALL_TEXT = 'Everyone in the group has used today’s photo checks between them.';
export const INVITE_TEXT = 'Photo help is for invited members. Ask the person who invited you for a code, then try again.';
export const REFUSED_TEXT = 'I could not read this photo. Try another angle, in daylight.';
export const SIGN_IN_TEXT = 'Your sign-in has run out. Sign in again to use photo help.';
export const TOO_LARGE_TEXT = 'This photo is too big to send. Try another one.';
export const NETWORK_TEXT = 'The photo did not go through. Check the connection and try again.';
export const BUSY_TEXT = 'AI photo scan is unavailable right now due to excessive traffic. Try again in a few minutes.';
export const QUOTA_TEXT =
  "AI photo scan has reached today's free limit. It comes back after 1:30 pm India time. Meanwhile, search the plant in Plants and read the 'Common problems' part of its guide.";
export const NO_ANSWER_TEXT = 'No clear answer came back this time. Try again in a minute.';

/** The message for a failed check, and whether Try again makes sense with the same photo. */
export function errorText(e: VisionError): { text: string; retry: boolean } {
  switch (e.kind) {
    case 'limit':
      return { text: LIMIT_TEXT, retry: false };
    case 'not-member':
      return { text: INVITE_TEXT, retry: false };
    case 'refused':
      return { text: REFUSED_TEXT, retry: false };
    case 'sign-in':
      return { text: SIGN_IN_TEXT, retry: false };
    case 'too-large':
      return { text: TOO_LARGE_TEXT, retry: false };
    case 'photo':
      return { text: photoErrorText(e.detail), retry: false };
    case 'network':
      return { text: NETWORK_TEXT, retry: true };
    case 'paused':
      return { text: PAUSED_TEXT, retry: false };
    case 'busy':
      return { text: BUSY_TEXT, retry: true };
    case 'quota':
      return { text: QUOTA_TEXT, retry: false };
    default:
      return { text: NO_ANSWER_TEXT, retry: true };
  }
}
