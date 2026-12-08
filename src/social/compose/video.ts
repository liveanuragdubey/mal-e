// Video links on a post: YouTube or Instagram only, https only, hosts compared exactly.
// The stored `url` is the text the person pasted, trimmed and otherwise unchanged: the feed (s23)
// treats a YouTube url whose path starts `/shorts/` as a Short.

export type ParsedVideo = { provider: 'youtube' | 'instagram'; url: string; videoId: string };

/** The rules' limit on `video.url`. */
export const VIDEO_URL_MAX = 500;

const YOUTUBE_HOSTS = new Set(['www.youtube.com', 'youtube.com', 'm.youtube.com']);
const YOUTU_BE = 'youtu.be';
const INSTAGRAM_HOSTS = new Set(['www.instagram.com', 'instagram.com']);

/** Video and reel ids: letters, digits, `_` and `-`, 6 to 20 of them. */
export const VIDEO_ID = /^[A-Za-z0-9_-]{6,20}$/;

const okId = (id: string | null | undefined): id is string => typeof id === 'string' && VIDEO_ID.test(id);

/** The path's parts, without empty ones: `/shorts/abc/` gives ['shorts', 'abc']. */
const parts = (pathname: string) => pathname.split('/').filter(Boolean);

/**
 * The provider and id of a YouTube or Instagram link, or null.
 * YouTube: `/watch?v=<id>`, `youtu.be/<id>`, `/shorts/<id>` (www, bare or m. host).
 * Instagram: `/reel/<id>`, `/reels/<id>` and `/p/<id>`.
 */
export function parseVideoUrl(text: string): ParsedVideo | null {
  const raw = (text ?? '').trim();
  if (!raw || raw.length > VIDEO_URL_MAX) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.port !== '' || u.username !== '' || u.password !== '') return null;
  const host = u.hostname.toLowerCase();
  const p = parts(u.pathname);

  if (YOUTUBE_HOSTS.has(host)) {
    if (p.length === 1 && p[0] === 'watch') {
      const v = u.searchParams.get('v');
      return okId(v) ? { provider: 'youtube', url: raw, videoId: v } : null;
    }
    if (p.length === 2 && p[0] === 'shorts' && okId(p[1])) return { provider: 'youtube', url: raw, videoId: p[1] };
    return null;
  }
  if (host === YOUTU_BE) {
    return p.length === 1 && okId(p[0]) ? { provider: 'youtube', url: raw, videoId: p[0] } : null;
  }
  if (INSTAGRAM_HOSTS.has(host)) {
    if (p.length === 2 && (p[0] === 'reel' || p[0] === 'reels' || p[0] === 'p') && okId(p[1])) {
      return { provider: 'instagram', url: raw, videoId: p[1] };
    }
    return null;
  }
  return null;
}

export const VIDEO_ERROR = 'Paste a YouTube or Instagram link';
