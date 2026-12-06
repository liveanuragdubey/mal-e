// Events raised before consent wait in sessionStorage, so they survive Google sign-in's redirect
// (a page reload) and end with the tab or the app. At most 30; the oldest drop first.
import type { Params } from './privacy';

export const QUEUE_KEY = 'mal-e-analytics-queue';
export const QUEUE_MAX = 30;

export type Queued = { name: string; params: Params; pattern: string };

function storage(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

function isQueued(x: unknown): x is Queued {
  if (x === null || typeof x !== 'object') return false;
  const q = x as Record<string, unknown>;
  return typeof q.name === 'string' && typeof q.pattern === 'string' && q.params !== null && typeof q.params === 'object';
}

export function readQueue(): Queued[] {
  try {
    const raw = storage()?.getItem(QUEUE_KEY);
    if (!raw) return [];
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) ? list.filter(isQueued).slice(-QUEUE_MAX) : [];
  } catch {
    return [];
  }
}

export function pushQueue(item: Queued): void {
  try {
    const list = [...readQueue(), item].slice(-QUEUE_MAX);
    storage()?.setItem(QUEUE_KEY, JSON.stringify(list));
  } catch {
    // Storage full or blocked: the event is lost, which is the safe side.
  }
}

/** Empties the queue and returns what it held, oldest first. */
export function takeQueue(): Queued[] {
  const list = readQueue();
  clearQueue();
  return list;
}

export function clearQueue(): void {
  try {
    storage()?.removeItem(QUEUE_KEY);
  } catch {
    // nothing to do
  }
}
