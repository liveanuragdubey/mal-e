// The two daily meters, over the Firestore REST API with the caller's own ID token. Firestore
// verifies the token and the rules check membership, the +1 step and both ceilings; this
// file reads first only so it can answer 403 and 429 correctly.
import { VISION_LIMITS } from './config';

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

type MeterDoc = { count: number; updateTime: string | null };   // updateTime null: no document yet

export type MeterOutcome =
  | { kind: 'ok'; user: number; all: number }   // the counts after this photo
  | { kind: 'status'; status: 401 | 403 | 502 }
  | { kind: 'limit'; scope: 'user' | 'all' };

const MAX_TRIES = 3;   // the first commit plus two retries after a failed precondition

/** Reads the uid from the token's payload without verifying it; Firestore does the verifying. */
export function uidFromToken(token: string): string | null {
  const part = token.split('.')[1];
  if (!part) return null;
  try {
    const b64 = part.replace(/-/g, '+').replace(/_/g, '/');
    const json = JSON.parse(Buffer.from(b64, 'base64').toString('utf8')) as { user_id?: unknown; sub?: unknown };
    const uid = typeof json.user_id === 'string' && json.user_id ? json.user_id : typeof json.sub === 'string' ? json.sub : '';
    return /^[A-Za-z0-9_-]{1,128}$/.test(uid) ? uid : null;
  } catch {
    return null;
  }
}

export function docRoot(projectId: string): string {
  return `projects/${projectId}/databases/(default)/documents`;
}

const API = 'https://firestore.googleapis.com/v1';

async function readMeter(fetchFn: Fetch, token: string, name: string): Promise<MeterDoc | { status: 401 | 403 | 502 }> {
  let res: Response;
  try {
    res = await fetchFn(`${API}/${name}`, { method: 'GET', headers: { Authorization: `Bearer ${token}` } });
  } catch {
    return { status: 502 };
  }
  if (res.status === 404) return { count: 0, updateTime: null };
  if (res.status === 401) return { status: 401 };
  if (res.status === 403) return { status: 403 };
  if (!res.ok) return { status: 502 };
  try {
    const doc = (await res.json()) as { fields?: { count?: { integerValue?: string | number } }; updateTime?: string };
    const n = Number(doc.fields?.count?.integerValue ?? 0);
    return { count: Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0, updateTime: doc.updateTime ?? null };
  } catch {
    return { status: 502 };
  }
}

function write(name: string, doc: MeterDoc) {
  return {
    update: { name, fields: { count: { integerValue: String(doc.count + 1) } } },
    currentDocument: doc.updateTime ? { updateTime: doc.updateTime } : { exists: false },
  };
}

type CommitOutcome = 'ok' | 'conflict' | 401 | 403 | 502;

async function commit(fetchFn: Fetch, token: string, root: string, writes: unknown[]): Promise<CommitOutcome> {
  let res: Response;
  try {
    res = await fetchFn(`${API}/${root}:commit`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes }),
    });
  } catch {
    return 502;
  }
  if (res.ok) return 'ok';
  if (res.status === 401) return 401;
  // 403: the rules refused. Between our read and the commit another photo may have reached a
  // ceiling, so a fresh read decides between 403 and 429.
  if (res.status === 403) return 403;
  // A precondition that no longer holds: someone else moved the count first.
  if (res.status === 409) return 'conflict';
  if (res.status === 400) {
    try {
      const body = (await res.json()) as { error?: { status?: string } };
      const s = body.error?.status;
      if (s === 'FAILED_PRECONDITION' || s === 'ALREADY_EXISTS' || s === 'ABORTED' || s === 'NOT_FOUND') return 'conflict';
    } catch {
      /* fall through */
    }
  }
  return 502;
}

/**
 * Reads both meters for the day, answers the ceilings, then commits both +1 steps in one
 * call with preconditions. On a failed precondition it reads again, twice at most, then
 * gives up with scope "all". Once this returns ok the photo is counted: a failed or refused
 * Claude call afterwards does not give the count back (the rules accept only +1 steps, and a
 * refund would let a caller loop for free).
 */
export async function meterPhoto(fetchFn: Fetch, token: string, uid: string, projectId: string, day: number): Promise<MeterOutcome> {
  const root = docRoot(projectId);
  const userName = `${root}/meters/${uid}/days/${day}`;
  const allName = `${root}/meters/_all/days/${day}`;
  let last: CommitOutcome = 'conflict';
  for (let i = 0; i < MAX_TRIES; i++) {
    const user = await readMeter(fetchFn, token, userName);
    if ('status' in user) return { kind: 'status', status: user.status };
    const all = await readMeter(fetchFn, token, allName);
    if ('status' in all) return { kind: 'status', status: all.status };
    if (user.count >= VISION_LIMITS.photoPerUserDay) return { kind: 'limit', scope: 'user' };
    if (all.count >= VISION_LIMITS.photoAllDay) return { kind: 'limit', scope: 'all' };
    last = await commit(fetchFn, token, root, [write(userName, user), write(allName, all)]);
    if (last === 'ok') return { kind: 'ok', user: user.count + 1, all: all.count + 1 };
    if (last === 401 || last === 502) return { kind: 'status', status: last };
  }
  if (last === 403) return { kind: 'status', status: 403 };
  return { kind: 'limit', scope: 'all' };
}
