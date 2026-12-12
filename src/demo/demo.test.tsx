// Check 3: with `?demo=1` no Firebase module loads, askVision answers identify and diagnose from the
// local samples without calling fetch, every screen shows the "Demo data" label, a recording analytics
// sink stays empty through a tour of every tab and the menu, and Reset demo restores the seed.
// The whole app is mounted as main.tsx mounts it (mount.ts, then App), on the address /?demo=1.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const loaded = vi.hoisted(() => new Set<string>());
vi.mock('firebase/app', () => {
  loaded.add('firebase/app');
  return { getApps: () => [], initializeApp: () => ({}) };
});
vi.mock('firebase/auth', () => {
  loaded.add('firebase/auth');
  return {};
});
vi.mock('firebase/firestore', () => {
  loaded.add('firebase/firestore');
  return {};
});
vi.mock('firebase/analytics', () => {
  loaded.add('firebase/analytics');
  return {};
});

import { __setEnvForTest, __setSinkForTest, type Sink } from '../analytics/core/gate';
import { currentDemoSeed, DEMO_UID } from '../data/core/demo';
import { createServices } from '../data/core/services';
import { paths } from '../data/core/paths';
import type { PlantEntry } from '../domain/types';
import { askVision } from '../vision/client';
import { DIAGNOSE_SAMPLES, IDENTIFY_SAMPLES } from '../vision/samples';
import { seedSolace } from './seed';

type Recorded = { start: number; sent: { name: string; params: unknown }[]; stop: number };
const rec: Recorded = { start: 0, sent: [], stop: 0 };
const sink: Sink = {
  async start() {
    rec.start++;
    return true;
  },
  send(name, params) {
    rec.sent.push({ name, params });
  },
  stop() {
    rec.stop++;
  },
};

let fetchSpy: ReturnType<typeof vi.fn>;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  sessionStorage.clear();
  window.history.replaceState({}, '', '/?demo=1');
  // A build with analytics configured, and a sink that records anything that would leave the phone.
  __setEnvForTest({ measurementId: 'G-DEMOTEST00' });
  __setSinkForTest(sink);
  fetchSpy = vi.fn(async () => {
    throw new Error('the demo must not call fetch');
  });
  globalThis.fetch = fetchSpy as unknown as typeof fetch;
  await import('../app/mount');
  await import('./seed');
});

afterAll(() => {
  cleanup();
  __setSinkForTest(null);
  globalThis.fetch = realFetch;
  window.history.replaceState({}, '', '/');
  sessionStorage.clear();
});

const blob = (n = 1) => new Blob([new Uint8Array(1000 + n)], { type: 'image/jpeg' });

describe('the demo calls nobody', () => {
  it('builds demo services on the local store with the Solace seed and loads nothing from firebase', async () => {
    const s = await createServices({ env: { VITE_FIREBASE_PROJECT_ID: 'demo-mal-e' }, search: '?demo=1', session: null });
    expect(s.demo).toBe(true);
    expect(currentDemoSeed()).toBe(seedSolace);
    expect((await s.store.list<PlantEntry>(paths.plants(DEMO_UID))).length).toBe(9);
    expect([...loaded]).toEqual([]);
  });

  it('askVision answers identify and diagnose from local samples without calling fetch', async () => {
    const services = await createServices({ env: { VITE_FIREBASE_PROJECT_ID: 'demo-mal-e' }, search: '?demo=1', session: null });
    const id = await askVision('identify', blob(1), undefined, { services, delayMs: 0 });
    const dx = await askVision('diagnose', blob(2), { note: 'Yellow leaves' }, { services, delayMs: 0, live: true });
    expect(id.mode).toBe('sample');
    expect(IDENTIFY_SAMPLES).toContain(id.result);
    expect(dx.mode).toBe('sample');
    expect(DIAGNOSE_SAMPLES).toContain(dx.result);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(rec.sent).toEqual([]);
  });
});

describe('a tour of the demo app', () => {
  const TABS: [string, string][] = [
    ['nav-garden', 'screen-garden'],
    ['nav-plants', 'screen-plants'],
    ['nav-photo', 'screen-photo'],
    ['nav-today', 'screen-today'],
  ];
  const MENU: [string, string][] = [
    ['social', 'social'],
    ['shop', 'shop'],
    ['my-shop', 'my-shop'],
    ['my-requests', 'requests'],
    ['settings', 'settings'],
  ];

  async function expectScreen(testId: string) {
    const root = await screen.findByTestId(testId, undefined, { timeout: 4000 });
    expect(screen.getByTestId('demo-label').textContent).toBe('Demo data');
    return root;
  }

  async function openMenu(item: string) {
    // Every tab's header carries the menu button; a detail screen has Back in its place.
    fireEvent.click(screen.getByTestId('nav-today'));
    await expectScreen('screen-today');
    fireEvent.click(screen.getAllByTestId('menu-open')[0]!);
    fireEvent.click(await screen.findByTestId(`menu-${item}`));
  }

  it('shows the Demo data label on every screen, sends no analytics and calls no fetch; Reset demo restores the seed', async () => {
    const { App } = await import('../app/App');
    render(<App />);
    const today = await expectScreen('screen-today');
    expect(screen.queryByTestId('welcome')).toBeNull();
    // Today greets nobody by name: the demo profile is "Demo", and the screen never says it.
    await waitFor(() => expect(today.textContent).toMatch(/to do|All calm/));
    expect(today.textContent).not.toMatch(/\bDemo\b/);

    for (const [tab, root] of TABS) {
      fireEvent.click(screen.getByTestId(tab));
      await expectScreen(root);
    }

    // My garden: the seed's count, a plant, a space and the floor plan.
    fireEvent.click(screen.getByTestId('nav-garden'));
    const garden = await expectScreen('screen-garden');
    await within(garden).findByText('7 plants at home, 2 planned.');
    fireEvent.click(await screen.findByTestId('open-plant-demo-hibiscus'));
    await expectScreen('screen-garden-plant');
    fireEvent.click(screen.getByTestId('nav-garden'));
    await expectScreen('screen-garden');
    fireEvent.click(await screen.findByTestId('act-open-plan'));
    await expectScreen('screen-garden-plan');
    window.history.pushState({}, '', '/space/living-balcony?demo=1');
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await expectScreen('screen-space');

    for (const [item, route] of MENU) {
      await openMenu(item);
      await expectScreen(`screen-${route}`);
    }

    // Add a plant that is not in the seed, then Reset demo puts the garden back.
    window.history.pushState({}, '', '/plants/aparajita?demo=1');
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await expectScreen('screen-plant');
    fireEvent.click(screen.getByTestId('act-add-garden'));
    fireEvent.click(within(await screen.findByTestId('sheet-add')).getByTestId('act-save-add'));
    await screen.findByTestId('plant-added');
    fireEvent.click(screen.getByTestId('nav-garden'));
    await within(await expectScreen('screen-garden')).findByText('8 plants at home, 2 planned.');

    await openMenu('settings');
    await expectScreen('screen-settings');
    fireEvent.click(screen.getByTestId('act-reset-demo'));
    fireEvent.click(await screen.findByTestId('act-confirm-reset'));
    await waitFor(() => expect(screen.queryByTestId('act-confirm-reset')).toBeNull(), { timeout: 4000 });
    fireEvent.click(screen.getByTestId('nav-garden'));
    await within(await expectScreen('screen-garden')).findByText('7 plants at home, 2 planned.');
    expect(screen.queryByText(/Aparajita/)).toBeNull();

    expect(rec).toEqual({ start: 0, sent: [], stop: expect.any(Number) });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect([...loaded]).toEqual([]);
  }, 30_000);
});
