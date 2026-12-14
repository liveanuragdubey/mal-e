import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { __resetForTest, __setEnvForTest, __setSinkForTest, setAnalyticsAllowed } from '../../analytics/core/gate';
import { __resetSlotsForTest, registerSlot } from '../../app/slots';
import { searchPlants } from '../../catalog/core';
import { LIMITS } from '../../config/app';
import { paths } from '../../data/core/paths';
import { PhotoCapReached, PhotoNeedsConnection } from '../../data/core/photos';
import { createLocalServices, ServicesProvider, type CoreServices } from '../../data/core/services';
import type { Photos } from '../../data/core/store';
import type { Post } from '../../domain/types';
import { ToastProvider, photoErrorText } from '../../ui';
import { ComposeScreen, DRAFT_KEY, FROM_SOCIAL, NEED_CONTENT, NO_NAME, NOT_SAVED, PRIVACY_LINE, openedFromSocial } from './ComposeScreen';

const T0 = 1_765_022_400_000;
const UID = 'u-asha-test';
const NAME = 'Asha Rao';
const THUMB = 'data:image/jpeg;base64,AAAA';

type Sent = { name: string; params: Record<string, unknown> };
let sent: Sent[] = [];

beforeEach(async () => {
  sessionStorage.clear();
  __resetSlotsForTest();
  __resetForTest();
  sent = [];
  __setSinkForTest({ start: async () => true, send: (name, params) => void sent.push({ name, params }), stop: () => {} });
  __setEnvForTest({ measurementId: 'G-TEST000' });
  setAnalyticsAllowed(true);
  await new Promise((r) => setTimeout(r, 0));
});
afterEach(() => {
  cleanup();
  __resetSlotsForTest();
  __resetForTest();
});

type FakePhotos = Photos & { save: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> };

function fakePhotos(saveImpl?: () => Promise<{ photoId: string; thumb: string }>): FakePhotos {
  return {
    save: vi.fn(saveImpl ?? (async () => ({ photoId: `${UID}_0`, thumb: THUMB }))),
    remove: vi.fn(async () => {}),
    url: vi.fn(async () => ''),
    forVision: vi.fn(async () => ({ mediaType: 'image/jpeg' as const, data: '' })),
  } as unknown as FakePhotos;
}

async function services(opts: { name?: string; photos?: FakePhotos; refuseWrite?: boolean; demo?: boolean } = {}) {
  const { createLocalStore } = await import('../../data/core/localStore');
  const store = createLocalStore({ persist: false, refuse: opts.refuseWrite ? (op, path) => op === 'write' && path.startsWith('posts/') : undefined });
  const core = createLocalServices({ store, user: { uid: UID, displayName: opts.name ?? NAME }, clock: { now: () => T0 } });
  const photos = opts.photos ?? fakePhotos();
  const out: CoreServices = { ...core, photos, demo: opts.demo ?? false };
  return { core: out, photos, store };
}

function show(core: CoreServices, start = '/social/new') {
  return render(
    <MemoryRouter initialEntries={[start]}>
      <ServicesProvider core={core}>
        <ToastProvider>
          <Routes>
            <Route path="/social/new" element={<ComposeScreen />} />
            <Route path="/social" element={<p data-testid="feed-stub">feed</p>} />
          </Routes>
        </ToastProvider>
      </ServicesProvider>
    </MemoryRouter>,
  );
}

const type = (testId: string, value: string) => fireEvent.change(screen.getByTestId(testId), { target: { value } });
const post = () => fireEvent.click(screen.getByTestId('act-save-post'));
const posts = (store: { list<T>(p: string): Promise<T[]> }) => store.list<Post>(paths.posts);

async function pickPhoto() {
  fireEvent.click(screen.getByTestId('act-add-post-photo'));
  const input = await screen.findByTestId('input-library-post-photo');
  const file = new File([new Uint8Array([1, 2, 3])], 'leaf.jpg', { type: 'image/jpeg' });
  fireEvent.change(input, { target: { files: [file] } });
  // s62: the post picker asks for the square its small picture shows.
  fireEvent.click(await screen.findByTestId('act-use-square'));
  await screen.findByTestId('post-photo-picked');
}

describe('/social/new: text and video', () => {
  it('needs text or a video link; an empty post writes nothing', async () => {
    const { core, store } = await services();
    show(core);
    await screen.findByTestId('screen-social-new');
    expect(screen.getByText(PRIVACY_LINE)).toBeTruthy();
    post();
    expect((await screen.findByTestId('post-error')).textContent).toBe(NEED_CONTENT);
    type('input-post-text', '    ');
    post();
    expect(screen.getByTestId('post-error').textContent).toBe(NEED_CONTENT);
    expect(await posts(store)).toEqual([]);
    expect(sent.filter((e) => e.name === 'post_created')).toEqual([]);
  });

  it('a text post saves with by, byName from the token, hidden false and createdAt from the clock, fires post_created, and goes to /social', async () => {
    const { core, store, photos } = await services();
    show(core);
    await screen.findByTestId('screen-social-new');
    type('input-post-text', '  Moved the tulsi to the east window. Happier already.  ');
    post();
    await screen.findByTestId('feed-stub');
    const rows = await posts(store);
    expect(rows).toHaveLength(1);
    const p = rows[0]!;
    expect(p).toMatchObject({ by: UID, byName: NAME, text: 'Moved the tulsi to the east window. Happier already.', plantIds: [], hidden: false, createdAt: T0 });
    expect(p.id).toHaveLength(20);
    expect('video' in p || 'photoId' in p || 'attach' in p).toBe(false);
    expect(photos.save).not.toHaveBeenCalled();
    expect(sent.filter((e) => e.name === 'post_created').map((e) => ({ ...e.params, page_location: undefined }))).toEqual([
      { with_video: false, with_image: false, attach: 'none', page_location: undefined },
    ]);
    expect(JSON.stringify(sent)).not.toContain('tulsi');
    expect((await screen.findByTestId('toast')).textContent).toMatch(/Posted\.|Saved on this phone/);
    expect(sessionStorage.getItem(DRAFT_KEY)).toBeNull();
  });

  it('text over 500 characters shows the counter over the limit and is refused', async () => {
    const { core, store } = await services();
    show(core);
    await screen.findByTestId('screen-social-new');
    type('input-post-text', 'a'.repeat(LIMITS.postText));
    expect(screen.getByTestId('post-count').textContent).toBe(`${LIMITS.postText}/${LIMITS.postText}`);
    type('input-post-text', 'a'.repeat(LIMITS.postText + 12));
    expect(screen.getByTestId('post-count').textContent).toBe('512/500');
    expect(screen.getByTestId('post-count').className).toContain('compose-count--over');
    post();
    expect((await screen.findByTestId('post-error')).textContent).toBe('Keep it to 500 characters. You are at 512.');
    expect(await posts(store)).toEqual([]);
  });

  it('a link that is not YouTube or Instagram shows "Paste a YouTube or Instagram link" and writes nothing', async () => {
    const { core, store } = await services();
    show(core);
    await screen.findByTestId('screen-social-new');
    fireEvent.click(screen.getByTestId('act-add-video'));
    type('input-post-video', 'https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ');
    post();
    expect(await screen.findByText('Paste a YouTube or Instagram link')).toBeTruthy();
    type('input-post-video', 'http://youtu.be/dQw4w9WgXcQ');
    fireEvent.blur(screen.getByTestId('input-post-video'));
    expect(await screen.findByText('Paste a YouTube or Instagram link')).toBeTruthy();
    expect(await posts(store)).toEqual([]);
  });

  it('a video link alone is enough; the post stores the parsed video and with_video is true', async () => {
    const { core, store } = await services();
    show(core);
    await screen.findByTestId('screen-social-new');
    fireEvent.click(screen.getByTestId('act-add-video'));
    type('input-post-video', 'https://www.youtube.com/shorts/Ab12Cd34Ef5');
    post();
    await screen.findByTestId('feed-stub');
    const [p] = await posts(store);
    expect(p!.text).toBe('');
    expect(p!.video).toEqual({ provider: 'youtube', url: 'https://www.youtube.com/shorts/Ab12Cd34Ef5', videoId: 'Ab12Cd34Ef5' });
    expect(sent.find((e) => e.name === 'post_created')!.params).toMatchObject({ with_video: true, with_image: false, attach: 'none' });
  });

  it('an account with no name is told to sign in again and nothing is written', async () => {
    const { core, store } = await services({ name: '' });
    show(core);
    await screen.findByTestId('screen-social-new');
    type('input-post-text', 'Hello');
    post();
    expect((await screen.findByTestId('post-error')).textContent).toBe(NO_NAME);
    expect(await posts(store)).toEqual([]);
  });

  it('keeps the draft on reload', async () => {
    const { core } = await services();
    const r = show(core);
    await screen.findByTestId('screen-social-new');
    type('input-post-text', 'Half-written thought');
    r.unmount();
    show(core);
    expect(((await screen.findByTestId('input-post-text')) as HTMLTextAreaElement).value).toBe('Half-written thought');
  });

  it('keeps ?demo=1 on the way to /social in the demo', async () => {
    const { core } = await services({ demo: true });
    render(
      <MemoryRouter initialEntries={['/social/new?demo=1']}>
        <ServicesProvider core={core}>
          <Routes>
            <Route path="/social/new" element={<ComposeScreen />} />
            <Route path="/social" element={<LocationProbe />} />
          </Routes>
        </ServicesProvider>
      </MemoryRouter>,
    );
    await screen.findByTestId('screen-social-new');
    type('input-post-text', 'Demo post');
    post();
    expect((await screen.findByTestId('where')).textContent).toBe('/social?demo=1');
  });
});

function LocationProbe() {
  const l = useLocation();
  return <p data-testid="where">{l.pathname + l.search}</p>;
}

// s50 (requirements-2): Back after a post leaves the person on Social or Today, never on an empty New post,
// and the back arrow on New post adds no history entry.
function HistoryProbe({ name }: { name: string }) {
  const l = useLocation();
  const nav = useNavigate();
  return (
    <div data-testid={`probe-${name}`}>
      <p data-testid="where">{l.pathname + l.search}</p>
      <button type="button" data-testid="hist-back" onClick={() => nav(-1)}>
        Back
      </button>
    </div>
  );
}

function showWithHistory(core: CoreServices, entries: string[]) {
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <ServicesProvider core={core}>
        <ToastProvider>
          <Routes>
            <Route path="/" element={<HistoryProbe name="today" />} />
            <Route path="/social" element={<HistoryProbe name="social" />} />
            <Route path="/social/new" element={<ComposeScreen />} />
          </Routes>
        </ToastProvider>
      </ServicesProvider>
    </MemoryRouter>,
  );
}

describe('/social/new: history (s50)', () => {
  it('after a post, Back goes to Social, then Today, and never to an empty New post', async () => {
    const { core } = await services();
    showWithHistory(core, ['/', '/social', '/social/new']);
    await screen.findByTestId('screen-social-new');
    type('input-post-text', 'Back test post');
    post();
    await screen.findByTestId('probe-social');
    fireEvent.click(screen.getByTestId('hist-back'));
    expect(screen.queryByTestId('screen-social-new')).toBeNull();
    expect(screen.getByTestId('where').textContent).toBe('/social');
    fireEvent.click(screen.getByTestId('hist-back'));
    expect(screen.queryByTestId('screen-social-new')).toBeNull();
    expect(screen.getByTestId('probe-today')).toBeTruthy();
  });

  it('the back arrow goes back in history when the page before is in the app, adding no entry', async () => {
    const { core } = await services();
    showWithHistory(core, ['/', '/social', '/social/new']);
    await screen.findByTestId('screen-social-new');
    fireEvent.click(screen.getByTestId('act-go-back'));
    await screen.findByTestId('probe-social');
    // Had the arrow pushed /social, this Back would reopen New post.
    fireEvent.click(screen.getByTestId('hist-back'));
    expect(screen.queryByTestId('screen-social-new')).toBeNull();
    expect(screen.getByTestId('probe-today')).toBeTruthy();
  });

  it('opened straight from a link, the back arrow replaces New post with Social (demo kept)', async () => {
    const { core } = await services({ demo: true });
    showWithHistory(core, ['/social/new?demo=1']);
    await screen.findByTestId('screen-social-new');
    fireEvent.click(screen.getByTestId('act-go-back'));
    await screen.findByTestId('probe-social');
    expect(screen.getByTestId('where').textContent).toBe('/social?demo=1');
    fireEvent.click(screen.getByTestId('hist-back'));
    expect(screen.queryByTestId('screen-social-new')).toBeNull();
    expect(screen.getByTestId('where').textContent).toBe('/social?demo=1');
  });
});

// s54 (requirements-r2-1, phone-r2-1): opened from Social's New post button, the save goes back, so one
// Back after posting lands on the page before Social; Enter in the video link field publishes nothing.
function showFromSocial(core: CoreServices, entries: (string | { pathname: string; search?: string; state?: unknown })[]) {
  return render(
    <MemoryRouter initialEntries={entries} initialIndex={entries.length - 1}>
      <ServicesProvider core={core}>
        <ToastProvider>
          <Routes>
            <Route path="/" element={<HistoryProbe name="today" />} />
            <Route path="/social" element={<HistoryProbe name="social" />} />
            <Route path="/social/new" element={<ComposeScreen />} />
          </Routes>
        </ToastProvider>
      </ServicesProvider>
    </MemoryRouter>,
  );
}

describe('/social/new: one Back after posting (s54)', () => {
  it('opened from Social, the post goes back to Social and one Back lands on Today', async () => {
    const { core, store } = await services();
    showFromSocial(core, ['/', '/social', { pathname: '/social/new', state: FROM_SOCIAL }]);
    await screen.findByTestId('screen-social-new');
    type('input-post-text', 'Back test post');
    post();
    await screen.findByTestId('probe-social');
    expect(await posts(store)).toHaveLength(1);
    fireEvent.click(screen.getByTestId('hist-back'));
    expect(screen.queryByTestId('screen-social-new')).toBeNull();
    expect(screen.getByTestId('probe-today')).toBeTruthy();
  });

  it('in the demo the way back keeps ?demo=1', async () => {
    const { core } = await services({ demo: true });
    showFromSocial(core, ['/?demo=1', '/social?demo=1', { pathname: '/social/new', search: '?demo=1', state: FROM_SOCIAL }]);
    await screen.findByTestId('screen-social-new');
    type('input-post-text', 'Demo post');
    post();
    await screen.findByTestId('probe-social');
    expect(screen.getByTestId('where').textContent).toBe('/social?demo=1');
  });

  it('a reloaded or shared New post (first entry, even with the mark) still replaces itself with Social', async () => {
    const { core } = await services();
    showFromSocial(core, [{ pathname: '/social/new', state: FROM_SOCIAL }]);
    await screen.findByTestId('screen-social-new');
    type('input-post-text', 'Shared link post');
    post();
    await screen.findByTestId('probe-social');
    expect(screen.getByTestId('where').textContent).toBe('/social');
    fireEvent.click(screen.getByTestId('hist-back'));
    expect(screen.queryByTestId('screen-social-new')).toBeNull();
  });

  it('openedFromSocial needs both the mark and a page before it in the app', () => {
    expect(openedFromSocial({ key: 'abc123', state: FROM_SOCIAL })).toBe(true);
    expect(openedFromSocial({ key: 'default', state: FROM_SOCIAL })).toBe(false);
    expect(openedFromSocial({ key: 'abc123', state: null })).toBe(false);
    expect(openedFromSocial({ key: 'abc123', state: { from: 'plant' } })).toBe(false);
  });
});

describe('/social/new: the video link key (s54)', () => {
  it('says next, and Enter there publishes nothing and leaves Add a photo on screen', async () => {
    const { core, store } = await services();
    show(core);
    await screen.findByTestId('screen-social-new');
    type('input-post-text', 'Tulsi repotting video, photo to follow');
    fireEvent.click(screen.getByTestId('act-add-video'));
    const video = screen.getByTestId('input-post-video');
    expect(video.getAttribute('enterkeyhint')).toBe('next');
    type('input-post-video', 'https://youtu.be/dQw4w9WgXcQ');
    video.focus();
    const ev = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    video.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByTestId('screen-social-new')).toBeTruthy();
    expect(screen.getByTestId('act-add-post-photo')).toBeTruthy();
    expect(screen.queryByTestId('feed-stub')).toBeNull();
    expect(await posts(store)).toEqual([]);
  });

  it('the post text box says enter (return), so its key never claims Done', async () => {
    const { core } = await services();
    show(core);
    await screen.findByTestId('screen-social-new');
    expect(screen.getByTestId('input-post-text').getAttribute('enterkeyhint')).toBe('enter');
  });
});

describe('/social/new: photo', () => {
  it('saves the photo with kind "post" and visibility "members" on Post, and the post carries its photoId and thumb', async () => {
    const { core, store, photos } = await services();
    show(core);
    await screen.findByTestId('screen-social-new');
    await pickPhoto();
    expect(photos.save).not.toHaveBeenCalled();
    type('input-post-text', 'New leaf on the monstera.');
    post();
    await screen.findByTestId('feed-stub');
    expect(photos.save).toHaveBeenCalledTimes(1);
    // s62: the fourth argument is the square from the chooser (the largest centred one, untouched).
    expect(photos.save.mock.calls[0]!.slice(1, 3)).toEqual(['post', 'members']);
    expect(photos.save.mock.calls[0]![3]).toEqual(expect.objectContaining({ size: 1 }));
    const [p] = await posts(store);
    expect(p!.photoId).toBe(`${UID}_0`);
    expect(p!.thumb).toBe(THUMB);
    expect(sent.find((e) => e.name === 'post_created')!.params).toMatchObject({ with_video: false, with_image: true, attach: 'none' });
  });

  it('with no connection the photo error shows photoErrorText ("Photos need a connection...") and the form stays', async () => {
    const { core, store } = await services({ photos: fakePhotos(async () => Promise.reject(new PhotoNeedsConnection())) });
    show(core);
    await screen.findByTestId('screen-social-new');
    await pickPhoto();
    type('input-post-text', 'Offline attempt');
    post();
    const err = await screen.findByTestId('post-error');
    expect(err.textContent).toBe(photoErrorText(new PhotoNeedsConnection()));
    expect(err.textContent).toMatch(/^Photos need a connection/);
    expect(((screen.getByTestId('input-post-text')) as HTMLTextAreaElement).value).toBe('Offline attempt');
    expect(screen.getByTestId('post-photo-picked')).toBeTruthy();
    expect(await posts(store)).toEqual([]);
    expect(sent.filter((e) => e.name === 'post_created')).toEqual([]);
  });

  it('a picked photo marks the form data-unsaved, so the away-reload waits (s50, data-6); removing it clears the mark', async () => {
    const { core } = await services();
    show(core);
    await screen.findByTestId('screen-social-new');
    const form = screen.getByTestId('act-save-post').closest('form')!;
    expect(form.hasAttribute('data-unsaved')).toBe(false);
    await pickPhoto();
    expect(form.hasAttribute('data-unsaved')).toBe(true);
    fireEvent.click(screen.getByTestId('act-remove-post-photo'));
    expect(form.hasAttribute('data-unsaved')).toBe(false);
  });

  it('shows the cap message for PhotoCapReached', async () => {
    const { core } = await services({ photos: fakePhotos(async () => Promise.reject(new PhotoCapReached())) });
    show(core);
    await screen.findByTestId('screen-social-new');
    await pickPhoto();
    type('input-post-text', 'One too many');
    post();
    expect((await screen.findByTestId('post-error')).textContent).toBe(photoErrorText(new PhotoCapReached()));
  });

  it('removes the saved photo when the post write fails', async () => {
    const { core, store, photos } = await services({ refuseWrite: true });
    show(core);
    await screen.findByTestId('screen-social-new');
    await pickPhoto();
    type('input-post-text', 'This will not save');
    post();
    expect((await screen.findByTestId('post-error')).textContent).toBe(NOT_SAVED);
    expect(photos.remove).toHaveBeenCalledWith(`${UID}_0`);
    expect(await posts(store)).toEqual([]);
    expect(sent.filter((e) => e.name === 'post_created')).toEqual([]);
  });
});

describe('/social/new: plant tags', () => {
  it('tags are catalogue ids picked through searchPlants, at most 5', async () => {
    const { core, store } = await services();
    show(core);
    await screen.findByTestId('screen-social-new');
    fireEvent.click(screen.getByTestId('act-tag-plants'));
    const queries = ['tulsi', 'money plant', 'aloe', 'rose', 'jasmine', 'hibiscus'];
    const ids: string[] = [];
    for (const q of queries) {
      const hit = searchPlants(q, 8).find((h) => !ids.includes(h.id))!;
      expect(hit).toBeTruthy();
      type('input-tag-search', q);
      const btn = (await screen.findByTestId(`pick-tag-${hit.id}`)) as HTMLButtonElement;
      if (ids.length < 5) {
        fireEvent.click(btn);
        ids.push(hit.id);
      } else {
        expect(btn.disabled).toBe(true);
        fireEvent.click(btn);
      }
    }
    expect(screen.getByText('Five plants is the most one post can carry.')).toBeTruthy();
    fireEvent.click(screen.getByTestId('act-tags-done'));
    type('input-post-text', 'My five favourites');
    post();
    await screen.findByTestId('feed-stub');
    const [p] = await posts(store);
    expect(p!.plantIds).toEqual(ids);
    expect(p!.plantIds).toHaveLength(5);
  });

  it('a tag chip removes the tag', async () => {
    const { core } = await services();
    show(core);
    await screen.findByTestId('screen-social-new');
    fireEvent.click(screen.getByTestId('act-tag-plants'));
    const hit = searchPlants('tulsi', 1)[0]!;
    type('input-tag-search', 'tulsi');
    fireEvent.click(await screen.findByTestId(`pick-tag-${hit.id}`));
    fireEvent.click(screen.getByTestId('act-tags-done'));
    fireEvent.click(await screen.findByTestId(`tag-${hit.id}`));
    expect(screen.queryByTestId(`tag-${hit.id}`)).toBeNull();
  });
});

function AttachStub({ value, onChange }: { value: Post['attach'] | undefined; onChange: (v: Post['attach'] | undefined) => void }) {
  return (
    <div data-testid="attach-stub">
      <span data-testid="attach-value">{JSON.stringify(value ?? null)}</span>
      <button type="button" data-testid="stub-listing" onClick={() => onChange({ type: 'listing', listingId: 'l-tulsi' })}>
        listing
      </button>
      <button type="button" data-testid="stub-link" onClick={() => onChange({ type: 'link', url: 'https://pots.example.in/clay' })}>
        link
      </button>
      <button type="button" data-testid="stub-clear" onClick={() => onChange(undefined)}>
        clear
      </button>
    </div>
  );
}

describe('/social/new: attach', () => {
  it('renders the post.attach slot, stores its listing value on the post and fires attach "listing"', async () => {
    registerSlot('post.attach', AttachStub);
    const { core, store } = await services();
    show(core);
    await screen.findByTestId('attach-stub');
    expect(screen.queryByTestId('input-post-link')).toBeNull();
    fireEvent.click(screen.getByTestId('stub-listing'));
    expect(screen.getByTestId('attach-value').textContent).toBe('{"type":"listing","listingId":"l-tulsi"}');
    type('input-post-text', 'Got this tulsi from a nursery nearby.');
    post();
    await screen.findByTestId('feed-stub');
    const [p] = await posts(store);
    expect(p!.attach).toEqual({ type: 'listing', listingId: 'l-tulsi' });
    expect(sent.find((e) => e.name === 'post_created')!.params).toMatchObject({ attach: 'listing' });
  });

  it('a link from the slot is stored and fires attach "link"; clearing it leaves no attach', async () => {
    registerSlot('post.attach', AttachStub);
    const { core, store } = await services();
    show(core);
    await screen.findByTestId('attach-stub');
    fireEvent.click(screen.getByTestId('stub-link'));
    expect(screen.getByTestId('post-attach-host').textContent).toBe('Link to pots.example.in');
    fireEvent.click(screen.getByTestId('stub-clear'));
    expect(screen.getByTestId('attach-value').textContent).toBe('null');
    fireEvent.click(screen.getByTestId('stub-link'));
    type('input-post-text', 'Clay pots that drain.');
    post();
    await screen.findByTestId('feed-stub');
    const [p] = await posts(store);
    expect(p!.attach).toEqual({ type: 'link', url: 'https://pots.example.in/clay' });
    expect(sent.find((e) => e.name === 'post_created')!.params).toMatchObject({ attach: 'link' });
  });

  it('with the slot empty only an https link can be attached, shown with its host', async () => {
    const { core, store } = await services();
    show(core);
    await screen.findByTestId('screen-social-new');
    expect(screen.queryByTestId('attach-stub')).toBeNull();
    type('input-post-text', 'Seeds from here.');
    for (const bad of ['http://seeds.example.in', 'javascript:alert(1)', 'data:text/html,hi']) {
      type('input-post-link', bad);
      post();
      expect(await screen.findByText('Paste a link that starts with https://')).toBeTruthy();
    }
    expect(await posts(store)).toEqual([]);
    type('input-post-link', 'https://seeds.example.in/basil');
    expect(screen.getByText('Link to seeds.example.in')).toBeTruthy();
    post();
    await screen.findByTestId('feed-stub');
    const [p] = await posts(store);
    expect(p!.attach).toEqual({ type: 'link', url: 'https://seeds.example.in/basil' });
    expect(sent.find((e) => e.name === 'post_created')!.params).toMatchObject({ attach: 'link' });
  });

  it('the main action is the one coral Post button in a bar the toast clears', async () => {
    const { core } = await services();
    show(core);
    await screen.findByTestId('screen-social-new');
    const btn = screen.getByTestId('act-save-post');
    expect(btn.className).toContain('ui-btn--main');
    expect(btn.closest('[data-toast-lift]')).toBeTruthy();
    expect(document.querySelectorAll('.ui-screen .ui-btn--main')).toHaveLength(1);
  });
});
