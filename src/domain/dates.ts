import type { Ms } from './types';

const DAY_MS = 86_400_000;

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** 'YYYY-MM-DD' for the instant, in the phone's local time. */
export function dayString(ms: Ms): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** UTC days since 1970-01-01: the meter's day number. */
export function epochDay(ms: Ms): number {
  return Math.floor(ms / DAY_MS);
}

/** Local midnight at the start of a 'YYYY-MM-DD' day. */
export function dayStart(day: string): Ms {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1).getTime();
}

/** The day string n calendar days after (or before, when negative) the given day. */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return dayString(new Date(y ?? 1970, (m ?? 1) - 1, (d ?? 1) + n).getTime());
}

/** Whole calendar days from day a to day b (b - a), ignoring daylight-saving shifts. */
export function daysBetween(a: string, b: string): number {
  return Math.round((dayStart(b) - dayStart(a)) / DAY_MS);
}
