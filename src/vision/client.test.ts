import { afterEach, describe, expect, it, vi } from 'vitest';
import { paths } from '../data/core/paths';
import type { IdentifyResult, VisionState } from '../domain/types';
import { askVision, VisionError } from './client';
import { DIAGNOSE_SAMPLES, IDENTIFY_SAMPLES } from './samples';
import { makeServices, NOW, photoFile, recordEvents, resetEvents, scriptedFetch } from './testkit';

const IDENT: IdentifyResult = { isPlant: true, candidates: [{ catalogId: 'tulsi', botanical: 'Ocimum tenuiflorum', common: 'Tulsi', confidence: 'high', why: 'Leaves' }], note: '' };

afterEach(() => {
  resetEvents();
  vi.restoreAllMocks();
});

describe('askVision in sample mode', () => {
  it('never calls fetch in the demo and answers a local sample with mode "sample"', async () => {
    const sent = await recordEvents();
    const s = await makeServices({ demo: true });
    const spy = vi.spyOn(globalThis, 'fetch');
    const f = scriptedFetch([]);
    const a = await askVision('identify', photoFile(), undefined, { services: s, fetch: f, live: true, delayMs: 0 });
    const d = await askVision('diagnose', photoFile(7), { note: 'x' }, { services: s, fetch: f, delayMs: 0 });
    expect(a.mode).toBe('sample');
    expect(IDENTIFY_SAMPLES).toContain(a.result);
    expect(d.mode).toBe('sample');
    expect(DIAGNOSE_SAMPLES).toContain(d.result);
    expect(f.calls).toHaveLength(0);
    expect(spy).not.toHaveBeenCalled();
    expect(s.photos.forVisionCalls).toBe(0);
    expect(sent.filter((e) => e.name === 'photo_help').map((e) => e.params)).toEqual([
      expect.objectContaining({ task: 'identify', mode: 'sample', outcome: 'ok' }),
      expect.objectContaining({ task: 'diagnose', mode: 'sample', outcome: 'ok' }),
    ]);
  });

  it('answers from samples on a page with no Firebase adapter', async () => {
    const s = await makeServices();
    const f = scriptedFetch([]);
    const a = await askVision('identify', photoFile(), undefined, { services: s, fetch: f, delayMs: 0 });
    expect(a.mode).toBe('sample');
    expect(f.calls).toHaveLength(0);
  });

  it('has at least two identify and three diagnose samples, all on catalogue ids or none', async () => {
    const { getPlant } = await import('../catalog/core');
    expect(IDENTIFY_SAMPLES.length).toBeGreaterThanOrEqual(2);
    expect(DIAGNOSE_SAMPLES.map((d) => d.issue)).toEqual(expect.arrayContaining(['Overwatering', 'Mealybugs', 'Sunburn']));
    for (const r of IDENTIFY_SAMPLES) for (const c of r.candidates) if (c.catalogId) expect(getPlant(c.catalogId), c.catalogId).toBeTruthy();
  });
});

describe('askVision live', () => {
  it('posts the photo with the token, no-store, and only the allowed context keys', async () => {
    const sent = await recordEvents();
    const s = await makeServices();
    const f = scriptedFetch([{ status: 200, body: { mode: 'live', task: 'diagnose', result: DIAGNOSE_SAMPLES[0], remaining: 5 } }]);
    const ctx = { plantName: 'Tulsi', city: 'Delhi', season: 'winter', note: 'n'.repeat(700), extra: 'nope' } as never;
    const a = await askVision('diagnose', photoFile(), ctx, { services: s, fetch: f, live: true });
    expect(a).toMatchObject({ mode: 'live', task: 'diagnose', remaining: 5 });
    expect(f.calls).toHaveLength(1);
    const { url, init } = f.calls[0]!;
    expect(url).toBe('/api/vision');
    expect(init.method).toBe('POST');
    expect(init.cache).toBe('no-store');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-token');
    const body = JSON.parse(String(init.body));
    expect(body.task).toBe('diagnose');
    expect(body.image).toEqual({ mediaType: 'image/jpeg', data: 'QUJD' });
    expect(Object.keys(body.context).sort()).toEqual(['city', 'note', 'plantName', 'season']);
    expect(body.context.note).toHaveLength(500);
    expect(sent.find((e) => e.name === 'photo_help')?.params).toMatchObject({ task: 'diagnose', mode: 'live', outcome: 'ok' });
  });

  const cases: [number, unknown, string, string][] = [
    [401, { error: 'sign-in' }, 'sign-in', 'error'],
    [403, { error: 'not-member' }, 'not-member', 'error'],
    [413, { error: 'too-large' }, 'too-large', 'error'],
    [422, { error: 'refused' }, 'refused', 'refused'],
    [429, { error: 'limit', scope: 'all' }, 'limit', 'limit'],
    [502, { error: 'not-configured' }, 'no-answer', 'error'],
    [400, { error: 'bad-request' }, 'bad-request', 'error'],
    [502, { error: 'busy' }, 'busy', 'error'],
    [429, { error: 'quota' }, 'quota', 'limit'],
  ];
  for (const [status, body, kind, outcome] of cases) {
    it(`maps ${status} to ${kind} and fires outcome ${outcome}, with no paused state`, async () => {
      const sent = await recordEvents();
      const s = await makeServices();
      const f = scriptedFetch([{ status, body }]);
      const err = await askVision('identify', photoFile(), undefined, { services: s, fetch: f, live: true }).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(VisionError);
      expect((err as VisionError).kind).toBe(kind);
      if (kind === 'limit') expect((err as VisionError).scope).toBe('all');
      expect(await s.store.get(paths.appStateVision)).toBeNull();
      expect(sent.filter((e) => e.name === 'photo_help').map((e) => e.params)).toEqual([expect.objectContaining({ task: 'identify', mode: 'live', outcome })]);
    });
  }

  it('on a 503 writes appState/vision with the reason, then fires outcome paused', async () => {
    const sent = await recordEvents();
    const s = await makeServices();
    const f = scriptedFetch([{ status: 503, body: { error: 'paused', reason: 'key' } }]);
    const err = (await askVision('diagnose', photoFile(), undefined, { services: s, fetch: f, live: true }).catch((e: unknown) => e)) as VisionError;
    expect(err.kind).toBe('paused');
    expect(err.reason).toBe('key');
    expect(await s.store.get<VisionState>(paths.appStateVision)).toEqual({ paused: 'key', at: NOW });
    expect(sent.find((e) => e.name === 'photo_help')?.params).toMatchObject({ task: 'diagnose', mode: 'live', outcome: 'paused' });
  });

  it('a dropped connection is a network error with outcome error', async () => {
    const sent = await recordEvents();
    const s = await makeServices();
    const f = scriptedFetch([new TypeError('Failed to fetch')]);
    const err = (await askVision('identify', photoFile(), undefined, { services: s, fetch: f, live: true }).catch((e: unknown) => e)) as VisionError;
    expect(err.kind).toBe('network');
    expect(sent.find((e) => e.name === 'photo_help')?.params).toMatchObject({ outcome: 'error' });
  });

  it('a 200 with no usable result is no-answer', async () => {
    const s = await makeServices();
    const f = scriptedFetch([{ status: 200, body: { mode: 'live', task: 'identify', result: { nope: 1 } } }]);
    const err = (await askVision('identify', photoFile(), undefined, { services: s, fetch: f, live: true }).catch((e: unknown) => e)) as VisionError;
    expect(err.kind).toBe('no-answer');
  });

  it('a 200 sample reply from the function keeps mode sample', async () => {
    const s = await makeServices();
    const f = scriptedFetch([{ status: 200, body: { mode: 'sample', task: 'identify', result: IDENT } }]);
    const a = await askVision('identify', photoFile(), undefined, { services: s, fetch: f, live: true });
    expect(a.mode).toBe('sample');
  });
});
