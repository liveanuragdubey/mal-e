// Outside links on a post: https only, at most 500 characters (the rules' limit).
export const LINK_MAX = 500;

/** The link and its host when the text is an https address the rules accept; otherwise null. */
export function parseLink(text: string): { url: string; host: string } | null {
  const raw = text.trim();
  if (!raw || raw.length > LINK_MAX) return null;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || !u.host) return null;
  return { url: raw, host: u.host };
}

/** The host of a stored link, or the text itself when it does not parse. */
export function hostOf(url: string): string {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
}

/** A path that keeps `?demo=1` while the demo is on. */
export function demoPath(path: string, demo: boolean): string {
  return demo ? `${path}${path.includes('?') ? '&' : '?'}demo=1` : path;
}
