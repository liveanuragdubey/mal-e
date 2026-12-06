import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  __resetForTest,
  __setEnvForTest,
  __setSinkForTest,
  __sinkLoadAttemptsForTest,
  analyticsState,
  markDemo,
  screen,
  setAnalyticsAllowed,
  track,
  type Sink,
} from './gate';
import type { Params } from './privacy';
import { QUEUE_KEY, QUEUE_MAX } from './queue';

type Sent = { name: string; params: Params };

function recordingSink(supported = true): Sink & { sent: Sent[]; starts: number; stops: number } {
  const s = {
    sent: [] as Sent[],
    starts: 0,
    stops: 0,
    start: async () => {
      s.starts++;
      return supported;
    },
    send: (name: string, params: Params) => void s.sent.push({ name, params }),
    stop: () => void s.stops++,
  };
  return s;
}

/** Lets the sink's start() promise settle. */
const settle = () => new Promise((r) => setTimeout(r, 0));

function queued(): { name: string }[] {
  return JSON.parse(sessionStorage.getItem(QUEUE_KEY) ?? '[]') as { name: string }[];
}

beforeEach(() => {
  __resetForTest();
  sessionStorage.clear();
  history.replaceState(null, '', '/');
});
afterEach(() => {
  __resetForTest();
  sessionStorage.clear();
  history.replaceState(null, '', '/');
});

describe('nothing is sent unless every condition holds (R-54, R-35)', () => {
  it('sends after consent with the switch on, with page_location', async () => {
    const sink = recordingSink();
    __setSinkForTest(sink);
    __setEnvForTest({ measurementId: 'G-TEST000' });
    setAnalyticsAllowed(true);
    await settle();
    expect(analyticsState()).toBe('on');
    track('task_done', { kind: 'water', result: 'done' });
    expect(sink.sent).toEqual([
      { name: 'task_done', params: { kind: 'water', result: 'done', page_location: location.origin + '/' } },
    ]);
  });

  it('sends nothing in demo mode (the address or the services flag)', async () => {
    for (const how of ['address', 'session', 'services'] as const) {
      __resetForTest();
      sessionStorage.clear();
      history.replaceState(null, '', '/');
      const sink = recordingSink();
      __setSinkForTest(sink);
      __setEnvForTest({ measurementId: 'G-TEST000' });
      if (how === 'address') history.replaceState(null, '', '/?demo=1');
      if (how === 'session') sessionStorage.setItem('mal-e-demo', '1');
      if (how === 'services') markDemo(true);
      track('welcome_shown');
      setAnalyticsAllowed(true);
      await settle();
      track('task_done', { kind: 'water', result: 'done' });
      expect(sink.sent, how).toEqual([]);
      expect(sink.starts, how).toBe(0);
      expect(sessionStorage.getItem(QUEUE_KEY), how).toBeNull();
      expect(analyticsState(), how).toBe('unavailable');
    }
  });

  it('sends nothing without VITE_FIREBASE_MEASUREMENT_ID', async () => {
    const sink = recordingSink();
    __setSinkForTest(sink);
    __setEnvForTest({ measurementId: undefined });
    track('welcome_shown');
    setAnalyticsAllowed(true);
    await settle();
    track('welcome_shown');
    expect(sink.sent).toEqual([]);
    expect(sink.starts).toBe(0);
    expect(analyticsState()).toBe('unavailable');
  });

  it('sends nothing before consent, and holds the events', async () => {
    const sink = recordingSink();
    __setSinkForTest(sink);
    __setEnvForTest({ measurementId: 'G-TEST000' });
    track('welcome_shown');
    track('sign_in_done', { method: 'google' });
    await settle();
    expect(sink.sent).toEqual([]);
    expect(sink.starts).toBe(0);
    expect(analyticsState()).toBe('pending');
    expect(queued().map((q) => q.name)).toEqual(['welcome_shown', 'sign_in_done']);
  });

  it('sends nothing when the sink reports unsupported, and drops the queue', async () => {
    const sink = recordingSink(false);
    __setSinkForTest(sink);
    __setEnvForTest({ measurementId: 'G-TEST000' });
    track('welcome_shown');
    setAnalyticsAllowed(true);
    await settle();
    track('task_done', { kind: 'water', result: 'done' });
    expect(sink.starts).toBe(1);
    expect(sink.sent).toEqual([]);
    expect(sessionStorage.getItem(QUEUE_KEY)).toBeNull();
    expect(analyticsState()).toBe('unavailable');
  });

  it('stops sending after setAnalyticsAllowed(false)', async () => {
    const sink = recordingSink();
    __setSinkForTest(sink);
    __setEnvForTest({ measurementId: 'G-TEST000' });
    setAnalyticsAllowed(true);
    await settle();
    track('welcome_shown');
    expect(sink.sent.length).toBe(1);
    document.cookie = '_ga=GA1.1.123.456; path=/';
    document.cookie = '_ga_TEST000=GS1.1.789; path=/';
    document.cookie = 'keep=1; path=/';
    setAnalyticsAllowed(false);
    expect(sink.stops).toBe(1);
    expect(analyticsState()).toBe('off');
    expect(document.cookie).not.toMatch(/_ga/);
    expect(document.cookie).toMatch(/keep=1/);
    track('task_done', { kind: 'water', result: 'done' });
    screen('garden', '/garden');
    await settle();
    expect(sink.sent.length).toBe(1);
    expect(sessionStorage.getItem(QUEUE_KEY)).toBeNull();
  });

  it('a switch-off while the sink is starting wins', async () => {
    const sink = recordingSink();
    __setSinkForTest(sink);
    __setEnvForTest({ measurementId: 'G-TEST000' });
    track('welcome_shown');
    setAnalyticsAllowed(true);
    setAnalyticsAllowed(false);
    await settle();
    track('task_done', { kind: 'water', result: 'done' });
    expect(sink.sent).toEqual([]);
    expect(sink.stops).toBe(1);
    expect(analyticsState()).toBe('off');
  });

  it('never loads the Firebase sink under vitest without a test sink', async () => {
    __setEnvForTest({ measurementId: 'G-TEST000' });
    track('welcome_shown');
    setAnalyticsAllowed(true);
    await settle();
    expect(__sinkLoadAttemptsForTest()).toBe(0);
    expect(analyticsState()).toBe('unavailable');
    expect(sessionStorage.getItem(QUEUE_KEY)).toBeNull();
  });

  it('no file in the core imports firebase or the Firebase sink directly', () => {
    const dir = resolve(process.cwd(), 'src/analytics/core');
    for (const f of readdirSync(dir)) {
      if (!/\.tsx?$/.test(f) || f.endsWith('.test.ts')) continue;
      const src = readFileSync(resolve(dir, f), 'utf8');
      expect(src, f).not.toMatch(/from ['"]firebase/);
      expect(src, f).not.toMatch(/import\(['"][^'"]*firebase/);
      expect(src, f).not.toMatch(/setUserId|setUserProperties/);
    }
  });

  it('track never throws, even when the sink does', async () => {
    const sink = recordingSink();
    sink.send = () => {
      throw new Error('sink down');
    };
    __setSinkForTest(sink);
    __setEnvForTest({ measurementId: 'G-TEST000' });
    setAnalyticsAllowed(true);
    await settle();
    expect(() => track('welcome_shown')).not.toThrow();
    // @ts-expect-error a bad call from untyped code
    expect(() => track('page_view', null)).not.toThrow();
  });
});

describe('the queue before consent (R-54, R-32)', () => {
  function setup() {
    const sink = recordingSink();
    __setSinkForTest(sink);
    __setEnvForTest({ measurementId: 'G-TEST000' });
    return sink;
  }

  it('holds at most 30 events in sessionStorage, the oldest dropping first', () => {
    setup();
    for (let i = 0; i < 35; i++) track('plant_search', { result_count: i, script: 'latin' });
    const q = queued() as unknown as { params: { result_count: number } }[];
    expect(q.length).toBe(QUEUE_MAX);
    expect(q[0]!.params.result_count).toBe(5);
    expect(q[29]!.params.result_count).toBe(34);
  });

  it('survives a reload (Google sign-in redirect) and sends in order once allowed', async () => {
    const sink = setup();
    screen('today', '/');
    track('welcome_shown');
    track('sign_in_done', { method: 'google' });
    // A reload: module state is fresh, sessionStorage is kept.
    __resetForTest({ reload: true });
    __setSinkForTest(sink);
    __setEnvForTest({ measurementId: 'G-TEST000' });
    track('invite_ok');
    expect(queued().length).toBe(4);
    setAnalyticsAllowed(true);
    await settle();
    expect(sink.sent.map((s) => s.name)).toEqual(['screen_view', 'welcome_shown', 'sign_in_done', 'invite_ok']);
    expect(sink.sent[1]!.params.page_location).toBe(location.origin + '/');
    expect(sessionStorage.getItem(QUEUE_KEY)).toBeNull();
    track('consent_done');
    expect(sink.sent.at(-1)!.name).toBe('consent_done');
  });

  it('declining drops the queue', async () => {
    const sink = setup();
    track('welcome_shown');
    track('invite_ok');
    setAnalyticsAllowed(false);
    expect(sessionStorage.getItem(QUEUE_KEY)).toBeNull();
    track('city_set', { city: 'Pune', how: 'search' });
    await settle();
    expect(sessionStorage.getItem(QUEUE_KEY)).toBeNull();
    expect(sink.sent).toEqual([]);
    expect(sink.starts).toBe(0);
  });

  it('the queue holds no e-mail, phone number or undeclared field', () => {
    setup();
    track('plant_search', { result_count: 0, script: 'latin', query: 'meera.k@example.com' });
    // @ts-expect-error an undeclared parameter from untyped code
    track('task_done', { kind: 'water', result: 'done', uid: 'u-made-up' });
    const raw = sessionStorage.getItem(QUEUE_KEY) ?? '';
    expect(raw).not.toMatch(/example\.com|u-made-up|uid/);
  });
});
