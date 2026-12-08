// The feed's reads and writes. Every document comes from a builder in docs.ts.
import { track } from '../../analytics/core';
import { LIMITS } from '../../config/app';
import { paths } from '../../data/core/paths';
import { hasCode, type Auth, type Photos, type Query, type Store } from '../../data/core/store';
import { newId } from '../../domain/ids';
import type { Comment, Like, Ms, Post } from '../../domain/types';
import { buildComment, buildCommentReport, buildLike, buildPostReport, postDeletePaths } from './docs';

export type FeedServices = { store: Store; auth: Auth; photos: Photos; clock: { now(): Ms }; uid: string | null };

/** The feed query: visible posts, newest first, one page. */
export const feedQuery = (after?: unknown): Query => ({
  where: [['hidden', '==', false]],
  orderBy: ['createdAt', 'desc'],
  limit: LIMITS.feedPage,
  ...(after === undefined ? {} : { after }),
});
/** The author's own posts, hidden ones included. */
export const minePostsQuery = (uid: string): Query => ({ where: [['by', '==', uid]], orderBy: ['createdAt', 'desc'] });
/** The comments sheet: visible comments, newest last. */
export const commentsQuery: Query = { where: [['hidden', '==', false]], orderBy: ['createdAt', 'asc'] };
const visibleComments: Query = { where: [['hidden', '==', false]] };

/** The next page after the last loaded row. */
export function loadMorePosts(store: Store, last: Post): Promise<Post[]> {
  return store.list<Post>(paths.posts, feedQuery(last.createdAt));
}

export async function readCounts(store: Store, postId: string): Promise<{ likes: number; comments: number }> {
  const [likes, comments] = await Promise.all([store.count(paths.likes(postId)), store.count(paths.comments(postId), visibleComments)]);
  return { likes, comments };
}

export async function readLiked(store: Store, postId: string, uid: string | null): Promise<boolean> {
  if (!uid) return false;
  return (await store.get<Like>(paths.like(postId, uid))) !== null;
}

/** Sets or removes the caller's like; fires `post_liked` after a set succeeds. Returns the new state. */
export async function setLiked(s: FeedServices, postId: string, liked: boolean): Promise<boolean> {
  const uid = s.uid;
  if (!uid) throw new Error('Sign in to like a post.');
  if (liked) {
    await s.store.set(paths.like(postId, uid), buildLike(uid, s.clock.now()));
    track('post_liked');
  } else {
    await s.store.remove(paths.like(postId, uid));
  }
  return liked;
}

export class CommentRefused extends Error {
  constructor() {
    super(`A comment is 1 to ${LIMITS.commentText} characters.`);
    this.name = 'CommentRefused';
  }
}

/** Adds a comment as the signed-in person (byName is the token's name). Refuses empty or over-long text. */
export async function addComment(s: FeedServices, postId: string, text: string): Promise<Comment> {
  const uid = s.uid;
  if (!uid) throw new Error('Sign in to comment.');
  const c = buildComment({ id: newId(), by: uid, byName: s.auth.user()?.displayName ?? '', text, now: s.clock.now(), max: LIMITS.commentText });
  if (!c) throw new CommentRefused();
  await s.store.put(paths.comments(postId), c);
  return c;
}

export function deleteComment(store: Store, postId: string, commentId: string): Promise<void> {
  return store.remove(`${paths.comments(postId)}/${commentId}`);
}

export async function reportPost(s: FeedServices, postId: string, reason: string): Promise<void> {
  const r = s.uid ? buildPostReport({ id: newId(), by: s.uid, postId, reason, now: s.clock.now() }) : null;
  if (!r) throw new Error('Say in a few words what is wrong.');
  await s.store.put(paths.reports, r);
}

export async function reportComment(s: FeedServices, postId: string, commentId: string, reason: string): Promise<void> {
  const r = s.uid ? buildCommentReport({ id: newId(), by: s.uid, postId, commentId, reason, now: s.clock.now() }) : null;
  if (!r) throw new Error('Say in a few words what is wrong.');
  await s.store.put(paths.reports, r);
}

/** s52: what the feed says when a post could not be deleted for want of a connection. */
export const DELETE_POST_NEEDS_CONNECTION = 'Deleting a post needs a connection. Try again when you are online.';

/** s52: the server could not be reached, or a write of this phone is still waiting for it. */
export class PostDeleteNeedsConnection extends Error {
  readonly code = 'unavailable';
  constructor() {
    super(DELETE_POST_NEEDS_CONNECTION);
    this.name = 'PostDeleteNeedsConnection';
  }
}

const SERVER = { source: 'server' } as const;
const CONFIRM = { confirm: 'server' } as const;

/**
 * The author deletes a post: every comment under it (the author may list them all), every like,
 * the post, and only then its photo (the pointer goes before the photo).
 * s52: comments and likes are read from the server, because this phone's cache rarely holds other
 * members' words, and every remove waits for the server. With no connection (or a write of this phone
 * still queued) it refuses with PostDeleteNeedsConnection before the post goes, so nothing is left behind
 * under a post that no longer exists.
 */
export async function deletePost(s: FeedServices, post: Post): Promise<void> {
  if (!s.uid || post.by !== s.uid) throw new Error('Only the author can delete a post.');
  try {
    if ((s.store.pendingWrites?.() ?? 0) > 0) throw new PostDeleteNeedsConnection();
    const comments = await s.store.list<Comment>(paths.comments(post.id), undefined, SERVER);
    const likes = await s.store.list<Like>(paths.likes(post.id), undefined, SERVER);
    for (const path of postDeletePaths(post.id, comments.map((c) => c.id), likes.map((l) => l.by))) await s.store.remove(path, CONFIRM);
  } catch (e) {
    if (hasCode(e, 'unavailable')) throw e instanceof PostDeleteNeedsConnection ? e : new PostDeleteNeedsConnection();
    throw e;
  }
  if (post.photoId) {
    try {
      await s.photos.remove(post.photoId);
    } catch {
      // The post is gone; a photo left behind is only a used slot, and Delete my account clears it.
    }
  }
}
