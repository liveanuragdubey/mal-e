// s52: the release 2 review's feed findings (requirements-4, data-1, requirements-7, data-3, data-4, harm-1).
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as FS from 'firebase/firestore';
import { __resetForTest } from '../../analytics/core/gate';
import { registerSlot } from '../../app/slots';
import { createLocalStore } from '../../data/core/localStore';
import { paths } from '../../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../../data/core/services';
import { StoreError, type Photos, type Store } from '../../data/core/store';
import { createFakeFirestore, type FakeQuery } from '../../data/firebase/fakeFirestore';
import { createFirestoreStore, type FirestoreApi } from '../../data/firebase/firestoreStore';
import type { Comment, Like, Listing, Ms, Post, Profile } from '../../domain/types';
import { ListingCard } from '../../shop/browse/ListingCard';
import { recordTap } from '../../shop/referrals/taps';
import { ToastProvider } from '../../ui';
import { DELETE_POST_NEEDS_CONNECTION, deletePost, PostDeleteNeedsConnection } from './actions';
import { isDataImage, opensListing } from './PostCard';
import { SocialScreen } from './SocialScreen';

vi.mock('../../shop/referrals/taps', () => ({ recordTap: vi.fn(async () => true) }));

// Made-up people only.
const ME = 'u-tara';
const ME_NAME = 'Tara Menon';
const OTHER = 'u-dev';
const OTHER_NAME = 'Dev Arora';
const SELLER = 'u-nisha';
const NOW: Ms = Date.UTC(2026, 11, 8, 6, 0, 0);
const MIN = 60_000;
const JPEG = 'data:image/jpeg;base64,AAAA';
const TRACKER = 'https://tracker.example.net/p.gif?who=1';

beforeEach(() => {
  __resetForTest();
  vi.mocked(recordTap).mockClear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  __resetForTest();
});

function post(id: string, over: Partial<Post> = {}): Post {
  return { id, by: OTHER, byName: OTHER_NAME, text: `Post ${id}`, plantIds: [], hidden: false, createdAt: NOW - MIN, ...over };
}

const pid = (i: number) => `p${String(i).padStart(2, '0')}`;
function numbered(n: number): Post[] {
  return Array.from({ length: n }, (_, i) => post(pid(i), { createdAt: NOW - (i + 1) * MIN }));
}

async function make(posts: Post[], store: Store = createLocalStore({ persist: false })): Promise<{ core: CoreServices; store: Store }> {
  const core = createLocalServices({ store, user: { uid: ME, displayName: ME_NAME }, clock: { now: () => NOW } });
  const profile: Profile = { uid: ME, displayName: ME_NAME, city: null, consentAt: NOW, analyticsOn: false, isSeller: false, createdAt: NOW };
  await store.set(paths.user(ME), profile);
  await store.set(paths.member(ME), { code: 'GREEN1', joinedAt: NOW, uid: ME });
  for (const p of posts) await store.put(paths.posts, p);
  return { core, store };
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

const cardIds = () => screen.queryAllByTestId(/^post-/).map((el) => el.getAttribute('data-testid')!.slice('post-'.length));

describe('the feed keeps every loaded post (requirements-4, data-1)', () => {
  it('20 posts, More posts, then a newer post: p09 moves down and none is missing', async () => {
    const posts = numbered(20);
    const { core, store } = await make(posts);
    show(core);
    await waitFor(() => expect(cardIds()).toHaveLength(10));
    fireEvent.click(screen.getByTestId('act-more-posts'));
    await waitFor(() => expect(cardIds()).toHaveLength(20));

    await store.put(paths.posts, post('pnew', { createdAt: NOW }));
    await waitFor(() => expect(cardIds()).toContain('pnew'));
    await waitFor(() => expect(cardIds()).toContain('p09'));
    expect(cardIds()).toEqual(['pnew', ...posts.map((p) => p.id)]);
  });

  it('every earlier post stays on screen or one More away after more new posts than a page', async () => {
    const posts = numbered(25);
    const { core, store } = await make(posts);
    show(core);
    await waitFor(() => expect(cardIds()).toHaveLength(10));
    fireEvent.click(screen.getByTestId('act-more-posts'));
    await waitFor(() => expect(cardIds()).toHaveLength(20));
    for (let i = 0; i < 12; i++) await store.put(paths.posts, post(`n${String(i).padStart(2, '0')}`, { createdAt: NOW + (i + 1) * 1000 }));
    // Newest first with no gap at any seam, once the later pages are read again.
    const all = [...Array.from({ length: 12 }, (_, i) => `n${String(11 - i).padStart(2, '0')}`), ...posts.map((p) => p.id)];
    await waitFor(() => {
      const ids = cardIds();
      expect(ids.length).toBeGreaterThanOrEqual(30);
      expect(ids).toEqual(all.slice(0, ids.length));
      expect(screen.getByTestId('act-more-posts').getAttribute('aria-busy')).not.toBe('true');
    });
    // The 20 posts shown before are on screen or one More away.
    const shown = cardIds();
    if (!posts.slice(0, 20).every((p) => shown.includes(p.id))) fireEvent.click(screen.getByTestId('act-more-posts'));
    await waitFor(() => {
      const ids = cardIds();
      for (const p of posts.slice(0, 20)) expect(ids).toContain(p.id);
      expect(ids).toEqual(all.slice(0, ids.length));
    });
  });

  it('15 posts, all loaded, then a newer post: 16 cards with p09', async () => {
    const posts = numbered(15);
    const { core, store } = await make(posts);
    show(core);
    await waitFor(() => expect(cardIds()).toHaveLength(10));
    fireEvent.click(screen.getByTestId('act-more-posts'));
    await waitFor(() => expect(cardIds()).toHaveLength(15));
    await waitFor(() => expect(screen.queryByTestId('act-more-posts')).toBeNull());
    await store.put(paths.posts, post('pnew', { createdAt: NOW }));
    await waitFor(() => expect(cardIds()).toHaveLength(16));
    expect(cardIds()).toEqual(['pnew', ...posts.map((p) => p.id)]);
  });

  it('a first-page post the admin hides after More goes, and the post below the seam moves up', async () => {
    const posts = numbered(20);
    const { core, store } = await make(posts);
    show(core);
    await waitFor(() => expect(cardIds()).toHaveLength(10));
    fireEvent.click(screen.getByTestId('act-more-posts'));
    await waitFor(() => expect(cardIds()).toHaveLength(20));
    await store.patch(paths.post('p03'), { hidden: true });
    await waitFor(() => expect(cardIds()).not.toContain('p03'));
    await waitFor(() => expect(cardIds()).toHaveLength(19));
    expect(cardIds()).toEqual(posts.map((p) => p.id).filter((id) => id !== 'p03'));
  });
});

describe('a gone listing counts no tap (requirements-7, data-3)', () => {
  function listing(id: string, over: Partial<Listing> = {}): Listing {
    return {
      id,
      seller: SELLER,
      sellerName: 'Nisha Plants',
      title: 'Terracotta pot',
      category: 'pot',
      pricePaise: 12000,
      unit: 'each',
      cityId: 'gurugram',
      fulfil: 'pickup',
      note: '',
      status: 'active',
      hidden: false,
      createdAt: NOW - 60 * MIN,
      updatedAt: NOW - 60 * MIN,
      ...over,
    };
  }

  beforeEach(() => {
    registerSlot('listing.card', ListingCard);
  });

  it('a tap on a No longer available card (missing or paused listing) calls no recordTap', async () => {
    const { core, store } = await make([
      post('pmissing', { attach: { type: 'listing', listingId: 'l-none' }, createdAt: NOW - 1 * MIN }),
      post('ppaused', { attach: { type: 'listing', listingId: 'l-paused' }, createdAt: NOW - 2 * MIN }),
    ]);
    await store.put(paths.listings, listing('l-paused', { status: 'paused' }));
    show(core);
    for (const id of ['pmissing', 'ppaused']) {
      const card = await within(await screen.findByTestId(`attach-${id}`)).findByTestId('listing-card');
      await waitFor(() => expect(card.getAttribute('data-state')).toBe('gone'));
      fireEvent.click(card);
      fireEvent.click(card.querySelector('.shop-mini__text')!);
    }
    expect(recordTap).not.toHaveBeenCalled();
  });

  it('a tap while the card still says Loading the listing calls no recordTap', async () => {
    const { core, store } = await make([post('pwait', { attach: { type: 'listing', listingId: 'l-slow' } })]);
    const get = store.get.bind(store);
    vi.spyOn(store, 'get').mockImplementation((p: string, o?: { source?: 'server' }) => (p === `${paths.listings}/l-slow` ? new Promise(() => {}) : get(p, o)));
    show(core);
    const card = await within(await screen.findByTestId('attach-pwait')).findByTestId('listing-card');
    expect(card.getAttribute('aria-busy')).toBe('true');
    fireEvent.click(card);
    expect(recordTap).not.toHaveBeenCalled();
  });

  it('a tap on an open listing card still records the referral tap', async () => {
    const { core, store } = await make([post('popen', { attach: { type: 'listing', listingId: 'l-open' } })]);
    await store.put(paths.listings, listing('l-open'));
    show(core);
    // The loading card is a different element from the open one: look it up again once it is open (wave 23).
    const cardNow = () => within(screen.getByTestId('attach-popen')).getByTestId('listing-card');
    await waitFor(() => expect(cardNow().getAttribute('data-state')).toBe('open'), { timeout: 3000 });
    const card = cardNow();
    fireEvent.click(card.querySelector('.shop-mini__title')!);
    expect(recordTap).toHaveBeenCalledTimes(1);
    expect(recordTap).toHaveBeenCalledWith(expect.objectContaining({ uid: ME }), { postId: 'popen', author: OTHER, target: 'listing' });
  });

  it('opensListing: only a link or button outside a gone or loading card', () => {
    const box = document.createElement('div');
    box.innerHTML = `<a href="/shop/l1" data-state="open"><span id="t">Pot</span></a>
      <div data-state="gone"><span id="g">No longer available</span></div>
      <div aria-busy="true"><span id="w">Loading</span></div>
      <button type="button" id="b">Fake</button><span id="plain">Text</span>`;
    const at = (id: string) => box.querySelector(`#${id}`);
    expect(opensListing(at('t'))).toBe(true);
    expect(opensListing(at('b'))).toBe(true);
    expect(opensListing(at('g'))).toBe(false);
    expect(opensListing(at('w'))).toBe(false);
    expect(opensListing(at('plain'))).toBe(false);
    expect(opensListing(null)).toBe(false);
  });
});

describe('deleting a post reaches the server (data-4)', () => {
  /** The Firestore adapter over the stand-in; offline, a plain getDocs answers from an empty cache, as the SDK does for a query it never cached. */
  function firestore(online: { on: boolean }) {
    const fake = createFakeFirestore();
    const api = {
      ...fake.api,
      async getDocs(q: FakeQuery) {
        if (!fake.state.offline) return fake.api.getDocs(q);
        return { metadata: { fromCache: true, hasPendingWrites: false }, size: 0, docs: [] };
      },
    };
    const store = createFirestoreStore(api as unknown as FirestoreApi, fake.db as unknown as FS.Firestore, { uid: () => ME, online: () => online.on });
    return { fake, store };
  }

  async function seed(store: Store) {
    await store.put(paths.posts, post('p1', { by: ME, byName: ME_NAME }));
    await store.put(paths.comments('p1'), { id: 'c1', by: OTHER, byName: OTHER_NAME, text: 'Lovely money plant', hidden: false, createdAt: NOW } satisfies Comment);
    await store.set(paths.like('p1', OTHER), { by: OTHER, at: NOW } satisfies Like);
  }

  const photos = { remove: vi.fn(async () => {}) } as unknown as Photos;
  const under = (fake: ReturnType<typeof createFakeFirestore>, prefix: string) => [...fake.docs.keys()].filter((k) => k === prefix || k.startsWith(`${prefix}/`));

  it('offline it refuses with the connection message and leaves the post, its comment and its like', async () => {
    const online = { on: true };
    const { fake, store } = firestore(online);
    await seed(store);
    fake.state.offline = true;
    online.on = false;
    const s = { store, auth: {} as never, photos, clock: { now: () => NOW }, uid: ME };
    const err = await deletePost(s, post('p1', { by: ME, byName: ME_NAME })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PostDeleteNeedsConnection);
    expect((err as Error).message).toBe(DELETE_POST_NEEDS_CONNECTION);
    expect(under(fake, 'posts/p1').sort()).toEqual(['posts/p1', 'posts/p1/comments/c1', 'posts/p1/likes/u-dev']);
  });

  it('online nothing remains under posts/p1/, and the photo goes last', async () => {
    const online = { on: true };
    const { fake, store } = firestore(online);
    await seed(store);
    const removePhoto = vi.fn(async () => {});
    const s = { store, auth: {} as never, photos: { remove: removePhoto } as unknown as Photos, clock: { now: () => NOW }, uid: ME };
    await deletePost(s, post('p1', { by: ME, byName: ME_NAME, photoId: `${ME}_0` }));
    expect(under(fake, 'posts/p1')).toEqual([]);
    expect(removePhoto).toHaveBeenCalledWith(`${ME}_0`);
    const fns = fake.calls.map((c) => c.fn);
    expect(fns).toContain('getDocsFromServer');
    expect(fake.calls.some((c) => c.fn === 'getDocs' && (c.arg as FakeQuery).path.startsWith('posts/p1/'))).toBe(false);
  });

  it('a write of this phone still waiting for the server stops the delete before anything goes', async () => {
    const store = Object.assign(createLocalStore({ persist: false }), { pendingWrites: () => 1 });
    await seed(store);
    const remove = vi.spyOn(store, 'remove');
    const s = { store, auth: {} as never, photos, clock: { now: () => NOW }, uid: ME };
    await expect(deletePost(s, post('p1', { by: ME, byName: ME_NAME }))).rejects.toBeInstanceOf(PostDeleteNeedsConnection);
    expect(remove).not.toHaveBeenCalled();
    expect(await store.get(paths.post('p1'))).not.toBeNull();
  });

  it('on screen: a delete with no connection says so and keeps the post', async () => {
    const { core, store } = await make([post('mine', { by: ME, byName: ME_NAME })]);
    const list = store.list.bind(store);
    vi.spyOn(store, 'list').mockImplementation((col: string, q?: object, o?: { source?: 'server' }) =>
      o?.source === 'server' ? Promise.reject(new StoreError('unavailable')) : list(col, q, o),
    );
    show(core);
    fireEvent.click(await screen.findByTestId('act-delete-post-mine'));
    fireEvent.click(await screen.findByTestId('act-confirm'));
    expect(await screen.findByText(DELETE_POST_NEEDS_CONNECTION)).toBeTruthy();
    expect(screen.getByTestId('post-mine')).toBeTruthy();
    expect(await store.get(paths.post('mine'))).not.toBeNull();
  });
});

describe('thumbs are only pictures (harm-1)', () => {
  it('a post whose thumb is an outside address draws no img; a data:image thumb draws one', async () => {
    const { core } = await make([
      post('ptrack', { thumb: TRACKER, photoId: `${OTHER}_0`, createdAt: NOW - 1 * MIN }),
      post('pjs', { thumb: 'javascript:alert(1)', createdAt: NOW - 2 * MIN }),
      post('pjpeg', { thumb: JPEG, createdAt: NOW - 3 * MIN }),
    ]);
    const { container } = show(core);
    await screen.findByTestId('post-pjpeg');
    const srcs = [...container.querySelectorAll('img')].map((i) => i.getAttribute('src'));
    expect(srcs).not.toContain(TRACKER);
    expect(srcs.every((s) => s === null || s.startsWith('data:image/'))).toBe(true);
    expect(screen.getByTestId('post-ptrack').querySelector('img')).toBeNull();
    expect(screen.getByTestId('post-pjs').querySelector('img')).toBeNull();
    expect(screen.queryByTestId('photo-ptrack')).toBeNull();
    expect(screen.getByTestId('post-pjpeg').querySelector('img')?.getAttribute('src')).toBe(JPEG);
  });

  it('isDataImage accepts only data:image/ URLs', () => {
    expect(isDataImage(JPEG)).toBe(true);
    for (const bad of [TRACKER, 'http://example.org/a.jpg', 'data:text/html,hi', '', undefined, null, 42]) expect(isDataImage(bad)).toBe(false);
  });
});
