// The photo-help client: askVision(task, blob, context, deps). In the demo, or on a page with no Firebase
// adapter, it answers from the local samples and calls nobody. Otherwise it shrinks the photo, POSTs
// /api/vision with the person's ID token, maps every error reply to a VisionError, writes appState/vision
// on a 503, and fires `photo_help` once per answer.
import { track } from '../analytics/core';
import { getAdapter } from '../data/core/adapters';
import { paths } from '../data/core/paths';
import type { Auth, Photos, Store } from '../data/core/store';
import type { DiagnoseResult, IdentifyResult, Ms, VisionState } from '../domain/types';
import { sampleFor } from './samples';

export type VisionTask = 'identify' | 'diagnose';
export type VisionMode = 'sample' | 'live';

/** The keys the function reads; all strings, the note cut to 500 characters. Nothing else is sent. */
export type VisionContext = { plantName?: string; botanical?: string; city?: string; season?: string; note?: string };

export type VisionAnswer<T extends VisionTask = VisionTask> = {
  mode: VisionMode;
  task: T;
  result: T extends 'identify' ? IdentifyResult : DiagnoseResult;
  remaining?: number;
};

export type VisionErrorKind =
  | 'sign-in' // 401
  | 'not-member' // 403
  | 'too-large' // 413
  | 'refused' // 422
  | 'limit' // 429
  | 'no-answer' // 502 and anything unexpected
  | 'paused' // 503
  | 'busy' // 502 { error: 'busy' }: the AI service is overloaded or rate-limited for a moment
  | 'quota' // 429 { error: 'quota' }: the AI service's free daily allowance is used up
  | 'bad-request' // 400
  | 'network' // fetch itself failed
  | 'photo'; // the phone could not prepare the photo

export class VisionError extends Error {
  readonly kind: VisionErrorKind;
  readonly status?: number;
  readonly scope?: 'user' | 'all';
  readonly reason?: 'credits' | 'key';
  readonly detail?: unknown;
  constructor(kind: VisionErrorKind, opts: { status?: number; scope?: 'user' | 'all'; reason?: 'credits' | 'key'; cause?: unknown } = {}) {
    super(`vision: ${kind}${opts.status ? ` (${opts.status})` : ''}`);
    this.name = 'VisionError';
    this.kind = kind;
    this.status = opts.status;
    this.scope = opts.scope;
    this.reason = opts.reason;
    this.detail = opts.cause;
  }
}

export type VisionServices = { store: Store; auth: Auth; photos: Photos; clock: { now(): Ms }; demo: boolean };

export type VisionDeps = {
  services: VisionServices;
  /** Default: globalThis.fetch. */
  fetch?: typeof fetch;
  /** Force live or sample; default: live when not the demo and the Firebase adapter is configured. */
  live?: boolean;
  /** The sample answer's pause, so it feels like a real check. Default 700 ms. */
  delayMs?: number;
};

/** Live answers need the Firebase adapter: a project id in the build and the adapter registered. */
export function liveAvailable(): boolean {
  return Boolean(import.meta.env.VITE_FIREBASE_PROJECT_ID) && getAdapter('firebase') !== null;
}

export function isLive(deps: VisionDeps): boolean {
  if (deps.services.demo) return false;
  return deps.live ?? liveAvailable();
}

function cleanContext(context: VisionContext | undefined): VisionContext | undefined {
  if (!context) return undefined;
  const out: VisionContext = {};
  for (const key of ['plantName', 'botanical', 'city', 'season', 'note'] as const) {
    const v = context[key];
    if (typeof v === 'string' && v.trim()) out[key] = key === 'note' ? v.trim().slice(0, 500) : v.trim();
  }
  return Object.keys(out).length ? out : undefined;
}

const OUTCOME: Partial<Record<VisionErrorKind, 'refused' | 'paused' | 'limit'>> = { refused: 'refused', paused: 'paused', limit: 'limit', quota: 'limit' };

function report(task: VisionTask, mode: VisionMode, outcome: 'ok' | 'refused' | 'paused' | 'limit' | 'error') {
  track('photo_help', { task, mode, outcome });
}

const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    const body: unknown = await res.json();
    return body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function isAnswer(body: Record<string, unknown>, task: VisionTask): boolean {
  const r = body.result as Record<string, unknown> | undefined;
  if (!r || typeof r !== 'object' || typeof r.isPlant !== 'boolean') return false;
  return task === 'identify' ? Array.isArray(r.candidates) : Array.isArray(r.causes) && Array.isArray(r.doNow) && Array.isArray(r.avoid);
}

async function callLive<T extends VisionTask>(task: T, blob: Blob, context: VisionContext | undefined, deps: VisionDeps): Promise<VisionAnswer<T>> {
  const { services } = deps;
  let image: { mediaType: 'image/jpeg'; data: string };
  try {
    image = await services.photos.forVision(blob);
  } catch (e) {
    throw new VisionError('photo', { cause: e });
  }
  const token = await services.auth.idToken().catch(() => null);
  if (!token) throw new VisionError('sign-in', { status: 401 });

  const doFetch = deps.fetch ?? globalThis.fetch.bind(globalThis);
  const ctx = cleanContext(context);
  let res: Response;
  try {
    res = await doFetch('/api/vision', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(ctx ? { task, image, context: ctx } : { task, image }),
    });
  } catch (e) {
    throw new VisionError('network', { cause: e });
  }
  const body = await readJson(res);
  const status = res.status;
  if (status === 200) {
    if (!isAnswer(body, task)) throw new VisionError('no-answer', { status });
    const mode: VisionMode = body.mode === 'sample' ? 'sample' : 'live';
    const answer = { mode, task, result: body.result } as VisionAnswer<T>;
    if (typeof body.remaining === 'number') answer.remaining = body.remaining;
    return answer;
  }
  if (status === 401) throw new VisionError('sign-in', { status });
  if (status === 403) throw new VisionError('not-member', { status });
  if (status === 413) throw new VisionError('too-large', { status });
  if (status === 422) throw new VisionError('refused', { status });
  if (status === 429 && body.error === 'quota') throw new VisionError('quota', { status });
  if (status === 429) throw new VisionError('limit', { status, scope: body.scope === 'all' ? 'all' : 'user' });
  if (status === 502 && body.error === 'busy') throw new VisionError('busy', { status });
  if (status === 400) throw new VisionError('bad-request', { status });
  if (status === 503) {
    const reason = body.reason === 'key' ? 'key' : 'credits';
    const state: VisionState = { paused: reason, at: services.clock.now() };
    try {
      await services.store.set(paths.appStateVision, state);
    } catch {
      // The screen still shows the paused state from the error itself.
    }
    throw new VisionError('paused', { status, reason });
  }
  throw new VisionError('no-answer', { status });
}

/**
 * Asks photo help about one photo. Resolves with the answer or rejects with a VisionError.
 * Fires `photo_help` { task, mode, outcome } once, after any write the answer causes.
 */
export async function askVision<T extends VisionTask>(task: T, blob: Blob, context: VisionContext | undefined, deps: VisionDeps): Promise<VisionAnswer<T>> {
  if (!isLive(deps)) {
    await wait(deps.delayMs ?? 700);
    const result = sampleFor(task, blob.size) as VisionAnswer<T>['result'];
    report(task, 'sample', 'ok');
    return { mode: 'sample', task, result };
  }
  try {
    const answer = await callLive(task, blob, context, deps);
    report(task, answer.mode, 'ok');
    return answer;
  } catch (e) {
    const err = e instanceof VisionError ? e : new VisionError('no-answer', { cause: e });
    report(task, 'live', OUTCOME[err.kind] ?? 'error');
    throw err;
  }
}
