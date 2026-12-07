import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ga = vi.hoisted(() => {
  const analytics = { instance: 'analytics' };
  return {
    analytics,
    isSupported: vi.fn(async () => true),
    setConsent: vi.fn(),
    initializeAnalytics: vi.fn(() => analytics),
    setAnalyticsCollectionEnabled: vi.fn(),
    logEvent: vi.fn(),
    setUserId: vi.fn(),
    setUserProperties: vi.fn(),
  };
});
const app = vi.hoisted(() => ({ name: '[DEFAULT]', options: { measurementId: 'G-TEST123' } }));

vi.mock('firebase/analytics', () => ga);
vi.mock('../../data/firebase/app', () => ({ getFirebaseApp: vi.fn(async () => app) }));

import { __resetSinkForTest, sink } from './sink';
import defaultSink from './sink';

function cookieNames(): string[] {
  return document.cookie
    .split(';')
    .map((c) => c.split('=')[0]!.trim())
    .filter(Boolean);
}

describe('Google Analytics sink', () => {
  beforeEach(() => {
    __resetSinkForTest();
    vi.clearAllMocks();
    ga.isSupported.mockResolvedValue(true);
  });
  afterEach(() => {
    for (const n of cookieNames()) document.cookie = `${n}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
  });

  it('is shaped as the core’s Sink, as a named and a default export', () => {
    expect(defaultSink).toBe(sink);
    expect(typeof sink.start).toBe('function');
    expect(typeof sink.send).toBe('function');
    expect(typeof sink.stop).toBe('function');
  });

  it('does nothing when isSupported() is false', async () => {
    ga.isSupported.mockResolvedValue(false);
    expect(await sink.start('G-TEST123')).toBe(false);
    expect(ga.setConsent).not.toHaveBeenCalled();
    expect(ga.initializeAnalytics).not.toHaveBeenCalled();
    expect(ga.setAnalyticsCollectionEnabled).not.toHaveBeenCalled();
    sink.send('app_open', { display: 'browser' });
    expect(ga.logEvent).not.toHaveBeenCalled();
  });

  it('sets consent before init, with ad storage and signals denied and analytics storage granted', async () => {
    expect(await sink.start('G-TEST123', '/garden/plant/:id')).toBe(true);
    expect(ga.setConsent).toHaveBeenCalledWith({
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
      analytics_storage: 'granted',
    });
    expect(ga.setConsent.mock.invocationCallOrder[0]!).toBeLessThan(ga.initializeAnalytics.mock.invocationCallOrder[0]!);
    expect(ga.initializeAnalytics).toHaveBeenCalledWith(app, {
      config: {
        send_page_view: false,
        allow_google_signals: false,
        allow_ad_personalization_signals: false,
        page_location: `${location.origin}/garden/plant/:id`,
      },
    });
    expect(ga.setAnalyticsCollectionEnabled).toHaveBeenLastCalledWith(ga.analytics, true);
  });

  it('starting again after a stop reuses the one analytics instance', async () => {
    await sink.start('G-TEST123');
    sink.stop();
    await sink.start('G-TEST123');
    expect(ga.initializeAnalytics).toHaveBeenCalledTimes(1);
    expect(ga.setAnalyticsCollectionEnabled).toHaveBeenLastCalledWith(ga.analytics, true);
  });

  it('send logs the event and never throws', async () => {
    await sink.start('G-TEST123');
    sink.send('task_done', { kind: 'water', result: 'done', page_location: 'https://example.app/' });
    expect(ga.logEvent).toHaveBeenCalledWith(ga.analytics, 'task_done', { kind: 'water', result: 'done', page_location: 'https://example.app/' });
    ga.logEvent.mockImplementationOnce(() => {
      throw new Error('gtag gone');
    });
    expect(() => sink.send('app_open', { display: 'standalone' })).not.toThrow();
  });

  it('switching off disables collection and clears the _ga cookies, leaving others', async () => {
    await sink.start('G-TEST123');
    document.cookie = '_ga=GA1.1.123.456; path=/';
    document.cookie = '_ga_TEST123=GS1.1.789; path=/';
    document.cookie = 'keep_me=1; path=/';
    expect(cookieNames()).toEqual(expect.arrayContaining(['_ga', '_ga_TEST123', 'keep_me']));
    sink.stop();
    expect(ga.setAnalyticsCollectionEnabled).toHaveBeenLastCalledWith(ga.analytics, false);
    expect(cookieNames().filter((n) => n.startsWith('_ga'))).toEqual([]);
    expect(cookieNames()).toContain('keep_me');
  });

  it('stop before any start still clears the cookies and does not throw', () => {
    document.cookie = '_ga=GA1.1.1.1; path=/';
    expect(() => sink.stop()).not.toThrow();
    expect(cookieNames()).not.toContain('_ga');
    expect(ga.setAnalyticsCollectionEnabled).not.toHaveBeenCalled();
  });

  it('never sets a user id or user properties', async () => {
    await sink.start('G-TEST123');
    sink.send('consent_done', {});
    sink.stop();
    expect(ga.setUserId).not.toHaveBeenCalled();
    expect(ga.setUserProperties).not.toHaveBeenCalled();
    const src = readFileSync(resolve(process.cwd(), 'src/analytics/firebase/sink.ts'), 'utf8');
    expect(src).not.toMatch(/setUserId|setUserProperties/);
  });

  it('is the only file in the app that imports firebase/analytics', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx|mjs|js)$/.test(name) && !/\.test\.tsx?$/.test(name)) files.push(p);
      }
    };
    const cwd = process.cwd();
    for (const d of ['src', 'api-src']) {
      try {
        walk(resolve(cwd, d));
      } catch {
        // folder missing
      }
    }
    const importers = files
      .filter((f) => /(from\s+|import\s*\(\s*|import\s+)['"](firebase|@firebase)\/analytics['"]/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(cwd, f).split('\\').join('/'));
    expect(importers).toEqual(['src/analytics/firebase/sink.ts']);
  });
});
