// @vitest-environment node
// api-src/feedback.ts, the file postbuild bundles: GET answers { configured: true } once
// FIREBASE_PROJECT_ID is set, other methods 405. No network: GET and 405 fetch nothing.
import { afterEach, describe, expect, it, vi } from 'vitest';

const URL_ = 'https://mal-e.example/api/feedback';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('api-src/feedback.ts', () => {
  it('GET reads FIREBASE_PROJECT_ID from the environment; PUT and DELETE answer 405', async () => {
    const fetchSpy = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchSpy);
    const { default: fn } = await import('../feedback');
    vi.stubEnv('FIREBASE_PROJECT_ID', 'demo-mal-e');
    const get = await fn.fetch(new Request(URL_));
    expect(get.status).toBe(200);
    expect(get.headers.get('cache-control')).toBe('no-store');
    expect(await get.json()).toEqual({ configured: true });

    vi.stubEnv('FIREBASE_PROJECT_ID', '');
    expect(await (await fn.fetch(new Request(URL_))).json()).toEqual({ configured: false });

    for (const method of ['PUT', 'DELETE']) {
      const res = await fn.fetch(new Request(URL_, { method, body: method === 'PUT' ? '{}' : undefined }));
      expect(res.status).toBe(405);
      expect(res.headers.get('allow')).toBe('GET, POST');
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('a POST with the project unset is 503 configured false, logged as one line with fn feedback', async () => {
    vi.stubEnv('FIREBASE_PROJECT_ID', '');
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const { default: fn } = await import('../feedback');
      const res = await fn.fetch(new Request(URL_, { method: 'POST', body: '{}' }));
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ ok: false, configured: false });
      expect(log.mock.calls).toEqual([[JSON.stringify({ fn: 'feedback', status: 503, stored: false, mailed: false, files: 0 })]]);
    } finally {
      log.mockRestore();
    }
  });
});
