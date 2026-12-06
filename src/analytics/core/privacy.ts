// What may leave the phone: only the declared parameters of a known event, as plain strings,
// numbers or booleans; never a string that looks like an e-mail or a phone number; `query` cut to
// 40 characters. Used when an event is raised (before it is queued) and again at send time.
import { EVENTS, isEventName } from './events';

export type Params = Record<string, string | number | boolean>;

export const QUERY_MAX = 40;
/** Google Analytics keeps at most 100 characters of a parameter value. */
export const VALUE_MAX = 100;

const EMAIL = /\S+@\S+\.\S+/;

/** An e-mail address anywhere in the string. */
export function looksLikeEmail(s: string): boolean {
  return EMAIL.test(s);
}

/** A run of 10 or more digits (spaces, dashes, dots and brackets between them ignored), with or without +91. */
export function looksLikePhone(s: string): boolean {
  return /\d{10,}/.test(s.replace(/[\s\-().+]/g, ''));
}

/** The safe copy of an event's parameters, or null for an unknown event. */
export function cleanParams(name: string, raw: unknown): Params | null {
  if (!isEventName(name)) return null;
  const declared = EVENTS[name].params as Record<string, string>;
  const out: Params = {};
  if (raw === null || typeof raw !== 'object') return out;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    const kind = declared[key];
    if (!kind || typeof value !== kind) continue;
    if (typeof value === 'string') {
      if (looksLikeEmail(value) || looksLikePhone(value)) continue;
      const max = key === 'query' ? QUERY_MAX : VALUE_MAX;
      out[key] = value.slice(0, max);
    } else if (typeof value === 'number') {
      if (Number.isFinite(value)) out[key] = value;
    } else if (typeof value === 'boolean') {
      out[key] = value;
    }
  }
  return out;
}

/** `page_location`: the origin plus the route pattern, with no query string and no fragment. */
export function pageLocation(origin: string, pattern: string): string {
  const path = pattern.split(/[?#]/)[0] || '/';
  return origin + (path.startsWith('/') ? path : '/' + path);
}
