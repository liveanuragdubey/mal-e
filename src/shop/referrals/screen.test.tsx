import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { APP_NAME } from '../../config/app';
import { paths } from '../../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../../data/core/services';
import type { Profile } from '../../domain/types';
import { enquiry, listing, post, T0, tap } from './fixtures';
import { EMPTY_AUTHOR, REWARD_LINE, ReferralsScreen } from './ReferralsScreen';

afterEach(() => cleanup());

const AUTHOR = 'u-author-tara';
const SELLER = 'u-seller-kiran';
const OTHER = 'u-other-farah';

async function services(uid: string, name: string, isSeller: boolean, over: { refuse?: (op: 'read' | 'write', path: string) => boolean } = {}): Promise<CoreServices> {
  const { createLocalStore } = await import('../../data/core/localStore');
  const store = createLocalStore({ persist: false, refuse: over.refuse });
  const core = createLocalServices({ store, user: { uid, displayName: name }, clock: { now: () => T0 } });
  const profile: Profile = { uid, displayName: name, city: null, consentAt: T0, analyticsOn: false, isSeller, createdAt: T0 };
  await store.set(paths.user(uid), profile);
  return core;
}

async function seedShop(core: CoreServices) {
  const s = core.store;
  await s.put(paths.listings, listing('l-tulsi', { title: 'Tulsi in a 6 inch pot', rewardText: 'A free neem khali pack per sale' }));
  await s.put(paths.listings, listing('l-coco', { title: 'Cocopeat block, 5 kg' }));
  await s.put(paths.posts, post('p-tulsi', AUTHOR, { text: 'My tulsi finally flowered after I moved it to the east window, and here is the pot.', attach: { type: 'listing', listingId: 'l-tulsi' } }));
  await s.put(paths.posts, post('p-link', AUTHOR, { text: 'These pots drain well.', attach: { type: 'link', url: 'https://pots.example.in/terracotta' }, createdAt: T0 - 5 }));
  await s.put(paths.posts, post('p-farah', OTHER, { byName: 'Farah Qureshi', text: 'Cocopeat mix that worked.', attach: { type: 'listing', listingId: 'l-coco' } }));
  await s.put(paths.taps, tap('p-tulsi', AUTHOR, 'u-v1', T0 + 1));
  await s.put(paths.taps, tap('p-tulsi', AUTHOR, 'u-v2', T0 + 2));
  await s.put(paths.taps, tap('p-tulsi', AUTHOR, 'u-v3', T0 + 3));
  await s.put(paths.taps, tap('p-link', AUTHOR, 'u-v1', T0 - 1, { target: 'link' }));
  await s.put(paths.taps, tap('p-farah', OTHER, 'u-v1', T0));
  await s.put(paths.enquiries, enquiry('e1', 'l-tulsi', SELLER, 'u-v1', { ref: { postId: 'p-tulsi', by: AUTHOR }, at: T0 + 4 }));
  await s.put(paths.enquiries, enquiry('e2', 'l-tulsi', SELLER, 'u-v2', { ref: { postId: 'p-tulsi', by: AUTHOR }, at: T0 + 5 }));
  await s.put(paths.enquiries, enquiry('e3', 'l-coco', SELLER, 'u-v3', { ref: { postId: 'p-farah', by: OTHER }, at: T0 + 6 }));
  await s.put(paths.enquiries, enquiry('e4', 'l-coco', SELLER, 'u-v4', { at: T0 + 7 }));
}

function show(core: CoreServices) {
  return render(
    <MemoryRouter initialEntries={['/referrals']}>
      <ServicesProvider core={core}>
        <ReferralsScreen />
      </ServicesProvider>
    </MemoryRouter>,
  );
}

const card = (postId: string) => screen.getAllByTestId('ref-post').find((c) => c.getAttribute('data-post') === postId)!;

describe('/referrals for an author', () => {
  it('shows taps and enquiries per post, with the listing and its reward text or the link host', async () => {
    const core = await services(AUTHOR, 'Tara Menon', false);
    await seedShop(core);
    show(core);
    await screen.findByTestId('screen-referrals');
    await waitFor(() => expect(screen.getAllByTestId('ref-post')).toHaveLength(2));
    const tulsi = card('p-tulsi');
    expect(within(tulsi).getByTestId('ref-taps').textContent).toBe('3 taps');
    expect(within(tulsi).getByTestId('ref-enquiries').textContent).toBe('2 enquiries');
    await waitFor(() => expect(within(tulsi).getByTestId('ref-reward').textContent).toBe("Seller's reward: A free neem khali pack per sale"));
    expect(tulsi.textContent).toContain('Tulsi in a 6 inch pot');
    expect(tulsi.textContent).toContain('My tulsi finally flowered after I moved it to the east windo...');
    const link = card('p-link');
    expect(within(link).getByTestId('ref-taps').textContent).toBe('1 tap');
    expect(within(link).getByTestId('ref-enquiries').textContent).toBe('0 enquiries');
    await waitFor(() => expect(within(link).getByTestId('ref-link').textContent).toBe('Link to pots.example.in'));
    // Newest activity first; another author's post is not here; a non-seller sees no shop section.
    expect(screen.getAllByTestId('ref-post').map((c) => c.getAttribute('data-post'))).toEqual(['p-tulsi', 'p-link']);
    expect(screen.queryByTestId('referrals-shop')).toBeNull();
  });

  it('carries the honest lines, the reward line with the app name, and says how referrals start when empty', async () => {
    const core = await services(AUTHOR, 'Tara Menon', false);
    show(core);
    expect((await screen.findByTestId('referrals-reward-line')).textContent).toBe(`Rewards are settled between you and the seller. ${APP_NAME} pays nothing.`);
    expect(REWARD_LINE).toBe('Rewards are settled between you and the seller. Mal-E pays nothing.');
    expect(screen.getByTestId('referrals-note').textContent).toContain('Neither is a sale.');
    expect((await screen.findByTestId('referrals-empty')).textContent).toContain(EMPTY_AUTHOR);
  });

  it('a listing the reader may no longer see shows "No longer listed"', async () => {
    const core = await services(AUTHOR, 'Tara Menon', false, { refuse: (op, path) => op === 'read' && path === 'listings/l-tulsi' });
    await seedShop(core);
    show(core);
    await waitFor(() => expect(card('p-tulsi').textContent).toContain('No longer listed'));
    expect(within(card('p-tulsi')).queryByTestId('ref-reward')).toBeNull();
  });
});

describe('/referrals for a seller', () => {
  it('shows enquiries per referrer beside each listing reward text, skipping enquiries with no referral', async () => {
    const core = await services(SELLER, 'Kiran Plants', true, { refuse: (op, path) => op === 'read' && path === 'posts/p-farah' });
    await seedShop(core);
    show(core);
    const shop = await screen.findByTestId('referrals-shop');
    await waitFor(() => expect(within(shop).getAllByTestId('ref-referrer')).toHaveLength(2));
    const [first, second] = within(shop).getAllByTestId('ref-referrer');
    // Farah's post sent the newest one; the read of her post is refused, so she shows as "a post".
    expect(within(first!).getByTestId('ref-referrer-name').textContent).toBe('a post');
    expect(first!.textContent).toContain('1 enquiry');
    await waitFor(() => expect(first!.textContent).toContain('Cocopeat block, 5 kg'));
    expect(within(first!).getByTestId('ref-reward').textContent).toBe('The seller has named no reward.');
    await waitFor(() => expect(within(second!).getByTestId('ref-referrer-name').textContent).toBe('Tara Menon'));
    expect(second!.textContent).toContain('2 enquiries');
    await waitFor(() => expect(within(second!).getByTestId('ref-reward').textContent).toBe("Seller's reward: A free neem khali pack per sale"));
  });
});

describe('no money is computed in this slice', () => {
  it('no source file reads pricePaise or formats rupees', () => {
    const dir = join(process.cwd(), 'src/shop/referrals');
    const sources = readdirSync(dir).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && f !== 'fixtures.ts');
    expect(sources.length).toBeGreaterThan(3);
    for (const f of sources) {
      const text = readFileSync(join(dir, f), 'utf8');
      expect(text, f).not.toMatch(/pricePaise|formatRs|₹|\bRs\b|rupee|commission/i);
    }
  });
});
