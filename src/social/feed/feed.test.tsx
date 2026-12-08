import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetForTest, __setEnvForTest, __setSinkForTest, setAnalyticsAllowed, type Sink } from '../../analytics/core/gate';
import { registerSlot } from '../../app/slots';
import { LIMITS } from '../../config/app';
import { createLocalStore } from '../../data/core/localStore';
import { paths } from '../../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../../data/core/services';
import type { Store } from '../../data/core/store';
import type { Comment, Like, Ms, Post, Profile, Report } from '../../domain/types';
import { recordTap } from '../../shop/referrals/taps';
import { ToastProvider } from '../../ui';
import { deletePost } from './actions';
import { buildComment, safeLink, videoView, youtubeIdFromUrl } from './docs';
import { HIDDEN_MARK } from './PostCard';
import { SocialScreen } from './SocialScreen';

vi.mock('../../shop/referrals/taps', () => ({ recordTap: vi.fn(async () => true) }));

// Made-up people only.
const ME = 'u-tara';
const ME_NAME = 'Tara Menon';
const OTHER = 'u-dev';
const OTHER_NAME = 'Dev Arora';
const NOW: Ms = Date.UTC(2026, 11, 8, 6, 0, 0);
const MIN = 60_000;

type Sent = { name: string; params: Record<string, unknown> };
let sent: Sent[];

beforeEach(async () => {
  __resetForTest();
  sent = [];
  const sink = { start: async () => true, send: (name: string, params: Record<string, unknown>) => void sent.push({ name, params }), stop: () => {} } as unknown as Sink;
  __setSinkForTest(sink);
  __setEnvForTest({ measurementId: 'G-TEST000' });
  setAnalyticsAllowed(true);
  await new Promise((r) => setTimeout(r, 0));
  vi.mocked(recordTap).mockClear();
});
afterEach(() => {
  cleanup();
  __resetForTest();
});

function post(id: string, over: Partial<Post> = {}): Post {
  return { id, by: OTHER, byName: OTHER_NAME, text: `Post ${id}`, plantIds: [], hidden: false, createdAt: NOW - MIN, ...over };
}

async function make(posts: Post[], opts: { uid?: string; name?: string } = {}): Promise<{ core: CoreServices; store: Store }> {
  const uid = opts.uid ?? ME;
  const name = opts.name ?? ME_NAME;
  const store = createLocalStore({ persist: false });
  const core = createLocalServices({ store, user: { uid, displayName: name }, clock: { now: () => NOW } });
  const profile: Profile = { uid, displayName: name, city: null, consentAt: NOW, analyticsOn: true, isSeller: false, createdAt: NOW };
  await store.set(paths.user(uid), profile);
  await store.set(paths.member(uid), { code: 'GREEN1', joinedAt: NOW, uid });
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

describe('the feed', () => {
  it('lists visible posts newest first, ten to a page, and More loads the next ten with after', async () => {
    const posts: Post[] = [];
    for (let i = 0; i < 23; i++) posts.push(post(`p${String(i).padStart(2, '0')}`, { createdAt: NOW - (i + 1) * MIN }));
    posts.push(post('h1', { hidden: true, createdAt: NOW - 30 * 1000 }));
    const { core, store } = await make(posts);
    const list = vi.spyOn(store, 'list');
    show(core);

    await screen.findByTestId('feed-list');
    expect(cardIds()).toEqual(posts.slice(0, 10).map((p) => p.id));
    expect(LIMITS.feedPage).toBe(10);

    fireEvent.click(screen.getByTestId('act-more-posts'));
    await waitFor(() => expect(cardIds()).toHaveLength(20));
    expect(cardIds()).toEqual(posts.slice(0, 20).map((p) => p.id));
    const call = list.mock.calls.find(([col]) => col === paths.posts)!;
    expect(call[1]).toEqual({ where: [['hidden', '==', false]], orderBy: ['createdAt', 'desc'], limit: 10, after: posts[9]!.createdAt });

    fireEvent.click(screen.getByTestId('act-more-posts'));
    await waitFor(() => expect(cardIds()).toHaveLength(23));
    expect(cardIds()).not.toContain('h1');
    await waitFor(() => expect(screen.queryByTestId('act-more-posts')).toBeNull());
  });

  it('has a New post button to /social/new and says what to do when empty', async () => {
    const { core } = await make([]);
    show(core);
    await screen.findByTestId('feed-empty');
    expect(screen.getByTestId('act-new-post').getAttribute('href')).toBe('/social/new');
    expect(screen.getByTestId('screen-social')).toBeTruthy();
  });

  it('shows Delete only to the author; a hidden post is missing for others and marked for its author', async () => {
    const posts = [post('theirs'), post('mine', { by: ME, byName: ME_NAME, createdAt: NOW - 2 * MIN }), post('mine-hidden', { by: ME, byName: ME_NAME, hidden: true, createdAt: NOW - 3 * MIN }), post('their-hidden', { hidden: true, createdAt: NOW - 4 * MIN })];
    const { core } = await make(posts);
    show(core);
    await screen.findByTestId('post-mine-hidden');
    expect(cardIds()).toEqual(['theirs', 'mine', 'mine-hidden']);
    expect(screen.queryByTestId('act-delete-post-theirs')).toBeNull();
    expect(screen.getByTestId('act-delete-post-mine')).toBeTruthy();
    expect(screen.getByTestId('act-report-post-theirs')).toBeTruthy();
    expect(screen.queryByTestId('act-report-post-mine')).toBeNull();
    expect(within(screen.getByTestId('post-mine-hidden')).getByText(HIDDEN_MARK)).toBeTruthy();
    expect(within(screen.getByTestId('post-mine')).queryByText(HIDDEN_MARK)).toBeNull();
    cleanup();

    // Seen by someone else: no hidden post at all.
    const other = await make(posts, { uid: 'u-asha', name: 'Asha Rao' });
    show(other.core);
    await screen.findByTestId('feed-list');
    expect(cardIds()).toEqual(['theirs', 'mine']);
    expect(screen.queryByText(HIDDEN_MARK)).toBeNull();
    expect(screen.queryByTestId('act-delete-post-mine')).toBeNull();
  });

  it('the author deletes a post with its comments and likes, then its photo', async () => {
    const mine = post('mine', { by: ME, byName: ME_NAME, photoId: `${ME}_0`, thumb: 'data:image/jpeg;base64,AAAA' });
    const { core, store } = await make([mine]);
    await store.put(paths.comments('mine'), { id: 'c1', by: OTHER, byName: OTHER_NAME, text: 'Nice', hidden: false, createdAt: NOW } satisfies Comment);
    await store.put(paths.comments('mine'), { id: 'c2', by: OTHER, byName: OTHER_NAME, text: 'Hidden one', hidden: true, createdAt: NOW } satisfies Comment);
    await store.set(paths.like('mine', OTHER), { by: OTHER, at: NOW } satisfies Like);
    const order: string[] = [];
    const remove = store.remove.bind(store);
    vi.spyOn(store, 'remove').mockImplementation(async (p, o) => {
      order.push(p);
      return remove(p, o);
    });
    const photoRemove = vi.spyOn(core.photos, 'remove').mockImplementation(async (id) => void order.push(`photo:${id}`));
    show(core);
    fireEvent.click(await screen.findByTestId('act-delete-post-mine'));
    fireEvent.click(await screen.findByTestId('act-confirm'));
    await waitFor(() => expect(photoRemove).toHaveBeenCalledWith(`${ME}_0`));
    expect(order.slice(-2)).toEqual([paths.post('mine'), `photo:${ME}_0`]);
    expect(await store.list(paths.comments('mine'))).toEqual([]);
    expect(await store.list(paths.likes('mine'))).toEqual([]);
    expect(await store.get(paths.post('mine'))).toBeNull();
    await waitFor(() => expect(screen.queryByTestId('post-mine')).toBeNull());
  });

  it('deletePost refuses someone else’s post', async () => {
    const { core } = await make([post('theirs')]);
    await expect(deletePost({ ...core, uid: ME }, post('theirs'))).rejects.toThrow();
  });
});

describe('video', () => {
  const yt = (url: string, videoId?: string): Post['video'] => ({ provider: 'youtube', url, ...(videoId ? { videoId } : {}) });

  it('reads watch, youtu.be and Shorts addresses', () => {
    expect(youtubeIdFromUrl('https://www.youtube.com/watch?v=abcDEF12345')).toBe('abcDEF12345');
    expect(youtubeIdFromUrl('https://youtu.be/abcDEF12345')).toBe('abcDEF12345');
    expect(youtubeIdFromUrl('https://www.youtube.com/shorts/abcDEF12345')).toBe('abcDEF12345');
    expect(youtubeIdFromUrl('https://vimeo.com/12345678')).toBeNull();
    expect(videoView(yt('https://www.youtube.com/shorts/abcDEF12345'))).toMatchObject({ kind: 'youtube', short: true });
    expect(videoView(yt('https://vimeo.com/12345678', 'abcDEF12345'))).toEqual({ kind: 'text', text: 'https://vimeo.com/12345678' });
    expect(videoView(yt('https://www.youtube.com/watch?v=x', 'bad id!'))).toMatchObject({ kind: 'text' });
  });

  it('draws a play tile with no YouTube request before the tap, then the nocookie player', async () => {
    const posts = [
      post('watch', { video: yt('https://www.youtube.com/watch?v=WATCHid0001', 'WATCHid0001'), createdAt: NOW - 1 * MIN }),
      post('short', { video: yt('https://youtu.be/SHORTid0002'), createdAt: NOW - 2 * MIN }),
      post('shorts', { video: yt('https://www.youtube.com/shorts/SHORTSid003', 'SHORTSid003'), createdAt: NOW - 3 * MIN }),
    ];
    const { core } = await make(posts);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    show(core);
    await screen.findByTestId('feed-list');
    for (const id of ['watch', 'short', 'shorts']) expect(screen.getByTestId(`act-play-${id}`)).toBeTruthy();
    // Nothing on the page points at YouTube before a tap: no iframe, image, script or link.
    expect(document.querySelectorAll('iframe').length).toBe(0);
    expect(document.querySelectorAll('[src*="youtube"], [src*="ytimg"], [href*="youtube"], [href*="youtu.be"]').length).toBe(0);
    expect(fetchSpy.mock.calls.filter(([u]) => String(u).includes('youtu'))).toEqual([]);

    fireEvent.click(screen.getByTestId('act-play-watch'));
    const player = (await screen.findByTestId('player-watch')) as HTMLIFrameElement;
    expect(player.getAttribute('src')!.startsWith('https://www.youtube-nocookie.com/embed/WATCHid0001')).toBe(true);
    expect(player.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin');
    expect(player.getAttribute('allow')).toBe('encrypted-media; picture-in-picture');
    expect(document.querySelectorAll('iframe').length).toBe(1);

    fireEvent.click(screen.getByTestId('act-play-short'));
    expect((await screen.findByTestId('player-short')).getAttribute('src')!.startsWith('https://www.youtube-nocookie.com/embed/SHORTid0002')).toBe(true);
    fireEvent.click(screen.getByTestId('act-play-shorts'));
    const shorts = await screen.findByTestId('player-shorts');
    expect(shorts.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin');
    expect(shorts.parentElement!.className).toContain('feed-frame--short');
    fetchSpy.mockRestore();
  });

  it('opens an Instagram reel in a new tab, and shows no player for any other host', async () => {
    const posts = [
      post('insta', { video: { provider: 'instagram', url: 'https://www.instagram.com/reel/AbCdEf123/' }, createdAt: NOW - 1 * MIN }),
      post('vimeo', { video: { provider: 'youtube', url: 'https://vimeo.com/12345678', videoId: 'abcDEF12345' }, createdAt: NOW - 2 * MIN }),
    ];
    const { core } = await make(posts);
    show(core);
    const a = (await screen.findByTestId('video-insta-insta')) as HTMLAnchorElement;
    expect(a.tagName).toBe('A');
    expect(a.getAttribute('href')).toBe('https://www.instagram.com/reel/AbCdEf123/');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    const vimeo = screen.getByTestId('post-vimeo');
    expect(within(vimeo).queryByTestId('act-play-vimeo')).toBeNull();
    expect(vimeo.querySelector('iframe, a[href*="vimeo"]')).toBeNull();
    expect(within(vimeo).getByTestId('video-text-vimeo').textContent).toContain('vimeo.com');
  });
});

describe('likes, comments, reports and taps', () => {
  it('Like sets the like document and fires post_liked; unlike removes it; the number comes from store.count', async () => {
    const { core, store } = await make([post('p1')]);
    await store.set(paths.like('p1', 'u-asha'), { by: 'u-asha', at: NOW });
    const count = vi.spyOn(store, 'count');
    show(core);
    await waitFor(() => expect(screen.getByTestId('likes-p1').textContent).toBe('1'));
    expect(count).toHaveBeenCalledWith(paths.likes('p1'));
    expect(count).toHaveBeenCalledWith(paths.comments('p1'), { where: [['hidden', '==', false]] });

    const btn = screen.getByTestId('act-like-p1');
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getByTestId('likes-p1').textContent).toBe('2'));
    expect(await store.get<Like>(paths.like('p1', ME))).toEqual({ by: ME, at: NOW });
    expect(sent.filter((s) => s.name === 'post_liked').map(({ params: { page_location: _x, ...rest } }) => rest)).toEqual([{}]);
    expect(btn.getAttribute('aria-pressed')).toBe('true');

    // The number is whatever store.count says.
    count.mockResolvedValue(42);
    await waitFor(() => expect((btn as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(btn);
    await waitFor(() => expect(screen.getByTestId('likes-p1').textContent).toBe('42'));
    expect(await store.get(paths.like('p1', ME))).toBeNull();
    expect(sent.filter((s) => s.name === 'post_liked')).toHaveLength(1);
  });

  it('a comment of 301 characters is refused; 300 is saved with the token name, newest last', async () => {
    const { core, store } = await make([post('p1')]);
    await store.put(paths.comments('p1'), { id: 'old', by: OTHER, byName: OTHER_NAME, text: 'First!', hidden: false, createdAt: NOW - 5 * MIN } satisfies Comment);
    await store.put(paths.comments('p1'), { id: 'gone', by: OTHER, byName: OTHER_NAME, text: 'Hidden', hidden: true, createdAt: NOW - 4 * MIN } satisfies Comment);
    show(core);
    fireEvent.click(await screen.findByTestId('act-comments-p1'));
    const sheet = await screen.findByTestId('comments-sheet');
    await within(sheet).findByTestId('comment-old');
    expect(within(sheet).queryByTestId('comment-gone')).toBeNull();

    const input = within(sheet).getByTestId('input-comment');
    expect(input.getAttribute('enterkeyhint')).toBe('send');
    fireEvent.change(input, { target: { value: 'a'.repeat(301) } });
    fireEvent.click(within(sheet).getByTestId('act-save-comment'));
    await within(sheet).findByText('Keep it to 300 characters.');
    expect(await store.list<Comment>(paths.comments('p1'))).toHaveLength(2);
    expect(buildComment({ id: 'x', by: ME, byName: ME_NAME, text: 'b'.repeat(301), now: NOW })).toBeNull();

    fireEvent.change(input, { target: { value: `  ${'b'.repeat(300)}  ` } });
    fireEvent.click(within(sheet).getByTestId('act-save-comment'));
    await waitFor(async () => expect(await store.list<Comment>(paths.comments('p1'))).toHaveLength(3));
    const saved = (await store.list<Comment>(paths.comments('p1'))).find((c) => c.by === ME)!;
    expect(Object.keys(saved).sort()).toEqual(['by', 'byName', 'createdAt', 'hidden', 'id', 'text']);
    expect(saved).toMatchObject({ by: ME, byName: ME_NAME, text: 'b'.repeat(300), hidden: false, createdAt: NOW });
    await waitFor(() => expect(within(sheet).getAllByTestId(/^comment-/).map((e) => e.getAttribute('data-testid'))).toEqual(['comment-old', `comment-${saved.id}`]));
    await waitFor(() => expect(screen.getByTestId('comments-count-p1').textContent).toBe('2'));
    // My own comment: Delete, no Report; someone else's: Report, no Delete (not my post).
    expect(within(sheet).getByTestId(`act-delete-comment-${saved.id}`)).toBeTruthy();
    expect(within(sheet).queryByTestId(`act-report-comment-${saved.id}`)).toBeNull();
    expect(within(sheet).queryByTestId('act-delete-comment-old')).toBeNull();
    expect(within(sheet).getByTestId('act-report-comment-old')).toBeTruthy();
  });

  it('Report writes a Report with the reason, for a post and for a comment', async () => {
    const { core, store } = await make([post('p1')]);
    await store.put(paths.comments('p1'), { id: 'c1', by: OTHER, byName: OTHER_NAME, text: 'Buy my stuff', hidden: false, createdAt: NOW } satisfies Comment);
    show(core);
    fireEvent.click(await screen.findByTestId('act-report-post-p1'));
    const sheet = await screen.findByTestId('report-sheet');
    fireEvent.change(within(sheet).getByTestId('report-reason'), { target: { value: ' Not about plants ' } });
    fireEvent.click(within(sheet).getByTestId('act-send-report'));
    await waitFor(async () => expect(await store.list<Report>(paths.reports)).toHaveLength(1));
    const [r] = await store.list<Report>(paths.reports);
    expect(r).toMatchObject({ by: ME, targetType: 'post', targetId: 'p1', reason: 'Not about plants', status: 'open', createdAt: NOW });

    fireEvent.click(screen.getByTestId('act-comments-p1'));
    const cs = await screen.findByTestId('comments-sheet');
    fireEvent.click(await within(cs).findByTestId('act-report-comment-c1'));
    fireEvent.change(within(cs).getByTestId('report-reason'), { target: { value: 'Spam' } });
    fireEvent.click(within(cs).getByTestId('act-send-report'));
    await waitFor(async () => expect(await store.list<Report>(paths.reports)).toHaveLength(2));
    const c = (await store.list<Report>(paths.reports)).find((x) => x.targetType === 'comment')!;
    expect(c).toMatchObject({ targetId: 'p1/c1', reason: 'Spam', status: 'open', by: ME });
  });

  it('tapping an attached listing or link calls recordTap with the post id and author', async () => {
    registerSlot('listing.card', ({ listingId, via }: { listingId: string; via?: { postId: string; by: string } }) => (
      <button type="button" data-testid="fake-listing">
        {listingId} via {via?.postId}/{via?.by}
      </button>
    ));
    const posts = [
      post('withListing', { attach: { type: 'listing', listingId: 'l-pot' }, createdAt: NOW - 1 * MIN }),
      post('withLink', { by: 'u-kabir', attach: { type: 'link', url: 'https://example.org/cocopeat' }, createdAt: NOW - 2 * MIN }),
    ];
    const { core } = await make(posts);
    show(core);
    const listing = await screen.findByTestId('fake-listing');
    expect(listing.textContent).toBe(`l-pot via withListing/${OTHER}`);
    fireEvent.click(listing);
    expect(recordTap).toHaveBeenCalledWith(expect.objectContaining({ uid: ME }), { postId: 'withListing', author: OTHER, target: 'listing' });

    const link = within(screen.getByTestId('attach-withLink')).getByRole('link');
    expect(link.textContent).toContain('example.org');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    act(() => {
      fireEvent.click(link);
    });
    expect(recordTap).toHaveBeenLastCalledWith(expect.objectContaining({ uid: ME }), { postId: 'withLink', author: 'u-kabir', target: 'link' });
  });

  it('renders a stored link as an anchor only when it is https', async () => {
    expect(safeLink('https://example.org/a')).toEqual({ url: 'https://example.org/a', host: 'example.org' });
    for (const bad of ['http://example.org/a', 'javascript:alert(1)', 'data:text/html,hi', 'not a url']) expect(safeLink(bad)).toBeNull();
    const posts = [
      post('https', { attach: { type: 'link', url: 'https://example.org/a' }, createdAt: NOW - 1 * MIN }),
      post('http', { attach: { type: 'link', url: 'http://example.org/a' }, createdAt: NOW - 2 * MIN }),
      post('js', { attach: { type: 'link', url: 'javascript:alert(1)' }, createdAt: NOW - 3 * MIN }),
      post('data', { attach: { type: 'link', url: 'data:text/html,<b>hi</b>' }, createdAt: NOW - 4 * MIN }),
    ];
    const { core } = await make(posts);
    show(core);
    await screen.findByTestId('feed-list');
    expect(screen.getByTestId('attach-https').querySelector('a')!.getAttribute('href')).toBe('https://example.org/a');
    for (const id of ['http', 'js', 'data']) {
      const card = screen.getByTestId(`post-${id}`);
      expect(within(card).queryByTestId(`attach-${id}`)).toBeNull();
      expect(card.querySelector('a[href^="http:"], a[href^="javascript:"], a[href^="data:"]')).toBeNull();
    }
  });
});
