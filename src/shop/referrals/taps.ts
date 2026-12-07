// recordTap: the feed (s23) calls this, without awaiting, from the click on a post's attached listing or link.
import { track } from '../../analytics/core';
import { paths } from '../../data/core/paths';
import type { Store } from '../../data/core/store';
import type { Ms } from '../../domain/types';
import { tapDoc } from './docs';

export type TapServices = { store: Store; uid: string | null; clock: { now(): Ms } };
export type TapInput = { postId: string; author: string; target: 'listing' | 'link' };

// Tap ids written (or found already written) in this page load: a repeat makes no write at all.
const seen = new Set<string>();

/** Tests: forget the taps of this page load. */
export function __resetTapsForTest(): void {
  seen.clear();
}

/** Writes one Tap per viewer, post and day. Resolves true when it wrote one; false for the author's
 *  own post, a signed-out caller or a same-day repeat. Never throws: errors resolve false. */
export async function recordTap(s: TapServices, t: TapInput): Promise<boolean> {
  try {
    const uid = s.uid;
    if (!uid || !t.postId || t.author === uid) return false;
    const tap = tapDoc({ postId: t.postId, author: t.author, by: uid, target: t.target, at: s.clock.now() });
    if (seen.has(tap.id)) return false;
    seen.add(tap.id);
    try {
      await s.store.put(paths.taps, tap);
    } catch (e) {
      // Taps are create-only: the rules refuse a same-day repeat (written on another visit or phone).
      if ((e as { code?: string } | null)?.code === 'permission-denied') return false;
      seen.delete(tap.id); // a network or other failure: a later tap may try again
      return false;
    }
    track('referral_tapped', { target: tap.target });
    return true;
  } catch {
    return false;
  }
}
