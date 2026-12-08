// Small helpers for the feed.

/** A path that keeps `?demo=1` while the demo is on (the same rule as the shell's withDemo). */
export function demoPath(path: string, demo: boolean): string {
  return demo ? `${path}${path.includes('?') ? '&' : '?'}demo=1` : path;
}
