// s62 (R-56): a post's photo loads the full picture and shows it whole (the small one stands in while
// it loads); a tap opens the viewer; the author may change the square its small picture shows.
// Made-up people only.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetForTest } from '../../analytics/core/gate';
import { paths } from '../../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../../data/core/services';
import type { Ms, Post, Profile } from '../../domain/types';
import { SQUARE_CHANGED, ToastProvider } from '../../ui';
import { SocialScreen } from './SocialScreen';

vi.mock('../../shop/referrals/taps', () => ({ recordTap: vi.fn(async () => true) }));

const ME = 'u-meena';
const OTHER = 'u-kabir';
const NOW: Ms = Date.UTC(2026, 11, 14, 6, 0, 0);
const OLD = 'data:image/jpeg;base64,T0xE';
const FULL = 'data:image/jpeg;base64,RlVMTA==';
const NEW = 'data:image/jpeg;base64,TkVX';

beforeEach(() => __resetForTest());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const post = (id: string, by: string, over: Partial<Post> = {}): Post => ({
  id,
  by,
  byName: by === ME ? 'Meena Test' : 'Kabir Test',
  text: `Post ${id}`,
  plantIds: [],
  hidden: false,
  createdAt: NOW - 60_000,
  ...over,
});

async function show(posts: Post[]): Promise<{ core: CoreServices; rethumb: ReturnType<typeof vi.fn> }> {
  const core = createLocalServices({ user: { uid: ME, displayName: 'Meena Test' }, clock: { now: () => NOW } });
  const profile: Profile = { uid: ME, displayName: 'Meena Test', city: null, consentAt: NOW, analyticsOn: false, isSeller: false, createdAt: NOW };
  await core.store.set(paths.user(ME), profile);
  await core.store.set(paths.member(ME), { code: 'GREEN1', joinedAt: NOW, uid: ME });
  for (const p of posts) await core.store.put(paths.posts, p);
  vi.spyOn(core.photos, 'url').mockResolvedValue(FULL);
  const rethumb = vi.fn(async () => NEW);
  core.photos.rethumb = rethumb;
  render(
    <MemoryRouter initialEntries={['/social']}>
      <ServicesProvider core={core}>
        <ToastProvider>
          <SocialScreen />
        </ToastProvider>
      </ServicesProvider>
    </MemoryRouter>,
  );
  return { core, rethumb };
}

const imgIn = (testId: string) => screen.getByTestId(testId).querySelector('img');

describe('a post photo in the feed (s62)', () => {
  it('shows the full photo whole once loaded; a tap opens the viewer; Close closes it', async () => {
    await show([post('p1', OTHER, { photoId: `${OTHER}_0`, thumb: OLD })]);
    await screen.findByTestId('photo-p1');
    await waitFor(() => expect(imgIn('photo-p1')?.getAttribute('src')).toBe(FULL));
    expect(screen.getByTestId('photo-p1').classList.contains('photo-whole')).toBe(true);
    fireEvent.click(screen.getByTestId('photo-p1'));
    expect((await screen.findByTestId('photo-viewer-img')).getAttribute('src')).toBe(FULL);
    // Someone else's post: no Change the small picture.
    expect(screen.queryByTestId('act-change-square')).toBeNull();
    fireEvent.click(screen.getByTestId('act-close-photo'));
    await waitFor(() => expect(screen.queryByTestId('photo-viewer')).toBeNull());
  });

  it("the author's own post offers Change the small picture, which saves a new thumb on the post", async () => {
    const { core, rethumb } = await show([post('mine', ME, { photoId: `${ME}_2`, thumb: OLD })]);
    fireEvent.click(await screen.findByTestId('photo-mine'));
    await screen.findByTestId('photo-viewer-img');
    fireEvent.click(screen.getByTestId('act-change-square'));
    await screen.findByTestId('sheet-square');
    fireEvent.click(screen.getByTestId('act-use-square'));
    expect(await screen.findByText(SQUARE_CHANGED)).toBeTruthy();
    expect(rethumb).toHaveBeenCalledWith(`${ME}_2`, expect.objectContaining({ size: 1 }));
    const saved = await core.store.get<Post>(paths.post('mine'));
    expect(saved?.thumb).toBe(NEW);
    expect(saved?.photoId).toBe(`${ME}_2`);
    expect(saved?.text).toBe('Post mine');
  });

  it('Escape closes the viewer', async () => {
    await show([post('p2', OTHER, { photoId: `${OTHER}_1`, thumb: OLD })]);
    fireEvent.click(await screen.findByTestId('photo-p2'));
    await screen.findByTestId('photo-viewer');
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('photo-viewer')).toBeNull());
  });
});
