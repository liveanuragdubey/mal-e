// Wave 26 (main loop): a post's full photo loads only once the post comes near the screen, or when
// its viewer opens, so opening the feed on mobile data fetches the photos in sight and no more.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetForTest } from '../../analytics/core/gate';
import { createLocalStore } from '../../data/core/localStore';
import { paths } from '../../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../../data/core/services';
import type { Ms, Post, Profile } from '../../domain/types';
import { ToastProvider } from '../../ui';
import { SocialScreen } from './SocialScreen';

// Made-up people only.
const ME = 'u-tara';
const OTHER = 'u-dev';
const NOW: Ms = Date.UTC(2026, 11, 14, 6, 0, 0);
const JPEG = 'data:image/jpeg;base64,AAAA';

type Watcher = { cb: IntersectionObserverCallback; els: Element[] };
let watchers: Watcher[] = [];

class FakeObserver {
  private w: Watcher;
  constructor(cb: IntersectionObserverCallback) {
    this.w = { cb, els: [] };
    watchers.push(this.w);
  }
  observe(el: Element) {
    this.w.els.push(el);
  }
  disconnect() {
    this.w.els = [];
  }
  unobserve() {}
  takeRecords() {
    return [];
  }
}

/** Tells every observer watching `el` that it is now near the screen. */
function bringNear(el: Element) {
  for (const w of watchers) {
    if (w.els.includes(el)) w.cb([{ isIntersecting: true, target: el } as unknown as IntersectionObserverEntry], {} as IntersectionObserver);
  }
}

beforeEach(() => {
  __resetForTest();
  watchers = [];
  vi.stubGlobal('IntersectionObserver', FakeObserver);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  __resetForTest();
});

function post(id: string, createdAt: Ms): Post {
  return { id, by: OTHER, byName: 'Dev Arora', text: `Post ${id}`, plantIds: [], hidden: false, createdAt, thumb: JPEG, photoId: `${OTHER}_${id}` };
}

async function setup(): Promise<{ core: CoreServices; url: ReturnType<typeof vi.fn> }> {
  const store = createLocalStore({ persist: false });
  const core = createLocalServices({ store, user: { uid: ME, displayName: 'Tara Menon' }, clock: { now: () => NOW } });
  const profile: Profile = { uid: ME, displayName: 'Tara Menon', city: null, consentAt: NOW, analyticsOn: false, isSeller: false, createdAt: NOW };
  await store.set(paths.user(ME), profile);
  await store.set(paths.member(ME), { code: 'GREEN1', joinedAt: NOW, uid: ME });
  await store.put(paths.posts, post('p1', NOW - 60_000));
  await store.put(paths.posts, post('p2', NOW - 120_000));
  const url = vi.fn(async (id: string) => `blob:full-${id}`);
  core.photos.url = url;
  return { core, url };
}

function show(core: CoreServices) {
  return render(
    <MemoryRouter initialEntries={['/social']}>
      <ServicesProvider core={core}>
        <ToastProvider>
          <SocialScreen />
        </ToastProvider>
      </ServicesProvider>
    </MemoryRouter>,
  );
}

describe('the feed loads a full photo only when it is needed', () => {
  it('no full photo is read until its post comes near the screen; then only that one', async () => {
    const { core, url } = await setup();
    show(core);
    const first = await screen.findByTestId('photo-p1');
    await screen.findByTestId('photo-p2');
    expect(url).not.toHaveBeenCalled();
    const box = first.closest('.feed-photo');
    expect(box).toBeTruthy();
    act(() => bringNear(box!));
    await waitFor(() => expect(url).toHaveBeenCalledWith(`${OTHER}_p1`));
    expect(url).not.toHaveBeenCalledWith(`${OTHER}_p2`);
  });

  it('opening the viewer loads the full photo even before the post came near', async () => {
    const { core, url } = await setup();
    show(core);
    fireEvent.click(await screen.findByTestId('photo-p2'));
    await waitFor(() => expect(url).toHaveBeenCalledWith(`${OTHER}_p2`));
  });

  it('without IntersectionObserver the photos load at once', async () => {
    vi.unstubAllGlobals();
    const saved = (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
    delete (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver;
    try {
      const { core, url } = await setup();
      show(core);
      await waitFor(() => expect(url).toHaveBeenCalledTimes(2));
    } finally {
      if (saved) (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = saved;
    }
  });
});
