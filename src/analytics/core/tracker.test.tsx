import { act, cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Slot, __resetSlotsForTest, hasSlot, registerSlot } from '../../app/slots';
import { createLocalServices, type CoreServices, ServicesProvider } from '../../data/core/services';
import { ensureDemoSeed } from '../../data/core/demo';
import type { Profile } from '../../domain/types';
import { __resetForTest, __setEnvForTest, __setSinkForTest, analyticsState, type Sink } from './gate';
import './index';
import type { Params } from './privacy';
import { QUEUE_KEY } from './queue';
import { __resetTrackerForTest, AnalyticsTracker, routeFor } from './Tracker';

type Sent = { name: string; params: Params };

function recordingSink(): Sink & { sent: Sent[] } {
  const s = {
    sent: [] as Sent[],
    start: async () => true,
    send: (name: string, params: Params) => void s.sent.push({ name, params }),
    stop: () => undefined,
  };
  return s;
}

const USER = { uid: 'u-made-up-1', displayName: 'Asha Test' };

function profile(p: Partial<Profile>): Profile {
  return {
    uid: USER.uid,
    displayName: USER.displayName,
    city: null,
    consentAt: null,
    analyticsOn: null,
    isSeller: false,
    createdAt: 1_700_000_000_000,
    ...p,
  };
}

let nav: NavigateFunction | null = null;
function Nav() {
  nav = useNavigate();
  return null;
}

async function mount(core: CoreServices, path = '/') {
  const view = render(
    <ServicesProvider core={core}>
      <MemoryRouter initialEntries={[path]}>
        <Slot name="app.tracker" />
        <Nav />
      </MemoryRouter>
    </ServicesProvider>,
  );
  await waitFor(() => expect(nav).not.toBeNull());
  return view;
}

async function signedIn(p: Partial<Profile> | null): Promise<CoreServices> {
  const core = createLocalServices({ user: USER });
  if (p) await core.store.set(`users/${USER.uid}`, profile(p));
  return core;
}

let sink: ReturnType<typeof recordingSink>;

let registeredByIndex = false;

beforeEach(() => {
  registeredByIndex ||= hasSlot('app.tracker');
  __resetForTest();
  __resetTrackerForTest();
  __resetSlotsForTest();
  registerSlot('app.tracker', AnalyticsTracker);
  sessionStorage.clear();
  nav = null;
  sink = recordingSink();
  __setSinkForTest(sink);
  __setEnvForTest({ measurementId: 'G-TEST000' });
});

afterEach(() => {
  cleanup();
  __resetForTest();
  sessionStorage.clear();
  Reflect.deleteProperty(window, 'matchMedia');
});

describe('app.tracker (R-54)', () => {
  it('index.ts registers the slot', () => {
    expect(registeredByIndex).toBe(true);
  });

  it('matches addresses to route names and patterns', () => {
    expect(routeFor('/')).toEqual({ name: 'today', pattern: '/' });
    expect(routeFor('/garden/plant/abc123')).toEqual({ name: 'garden-plant', pattern: '/garden/plant/:id' });
    expect(routeFor('/garden/plan')).toEqual({ name: 'garden-plan', pattern: '/garden/plan' });
    expect(routeFor('/social/new')).toEqual({ name: 'social-new', pattern: '/social/new' });
    expect(routeFor('/shop/l-77')).toEqual({ name: 'shop-listing', pattern: '/shop/:id' });
    expect(routeFor('/no/such/page')).toEqual({ name: 'not-found', pattern: '/*' });
  });

  it('fires app_open once, then screen_view per route change, with origin plus pattern', async () => {
    const core = await signedIn({ consentAt: 1_700_000_000_000, analyticsOn: true });
    await mount(core, '/');
    await waitFor(() => expect(sink.sent.length).toBe(2));
    expect(analyticsState()).toBe('on');

    await act(async () => nav!('/garden/plant/rec-9f3k2?from=photo'));
    await act(async () => nav!('/plants/tulsi'));
    await act(async () => nav!('/plants/tulsi')); // same address: no new screen_view
    await act(async () => nav!('/settings'));

    const origin = location.origin;
    expect(sink.sent).toEqual([
      { name: 'app_open', params: { display: 'browser', page_location: origin + '/' } },
      { name: 'screen_view', params: { firebase_screen: 'today', firebase_screen_class: 'today', page_location: origin + '/' } },
      {
        name: 'screen_view',
        params: { firebase_screen: 'garden-plant', firebase_screen_class: 'garden-plant', page_location: origin + '/garden/plant/:id' },
      },
      { name: 'screen_view', params: { firebase_screen: 'plant', firebase_screen_class: 'plant', page_location: origin + '/plants/:catalogId' } },
      { name: 'screen_view', params: { firebase_screen: 'settings', firebase_screen_class: 'settings', page_location: origin + '/settings' } },
    ]);
    const all = JSON.stringify(sink.sent);
    expect(all).not.toMatch(/rec-9f3k2|tulsi|\?|from=|u-made-up|Asha/);
  });

  it('app_open fires once per page load, even when the tracker mounts again', async () => {
    const core = await signedIn({ consentAt: 1, analyticsOn: true });
    const first = await mount(core, '/garden');
    await waitFor(() => expect(sink.sent.length).toBe(2));
    first.unmount();
    nav = null;
    await mount(core, '/plants');
    await waitFor(() => expect(sink.sent.length).toBe(3));
    expect(sink.sent.filter((s) => s.name === 'app_open').length).toBe(1);
    expect(sink.sent[2]!.params.firebase_screen).toBe('plants');
  });

  it('reports display "standalone" from the Home Screen', async () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: (q: string) => ({ matches: q === '(display-mode: standalone)', media: q }),
    });
    const core = await signedIn({ consentAt: 1, analyticsOn: true });
    await mount(core, '/');
    await waitFor(() => expect(sink.sent.length).toBe(2));
    expect(sink.sent[0]).toEqual({ name: 'app_open', params: { display: 'standalone', page_location: location.origin + '/' } });
  });

  it('signed out: app_open and screen_view wait in the queue, nothing is sent', async () => {
    const core = createLocalServices({ user: null });
    await mount(core, '/');
    await waitFor(() => expect(JSON.parse(sessionStorage.getItem(QUEUE_KEY) ?? '[]').length).toBe(2));
    expect(sink.sent).toEqual([]);
    expect(analyticsState()).toBe('pending');
  });

  it('signed in before the consent step: pending; the switch on sends the queue', async () => {
    const core = await signedIn({ consentAt: null, analyticsOn: null });
    await mount(core, '/');
    await waitFor(() => expect(JSON.parse(sessionStorage.getItem(QUEUE_KEY) ?? '[]').length).toBe(2));
    expect(sink.sent).toEqual([]);
    await act(async () => core.store.set(`users/${USER.uid}`, profile({ consentAt: 2, analyticsOn: true })));
    await waitFor(() => expect(sink.sent.map((s) => s.name)).toEqual(['app_open', 'screen_view']));
    expect(sessionStorage.getItem(QUEUE_KEY)).toBeNull();
  });

  it('consent with the switch off sends nothing and drops the queue', async () => {
    const core = await signedIn({ consentAt: 2, analyticsOn: false });
    await mount(core, '/');
    await act(async () => nav!('/garden'));
    await new Promise((r) => setTimeout(r, 0));
    expect(sink.sent).toEqual([]);
    expect(sessionStorage.getItem(QUEUE_KEY)).toBeNull();
    expect(analyticsState()).toBe('off');
  });

  it('switching off in Settings stops events', async () => {
    const core = await signedIn({ consentAt: 2, analyticsOn: true });
    await mount(core, '/');
    await waitFor(() => expect(sink.sent.length).toBe(2));
    await act(async () => core.store.set(`users/${USER.uid}`, profile({ consentAt: 2, analyticsOn: false })));
    await waitFor(() => expect(analyticsState()).toBe('off'));
    await act(async () => nav!('/garden'));
    expect(sink.sent.length).toBe(2);
  });

  it('the demo sends nothing and queues nothing (R-35)', async () => {
    const core = createLocalServices({ demo: true });
    await ensureDemoSeed(core.store, 1_700_000_000_000);
    await mount(core, '/');
    await act(async () => nav!('/garden'));
    await new Promise((r) => setTimeout(r, 0));
    expect(sink.sent).toEqual([]);
    expect(sessionStorage.getItem(QUEUE_KEY)).toBeNull();
    expect(analyticsState()).toBe('unavailable');
  });
});
