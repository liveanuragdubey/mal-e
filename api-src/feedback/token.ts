// Firebase ID token check without a service account (ported from Orenda's api/_lib/token.ts).
// Google's public keys for securetoken@system.gserviceaccount.com sign every Firebase ID token with RS256.
// The keys are cached for the life of the function instance and refreshed when their max-age runs out.
// The sender's name and e-mail in a stored message come from here only, never from the body, because the
// rules compare them with the same token's claims.

export const GOOGLE_JWK_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

/** Finds the public key for a key id, or null when there is none. Tests inject their own. */
export type KeySource = (kid: string) => Promise<CryptoKey | null>;

export interface VerifiedUser {
  uid: string;
  /** The `name` claim exactly as it is, '' when missing: the rules compare with token.get('name', ''). */
  name: string;
  /** The `email` claim exactly as it is, '' when missing: the rules compare with token.get('email', ''). */
  email: string;
  /** The `email_verified` claim, false when missing. */
  emailVerified: boolean;
}

/** The token is not good: answer "not signed in". */
export class TokenError extends Error {}

/** Google's keys could not be fetched: answer "try again", never "sign in again". */
export class KeysUnavailable extends Error {}

/** How long the key fetch may take. */
export const KEY_FETCH_TIMEOUT_MS = 5_000;
/** A key id not in the cache refetches the keys, at most this often. */
const REFETCH_GAP_MS = 60_000;
/** Allowed difference between this server's clock and Google's, in seconds. */
const SKEW_S = 60;

interface Jwk {
  kid?: string;
  kty?: string;
  n?: string;
  e?: string;
}

/** Reads max-age from a Cache-Control header, in seconds. */
export function maxAgeOf(header: string | null): number {
  const m = header ? /max-age=(\d+)/i.exec(header) : null;
  return m ? Number(m[1]) : 0;
}

/** The Google key source, cached per instance; honours the answer's max-age. */
export function googleKeySource(fetchImpl: typeof fetch = fetch, now: () => number = Date.now): KeySource {
  let cache: { keys: Map<string, CryptoKey>; until: number; at: number } | null = null;
  let pending: Promise<Map<string, CryptoKey>> | null = null;

  const load = async (): Promise<Map<string, CryptoKey>> => {
    const res = await fetchImpl(GOOGLE_JWK_URL, { signal: AbortSignal.timeout(KEY_FETCH_TIMEOUT_MS) });
    if (!res.ok) throw new KeysUnavailable('key fetch failed');
    const body = (await res.json()) as { keys?: Jwk[] };
    const keys = new Map<string, CryptoKey>();
    for (const k of body.keys ?? []) {
      if (!k.kid || k.kty !== 'RSA' || !k.n || !k.e) continue;
      const key = await crypto.subtle.importKey(
        'jwk',
        { kty: 'RSA', n: k.n, e: k.e, alg: 'RS256', ext: true },
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
        false,
        ['verify'],
      );
      keys.set(k.kid, key);
    }
    cache = { keys, until: now() + maxAgeOf(res.headers.get('cache-control')) * 1000, at: now() };
    return keys;
  };
  const reload = () =>
    (pending ??= load().finally(() => {
      pending = null;
    }));

  return async (kid) => {
    if (cache && cache.until > now()) {
      const hit = cache.keys.get(kid);
      // Google adds a new key before signing with it; a key id we have never seen gets one fresh look.
      if (hit || now() - cache.at < REFETCH_GAP_MS) return hit ?? null;
    }
    return (await reload()).get(kid) ?? null;
  };
}

function b64urlJson(part: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new TokenError('not an object');
  return parsed as Record<string, unknown>;
}

/**
 * Checks a Firebase ID token: RS256 signature by a Google key, `aud` is the project, `iss` is securetoken
 * for the project, `exp` in the future, `iat` not in the future, `sub` set. Throws TokenError on anything
 * else, KeysUnavailable when Google's keys could not be had.
 */
export async function verifyIdToken(token: string, opts: { projectId: string; keys: KeySource; nowMs?: number }): Promise<VerifiedUser> {
  const { projectId, keys } = opts;
  if (!projectId) throw new TokenError('no project id');
  const parts = token.split('.');
  if (parts.length !== 3 || parts.some((p) => !/^[A-Za-z0-9_-]+$/.test(p))) throw new TokenError('malformed');
  const [h, p, s] = parts as [string, string, string];

  let header: Record<string, unknown>;
  let payload: Record<string, unknown>;
  try {
    header = b64urlJson(h);
    payload = b64urlJson(p);
  } catch {
    throw new TokenError('malformed');
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new TokenError('bad header');

  let key: CryptoKey | null;
  try {
    key = await keys(header.kid);
  } catch {
    throw new KeysUnavailable('no keys');
  }
  if (!key) throw new TokenError('unknown key');

  const ok = await crypto.subtle.verify({ name: 'RSASSA-PKCS1-v1_5' }, key, Buffer.from(s, 'base64url'), new TextEncoder().encode(`${h}.${p}`));
  if (!ok) throw new TokenError('bad signature');

  const nowS = Math.floor((opts.nowMs ?? Date.now()) / 1000);
  if (payload.aud !== projectId) throw new TokenError('bad audience');
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) throw new TokenError('bad issuer');
  if (typeof payload.exp !== 'number' || payload.exp <= nowS - SKEW_S) throw new TokenError('expired');
  if (typeof payload.iat !== 'number' || payload.iat > nowS + SKEW_S) throw new TokenError('issued in the future');
  if (typeof payload.sub !== 'string' || payload.sub.length === 0 || payload.sub.length > 128) throw new TokenError('no subject');

  return {
    uid: payload.sub,
    name: typeof payload.name === 'string' ? payload.name : '',
    email: typeof payload.email === 'string' ? payload.email : '',
    emailVerified: payload.email_verified === true,
  };
}
