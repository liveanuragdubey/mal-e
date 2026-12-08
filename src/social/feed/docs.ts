// The documents the feed writes, and the pure readers of a post's video and link, as plain functions.
// No React and no Firebase here: tests-rules/r2-feed.test.ts imports these same builders, so the
// emulator checks exactly what the screen writes.
import { paths } from '../../data/core/paths';
import type { Comment, Like, Ms, Post, Report } from '../../domain/types';

/** LIMITS.commentText, repeated here so the rules test can import this file without the app config. */
export const COMMENT_MAX = 300;
export const REPORT_MAX = 1500;

/** The Like document at posts/{postId}/likes/{uid}. */
export function buildLike(uid: string, now: Ms): Like {
  return { by: uid, at: now };
}

/** Trimmed comment text, or null when it is empty or longer than `max` characters. */
export function commentText(raw: string, max = COMMENT_MAX): string | null {
  const t = raw.trim();
  if (!t || [...t].length > max) return null;
  return t;
}

/**
 * The Comment a member adds. `byName` must be the token's name (auth.user().displayName).
 * Returns null when the text is empty or too long; the screen refuses it then.
 */
export function buildComment(input: { id: string; by: string; byName: string; text: string; now: Ms; max?: number }): Comment | null {
  const text = commentText(input.text, input.max);
  if (text === null) return null;
  return { id: input.id, by: input.by, byName: input.byName, text, hidden: false, createdAt: input.now };
}

/** A report on a post; reason trimmed, 1 to 1,500 characters (null when empty). */
export function buildPostReport(input: { id: string; by: string; postId: string; reason: string; now: Ms }): Report | null {
  const reason = input.reason.trim().slice(0, REPORT_MAX);
  if (!reason) return null;
  return { id: input.id, by: input.by, targetType: 'post', targetId: input.postId, reason, status: 'open', createdAt: input.now };
}

/** A report on a comment: targetId is `${postId}/${commentId}` (the admin splits it). */
export function buildCommentReport(input: { id: string; by: string; postId: string; commentId: string; reason: string; now: Ms }): Report | null {
  const reason = input.reason.trim().slice(0, REPORT_MAX);
  if (!reason) return null;
  return {
    id: input.id,
    by: input.by,
    targetType: 'comment',
    targetId: `${input.postId}/${input.commentId}`,
    reason,
    status: 'open',
    createdAt: input.now,
  };
}

/**
 * What the author removes to delete a post, in order: every comment, every like, then the post.
 * (Firestore keeps subcollections when a parent goes; the like and comment rules read the post, so it goes last.)
 */
export function postDeletePaths(postId: string, commentIds: string[], likeUids: string[]): string[] {
  return [
    ...commentIds.map((id) => `${paths.comments(postId)}/${id}`),
    ...likeUids.map((uid) => paths.like(postId, uid)),
    paths.post(postId),
  ];
}

// ---------- video and links ----------

const VIDEO_ID = /^[A-Za-z0-9_-]{6,20}$/;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'www.youtu.be']);
const INSTAGRAM_HOSTS = new Set(['instagram.com', 'www.instagram.com', 'm.instagram.com']);

function parseHttps(url: string | undefined | null): URL | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' ? u : null;
  } catch {
    return null;
  }
}

/** The YouTube video id in a watch, youtu.be or Shorts address, or null. */
export function youtubeIdFromUrl(url: string): string | null {
  const u = parseHttps(url);
  if (!u || !YOUTUBE_HOSTS.has(u.host)) return null;
  let id: string | null = null;
  if (u.host.endsWith('youtu.be')) id = u.pathname.split('/')[1] ?? null;
  else if (u.pathname.startsWith('/shorts/')) id = u.pathname.split('/')[2] ?? null;
  else if (u.pathname === '/watch') id = u.searchParams.get('v');
  return id && VIDEO_ID.test(id) ? id : null;
}

export type VideoView =
  | { kind: 'youtube'; id: string; short: boolean; embed: string }
  | { kind: 'instagram'; url: string }
  | { kind: 'text'; text: string }
  | { kind: 'none' };

/** The player address: youtube-nocookie only. */
export function embedUrl(id: string): string {
  return `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1`;
}

/**
 * How a post's video shows. A YouTube player only for provider 'youtube' on a YouTube https address
 * with a valid id; an Instagram anchor only for an https Instagram address; anything else as text.
 */
export function videoView(video: Post['video']): VideoView {
  if (!video) return { kind: 'none' };
  if (video.provider === 'youtube') {
    const u = parseHttps(video.url);
    if (u && YOUTUBE_HOSTS.has(u.host)) {
      const id = video.videoId && VIDEO_ID.test(video.videoId) ? video.videoId : youtubeIdFromUrl(video.url);
      if (id) return { kind: 'youtube', id, short: u.pathname.startsWith('/shorts/'), embed: embedUrl(id) };
    }
  }
  if (video.provider === 'instagram') {
    const u = parseHttps(video.url);
    if (u && INSTAGRAM_HOSTS.has(u.host)) return { kind: 'instagram', url: u.href };
  }
  return video.url ? { kind: 'text', text: video.url } : { kind: 'none' };
}

/** An attached outside link, only when it is https: its address and host. Anything else gives null. */
export function safeLink(url: string | undefined | null): { url: string; host: string } | null {
  const u = parseHttps(url);
  if (!u || !u.host) return null;
  return { url: u.href, host: u.host };
}

/** Feed rows merged by id with the author's own posts, newest first. */
export function mergePosts(feed: Post[], mine: Post[]): Post[] {
  const byId = new Map<string, Post>();
  for (const p of feed) byId.set(p.id, p);
  for (const p of mine) byId.set(p.id, p);
  return [...byId.values()].sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
}
