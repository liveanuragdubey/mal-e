// Only members send. With the caller's own ID token the function reads members/{uid} and, when that is
// missing, admins/{uid} through Firestore's REST API: the rules let a member get their own members
// document and anyone signed in their own admins document, and nothing else, so no service account is
// needed. The same two documents decide isMember() in firestore.rules.

export const FIRESTORE_TIMEOUT_MS = 5_000;

/** Firestore's REST API. The rules suite passes the emulator's address (http://127.0.0.1:8080/v1) instead. */
export const FIRESTORE_REST_BASE = 'https://firestore.googleapis.com/v1';

/** not-member: neither document. unreachable: Firestore did not answer plainly, so try again. */
export type Membership = { ok: true } | { ok: false; why: 'not-member' | 'unreachable' };

export type MemberCheck = (args: { projectId: string; uid: string; idToken: string }) => Promise<Membership>;

/** A Firebase uid as it may go into a URL path. */
export const UID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export function documentUrl(projectId: string, path: string, base = FIRESTORE_REST_BASE): string {
  return `${base}/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${path}`;
}

/** Drops an answer's body unread: its text is never passed on or logged. */
export async function drop(res: Response): Promise<void> {
  try {
    await res.body?.cancel();
  } catch {
    /* already read or closed */
  }
}

/** The Firestore REST check. fetchImpl is the function's fetch; tests pass a stub or the emulator. */
export function firestoreMembers(fetchImpl: typeof fetch, timeoutMs = FIRESTORE_TIMEOUT_MS, baseUrl = FIRESTORE_REST_BASE): MemberCheck {
  // 'missing' covers "not found" and "not allowed": either way that document does not make a member.
  const exists = async (url: string, idToken: string): Promise<'yes' | 'missing' | 'unreachable'> => {
    try {
      const res = await fetchImpl(url, {
        headers: { authorization: `Bearer ${idToken}`, accept: 'application/json' },
        signal: AbortSignal.timeout(timeoutMs),
      });
      await drop(res);
      if (res.status === 404 || res.status === 403) return 'missing';
      return res.ok ? 'yes' : 'unreachable';
    } catch {
      return 'unreachable';
    }
  };

  return async ({ projectId, uid, idToken }) => {
    if (!UID_PATTERN.test(uid)) return { ok: false, why: 'not-member' };
    const member = await exists(documentUrl(projectId, `members/${uid}`, baseUrl), idToken);
    if (member === 'yes') return { ok: true };
    if (member === 'unreachable') return { ok: false, why: 'unreachable' };
    // An admin counts as a member (firestore.rules isMember), so the owner can write before any invite.
    const admin = await exists(documentUrl(projectId, `admins/${uid}`, baseUrl), idToken);
    if (admin === 'yes') return { ok: true };
    if (admin === 'unreachable') return { ok: false, why: 'unreachable' };
    return { ok: false, why: 'not-member' };
  };
}
