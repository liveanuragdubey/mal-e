// @vitest-environment node
// The ID token check: Google's RS256 keys, this project only, the claims the rules compare with.
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { GOOGLE_JWK_URL, KeysUnavailable, googleKeySource, maxAgeOf, verifyIdToken } from './token';
import { NOW_MS, PROJECT, SENDER_EMAIL, SENDER_NAME, makeKeys, signToken } from './testkit';

let keys: Awaited<ReturnType<typeof makeKeys>>;
beforeAll(async () => {
  keys = await makeKeys();
});

const check = (token: string) => verifyIdToken(token, { projectId: PROJECT, keys: keys.source, nowMs: NOW_MS });
const nowS = Math.floor(NOW_MS / 1000);

describe('verifyIdToken', () => {
  it('passes a token signed by the key, for this project, with its claims as they are', async () => {
    await expect(check(await signToken(keys.pair.privateKey))).resolves.toEqual({ uid: 'user-1', name: SENDER_NAME, email: SENDER_EMAIL, emailVerified: false });
    await expect(check(await signToken(keys.pair.privateKey, { email_verified: true }))).resolves.toMatchObject({ emailVerified: true });
    await expect(check(await signToken(keys.pair.privateKey, { name: ' Spaced ' }))).resolves.toMatchObject({ name: ' Spaced ' });
    await expect(check(await signToken(keys.pair.privateKey, { name: undefined, email: undefined }))).resolves.toMatchObject({ name: '', email: '' });
    await expect(check(await signToken(keys.pair.privateKey, { name: 42, email_verified: 'true' }))).resolves.toMatchObject({ name: '', emailVerified: false });
  });

  it('refuses a wrong audience, issuer, an expired token, one from the future, an empty subject', async () => {
    await expect(check(await signToken(keys.pair.privateKey, { aud: 'other-project' }))).rejects.toThrow(/audience/);
    await expect(check(await signToken(keys.pair.privateKey, { iss: 'https://securetoken.google.com/other' }))).rejects.toThrow(/issuer/);
    await expect(check(await signToken(keys.pair.privateKey, { iat: nowS - 7200, exp: nowS - 3600 }))).rejects.toThrow(/expired/);
    await expect(check(await signToken(keys.pair.privateKey, { iat: nowS + 3600 }))).rejects.toThrow(/future/);
    await expect(check(await signToken(keys.pair.privateKey, { sub: '' }))).rejects.toThrow(/subject/);
  });

  it('refuses a bad signature, a swapped payload, an unknown key, another algorithm and junk', async () => {
    const other = await makeKeys();
    await expect(check(await signToken(other.pair.privateKey))).rejects.toThrow(/signature/);
    const [h, , s] = (await signToken(keys.pair.privateKey)).split('.');
    const forged = Buffer.from(JSON.stringify({ aud: PROJECT, iss: `https://securetoken.google.com/${PROJECT}`, sub: 'admin-1', iat: 1, exp: 9e9 })).toString('base64url');
    await expect(check(`${h}.${forged}.${s}`)).rejects.toThrow(/signature/);
    await expect(check(await signToken(keys.pair.privateKey, {}, { kid: 'nope' }))).rejects.toThrow(/unknown key/);
    await expect(check(await signToken(keys.pair.privateKey, {}, { alg: 'none' }))).rejects.toThrow(/header/);
    await expect(check('not.a.token!')).rejects.toThrow();
    await expect(check('')).rejects.toThrow();
  });

  it('a key source that fails is KeysUnavailable, never a sign-in error', async () => {
    const failing = async () => {
      throw new Error('down');
    };
    await expect(verifyIdToken(await signToken(keys.pair.privateKey), { projectId: PROJECT, keys: failing, nowMs: NOW_MS })).rejects.toBeInstanceOf(KeysUnavailable);
  });
});

describe('googleKeySource', () => {
  it('fetches the keys once with a 5 s timeout and keeps them for their max-age', async () => {
    const jwk = (await crypto.subtle.exportKey('jwk', keys.pair.publicKey)) as JsonWebKey;
    const inits: (RequestInit | undefined)[] = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toBe(GOOGLE_JWK_URL);
      inits.push(init);
      return new Response(JSON.stringify({ keys: [{ ...jwk, kid: 'k1', alg: 'RS256', use: 'sig' }] }), { headers: { 'cache-control': 'public, max-age=600, must-revalidate' } });
    });
    let now = NOW_MS;
    const source = googleKeySource(fetchMock as unknown as typeof fetch, () => now);
    await expect(verifyIdToken(await signToken(keys.pair.privateKey), { projectId: PROJECT, keys: source, nowMs: NOW_MS })).resolves.toMatchObject({ uid: 'user-1' });
    await source('k1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(inits[0]?.signal).toBeInstanceOf(AbortSignal);
    now += 601_000;
    expect(await source('k1')).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(await source('missing')).toBeNull();
  });

  it('reads max-age', () => {
    expect(maxAgeOf('public, max-age=21600, must-revalidate')).toBe(21600);
    expect(maxAgeOf(null)).toBe(0);
  });
});
