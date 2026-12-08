// The one document this slice writes, a Post, built in one place. Plain module: no React and no
// Firebase, so the rules suite (tests-rules/r2-compose.test.ts) imports the very function the screen calls.
import { LIMITS } from '../../config/app';
import type { Ms, Post } from '../../domain/types';
import type { ParsedVideo } from './video';

/** A post tags at most this many catalogue plants. */
export const MAX_TAGS = 5;
/** The rules' limit on `attach.url`. */
export const LINK_MAX = 500;

export type Attach = NonNullable<Post['attach']>;

export type PostFields = {
  id: string;
  by: string;
  /** The token's name, `auth.user()?.displayName`: the rules compare it. */
  byName: string;
  text: string;
  video?: ParsedVideo | null;
  photo?: { photoId: string; thumb: string } | null;
  plantIds?: string[];
  attach?: Attach | null;
  now: Ms;
};

/**
 * A Post with only the keys the rules accept (id, by, byName, text, video, photoId, thumb, plantIds,
 * attach, hidden, createdAt). Optional keys that are not set are left out, never undefined or null.
 */
export function buildPost(f: PostFields): Post {
  const post: Post = {
    id: f.id,
    by: f.by,
    byName: f.byName,
    text: f.text.trim(),
    plantIds: [...new Set(f.plantIds ?? [])].slice(0, MAX_TAGS),
    hidden: false,
    createdAt: f.now,
  };
  if (f.video) post.video = { provider: f.video.provider, url: f.video.url, videoId: f.video.videoId };
  if (f.photo) {
    post.photoId = f.photo.photoId;
    post.thumb = f.photo.thumb;
  }
  if (f.attach) {
    post.attach = f.attach.type === 'listing' ? { type: 'listing', listingId: f.attach.listingId } : { type: 'link', url: f.attach.url };
  }
  return post;
}

/** The attach value for analytics: none, listing or link. */
export function attachKind(a: Attach | null | undefined): 'none' | 'listing' | 'link' {
  return a ? a.type : 'none';
}

/** An https link the rules accept, with its host; otherwise null. */
export function parseHttpsLink(text: string): { url: string; host: string } | null {
  const raw = (text ?? '').trim();
  // The rules match `^https://[^\s]+$`, case and all.
  if (!raw || raw.length > LINK_MAX || /\s/.test(raw) || !raw.startsWith('https://')) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !u.hostname) return null;
  return { url: raw, host: u.hostname };
}

/** The host of a stored link, or the text itself when it does not parse. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname || url;
  } catch {
    return url;
  }
}

/** Text length the counter shows; trimmed, as the post stores it. */
export const textLength = (text: string) => text.trim().length;
export const textTooLong = (text: string) => textLength(text) > LIMITS.postText;
