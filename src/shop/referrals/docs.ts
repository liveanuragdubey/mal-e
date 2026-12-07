// The documents this slice writes, built in one place. Plain module: no React and no Firebase, so the
// rules suite (tests-rules/r2-referrals.test.ts) imports the very function the screen calls.
import { paths } from '../../data/core/paths';
import { epochDay } from '../../domain/dates';
import type { Ms, Tap } from '../../domain/types';

export type TapFields = { postId: string; author: string; by: string; target: Tap['target']; at: Ms };

/** The tap id: one per viewer, post and UTC day (`${postId}_${by}_${epochDay}`). */
export function tapIdFor(postId: string, by: string, at: Ms): string {
  return paths.tapId(postId, by, epochDay(at));
}

/** A Tap with exactly the keys the rules accept: id, postId, author, by, target, at. */
export function tapDoc(f: TapFields): Tap {
  return { id: tapIdFor(f.postId, f.by, f.at), postId: f.postId, author: f.author, by: f.by, target: f.target, at: f.at };
}
