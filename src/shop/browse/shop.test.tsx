import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Slot } from '../../app/slots';
import { paths } from '../../data/core/paths';
import { epochDay } from '../../domain/dates';
import type { Enquiry, Report } from '../../domain/types';
import './index';
import { ListingScreen, ENQUIRY_NOTED } from './ListingScreen';
import { ShopScreen } from './ShopScreen';
import { Harness, listing, makeShop, NOW, post, recordEvents, resetEvents, routes, seller, UID, BUYER_NAME, type Sent } from './testkit';

let sent: Sent[];
beforeEach(async () => {
  sent = await recordEvents();
});
afterEach(() => {
  cleanup();
  resetEvents();
});

const ids = () => screen.queryAllByTestId(/^open-listing-/).map((el) => el.getAttribute('data-testid')!.replace('open-listing-', ''));
const events = (name: string) =>
  sent.filter((s) => s.name === name).map(({ params: { page_location: _drop, ...rest } }) => rest);
const DAY = epochDay(NOW);

function renderAt(core: Awaited<ReturnType<typeof makeShop>>, at: string) {
  return render(
    <Harness core={core} at={at}>
      {routes(<ShopScreen />, <ListingScreen />)}
    </Harness>,
  );
}

describe('ShopScreen', () => {
  const rows = [
    listing('pune-pot', { title: 'Terracotta pot' }),
    listing('pune-tulsi', { title: 'Rama sapling', category: 'plant', catalogId: 'tulsi' }),
    listing('pune-paused', { status: 'paused' }),
    listing('pune-sold', { status: 'sold' }),
    listing('pune-hidden', { hidden: true }),
    listing('delhi-soil', { title: 'Cocopeat block', category: 'soil', cityId: 'delhi' }),
  ];

  it('lists active, visible listings in the person’s city, with a switch to all cities', async () => {
    const core = await makeShop({ listings: rows });
    renderAt(core, '/shop');
    await screen.findByTestId('shop-list');
    expect(ids().sort()).toEqual(['pune-pot', 'pune-tulsi']);
    expect(screen.getByTestId('open-listing-pune-pot').textContent).toContain('Rs 120');
    await waitFor(() => expect(screen.getByTestId('open-listing-pune-pot').textContent).toContain('Kiran Plants · Aundh'));

    fireEvent.click(screen.getByRole('radio', { name: 'All cities' }));
    await waitFor(() => expect(ids().sort()).toEqual(['delhi-soil', 'pune-pot', 'pune-tulsi']));
    expect(screen.getByTestId('where').textContent).toBe('/shop?all=1');
  });

  it('filters by category and searches titles and plant names', async () => {
    const core = await makeShop({ listings: rows });
    renderAt(core, '/shop');
    await screen.findByTestId('shop-list');
    fireEvent.click(screen.getByTestId('shop-cat-plant'));
    await waitFor(() => expect(ids()).toEqual(['pune-tulsi']));
    fireEvent.click(screen.getByTestId('shop-cat-all'));
    await waitFor(() => expect(ids().sort()).toEqual(['pune-pot', 'pune-tulsi']));

    fireEvent.change(screen.getByTestId('shop-search'), { target: { value: 'tulsi' } });
    await waitFor(() => expect(ids()).toEqual(['pune-tulsi']));
    fireEvent.change(screen.getByTestId('shop-search'), { target: { value: 'terracotta' } });
    await waitFor(() => expect(ids()).toEqual(['pune-pot']));
    expect(screen.getByTestId('where').textContent).toBe('/shop?q=terracotta');
  });

  it('keeps its choices on reload, from the address', async () => {
    const core = await makeShop({ listings: rows });
    renderAt(core, '/shop?all=1&cat=soil');
    await waitFor(() => expect(ids()).toEqual(['delhi-soil']));
  });

  it('says what to do when the city has nothing', async () => {
    const core = await makeShop({ listings: [listing('d', { cityId: 'delhi' })] });
    renderAt(core, '/shop');
    const empty = await screen.findByTestId('shop-empty');
    expect(empty.textContent).toContain('Nothing listed in Pune yet.');
    expect(empty.textContent).toContain('Know a good nursery? Ask them to list here.');
    fireEvent.click(screen.getByTestId('act-show-all-cities'));
    await waitFor(() => expect(ids()).toEqual(['d']));
  });

  it('shows all cities when the person has no city yet', async () => {
    const core = await makeShop({ listings: rows, city: null });
    renderAt(core, '/shop');
    await waitFor(() => expect(ids()).toHaveLength(3));
  });
});

describe('ListingScreen', () => {
  const pot = listing('l1', { title: 'Terracotta pot', pricePaise: 12000, unit: 'per pot', fulfil: 'both', rewardText: 'Your friend gets a free saucer.' });

  it('shows the details and fires listing_viewed', async () => {
    const core = await makeShop({ listings: [pot] });
    renderAt(core, '/shop/l1');
    await screen.findByTestId('act-contact-seller');
    expect(screen.getByTestId('screen-shop-listing')).toBeTruthy();
    expect(screen.getByTestId('listing-price').textContent).toBe('Rs 120 per pot');
    expect(screen.getByTestId('listing-fulfil').textContent).toBe('Pickup or delivery');
    expect(screen.getByTestId('listing-reward').textContent).toContain('Your friend gets a free saucer.');
    const s = screen.getByTestId('listing-seller');
    expect(s.textContent).toContain('Kiran Plants');
    expect(s.textContent).toContain('Aundh');
    expect(screen.getByTestId('listing-payment').textContent).toBe('You pay the seller directly. Mal-E takes no payment.');
    expect(events('listing_viewed')).toEqual([{ category: 'pot', from_post: false }]);
  });

  it('leaves the reward line out when the seller set none, and shows pickup only', async () => {
    const core = await makeShop({ listings: [listing('l2', { fulfil: 'pickup' })] });
    renderAt(core, '/shop/l2');
    await screen.findByTestId('act-contact-seller');
    expect(screen.queryByTestId('listing-reward')).toBeNull();
    expect(screen.getByTestId('listing-fulfil').textContent).toBe('Pickup only');
  });

  it('Contact seller is a WhatsApp anchor; the tap starts the Enquiry write before the link goes', async () => {
    const core = await makeShop({ listings: [pot] });
    const put = vi.spyOn(core.store, 'put');
    renderAt(core, '/shop/l1');
    const a = (await screen.findByTestId('act-contact-seller')) as HTMLAnchorElement;
    expect(a.tagName).toBe('A');
    expect(a.getAttribute('target')).toBe('_blank');
    expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    const msg = 'Hi, I saw your Terracotta pot (Rs 120) on Mal-E. Is it available?';
    expect(a.getAttribute('href')).toBe(`https://wa.me/910000000000?text=${encodeURIComponent(msg)}`);

    let followed = false;
    act(() => {
      followed = fireEvent.click(a); // false would mean the click was prevented
    });
    expect(followed).toBe(true);
    expect(put).toHaveBeenCalledTimes(1); // started inside the click, nothing awaited first
    expect(put.mock.calls[0]![0]).toBe(paths.enquiries);

    expect((await screen.findByTestId('enquiry-noted')).textContent).toBe(ENQUIRY_NOTED);
    const e = await core.store.get<Enquiry>(`${paths.enquiries}/l1_${UID}_${DAY}`);
    expect(e).toEqual({ id: `l1_${UID}_${DAY}`, listingId: 'l1', seller: 'seller-1', buyer: UID, buyerName: BUYER_NAME, at: NOW });
    expect(events('seller_contacted')).toEqual([{ method: 'whatsapp', from_post: false }]);
  });

  it('a plain tel: anchor when the seller has only a phone number', async () => {
    const core = await makeShop({ listings: [pot], sellers: [seller('seller-1', { contact: { phone: '+91 98765 43210' } })] });
    renderAt(core, '/shop/l1');
    const a = await screen.findByTestId('act-contact-seller');
    expect(a.getAttribute('href')).toBe('tel:+919876543210');
    expect(a.getAttribute('target')).toBe('_blank');
    fireEvent.click(a);
    await screen.findByTestId('enquiry-noted');
    expect(events('seller_contacted')).toEqual([{ method: 'call', from_post: false }]);
    for (const ev of sent) expect(JSON.stringify(ev.params)).not.toMatch(/9876543210|0000000000/);
  });

  it('a checked ref from someone else’s post goes on the Enquiry and makes from_post true', async () => {
    const core = await makeShop({ listings: [pot], posts: [post('p1', 'author-1')] });
    renderAt(core, '/shop/l1?ref=p1.author-1');
    fireEvent.click(await screen.findByTestId('act-contact-seller'));
    await screen.findByTestId('enquiry-noted');
    const e = await core.store.get<Enquiry>(`${paths.enquiries}/l1_${UID}_${DAY}`);
    expect(e?.ref).toEqual({ postId: 'p1', by: 'author-1' });
    expect(events('listing_viewed')).toEqual([{ category: 'pot', from_post: true }]);
    expect(events('seller_contacted')).toEqual([{ method: 'whatsapp', from_post: true }]);
  });

  it.each([
    ['the buyer’s own post', 'p1.' + UID, [post('p1', UID)]],
    ['a post that does not exist', 'p9.author-1', []],
    ['an author who did not write the post', 'p1.someone-else', [post('p1', 'author-1')]],
  ])('drops the ref for %s', async (_label, ref, posts) => {
    const core = await makeShop({ listings: [pot], posts });
    renderAt(core, `/shop/l1?ref=${ref}`);
    fireEvent.click(await screen.findByTestId('act-contact-seller'));
    await screen.findByTestId('enquiry-noted');
    const e = await core.store.get<Enquiry>(`${paths.enquiries}/l1_${UID}_${DAY}`);
    expect(e).not.toBeNull();
    expect('ref' in e!).toBe(false);
    expect(events('listing_viewed')).toEqual([{ category: 'pot', from_post: false }]);
  });

  it('drops the ref when reading the post is refused', async () => {
    const core = await makeShop({ listings: [pot], posts: [post('p1', 'author-1')], refuse: (op, path) => op === 'read' && path.startsWith('posts/') });
    renderAt(core, '/shop/l1?ref=p1.author-1');
    fireEvent.click(await screen.findByTestId('act-contact-seller'));
    await screen.findByTestId('enquiry-noted');
    expect((await core.store.get<Enquiry>(`${paths.enquiries}/l1_${UID}_${DAY}`))?.ref).toBeUndefined();
  });

  it('a same-day repeat is refused by the rules and treated as already noted', async () => {
    const written = new Set<string>();
    const refuse = (op: 'read' | 'write', path: string) => {
      if (op !== 'write' || !path.startsWith(`${paths.enquiries}/`)) return false;
      if (written.has(path)) return true; // create-only, as in firestore.rules
      written.add(path);
      return false;
    };
    const core = await makeShop({ listings: [pot], refuse });
    const put = vi.spyOn(core.store, 'put');
    renderAt(core, '/shop/l1');
    const a = await screen.findByTestId('act-contact-seller');
    fireEvent.click(a);
    await waitFor(() => expect(events('seller_contacted')).toHaveLength(1));
    fireEvent.click(a);
    await waitFor(() => expect(events('seller_contacted')).toHaveLength(2));
    expect(put).toHaveBeenCalledTimes(2);
    await expect(put.mock.results[1]!.value).rejects.toMatchObject({ code: 'permission-denied' });
    expect(screen.getByTestId('enquiry-noted')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows "No longer available" with a way back for a paused, sold, hidden, missing or refused listing', async () => {
    for (const [id, over] of [
      ['paused', { status: 'paused' as const }],
      ['sold', { status: 'sold' as const }],
      ['hidden', { hidden: true }],
    ] as const) {
      const core = await makeShop({ listings: [listing(id, over)] });
      renderAt(core, `/shop/${id}`);
      const gone = await screen.findByTestId('listing-gone');
      expect(gone.textContent).toContain('No longer available');
      expect(within(gone).getByTestId('act-open-shop').getAttribute('href')).toBe('/shop');
      expect(screen.queryByTestId('act-contact-seller')).toBeNull();
      cleanup();
    }
    const missing = await makeShop({});
    renderAt(missing, '/shop/nope');
    await screen.findByTestId('listing-gone');
    cleanup();
    const refused = await makeShop({ listings: [pot], refuse: (op, path) => op === 'read' && path.startsWith('listings/') });
    renderAt(refused, '/shop/l1');
    await screen.findByTestId('listing-gone');
    expect(events('listing_viewed')).toEqual([]);
  });

  it('reports a listing to the admin queue', async () => {
    const core = await makeShop({ listings: [pot] });
    renderAt(core, '/shop/l1');
    fireEvent.click(await screen.findByTestId('act-report-listing'));
    fireEvent.change(screen.getByTestId('report-reason'), { target: { value: 'The photo is of a different pot.' } });
    fireEvent.click(screen.getByTestId('act-send-report'));
    await screen.findByText('Thanks. The admin will take a look.');
    const reports = await core.store.list<Report>(paths.reports);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ by: UID, targetType: 'listing', targetId: 'l1', reason: 'The photo is of a different pot.', status: 'open', createdAt: NOW });
  });

  it('the seller sees their own listing without Contact seller', async () => {
    const core = await makeShop({ listings: [listing('mine', { seller: UID })], sellers: [seller(UID)], uid: UID });
    renderAt(core, '/shop/mine');
    await screen.findByText('This is your listing. Change it in My shop.');
    expect(screen.queryByTestId('act-contact-seller')).toBeNull();
  });
});

describe('listing.card slot', () => {
  function renderCard(core: Awaited<ReturnType<typeof makeShop>>, listingId: string, via?: { postId: string; by: string }) {
    return render(
      <Harness core={core} at="/social">
        {routes(null, <ListingScreen />, <Slot name="listing.card" listingId={listingId} via={via} />)}
      </Harness>,
    );
  }

  it('renders a compact card that opens the listing page with ?ref=<postId>.<by>', async () => {
    const core = await makeShop({ listings: [listing('l1', { title: 'Terracotta pot' })], posts: [post('p1', 'author-1')] });
    renderCard(core, 'l1', { postId: 'p1', by: 'author-1' });
    const card = await screen.findByText('Terracotta pot');
    const link = card.closest('a')!;
    expect(link.getAttribute('href')).toBe('/shop/l1?ref=p1.author-1');
    expect(link.textContent).toContain('Rs 120');
    fireEvent.click(link);
    await screen.findByTestId('act-contact-seller');
    expect(screen.getByTestId('where').textContent).toBe('/shop/l1?ref=p1.author-1');
    await waitFor(() => expect(events('listing_viewed')).toEqual([{ category: 'pot', from_post: true }]));
  });

  it('keeps ?demo=1 in the demo', async () => {
    const core = await makeShop({ listings: [listing('l1')], demo: true });
    renderCard(core, 'l1');
    await waitFor(() => expect(screen.getByTestId('listing-card').getAttribute('href')).toBe('/shop/l1?demo=1'));
  });

  it('shows "No longer available" for paused, sold, hidden, missing and refused listings', async () => {
    const core = await makeShop({
      listings: [listing('p', { status: 'paused' }), listing('s', { status: 'sold' }), listing('h', { hidden: true }), listing('r')],
      refuse: (op, path) => op === 'read' && path === 'listings/r',
    });
    for (const id of ['p', 's', 'h', 'missing', 'r']) {
      renderCard(core, id);
      await waitFor(() => expect(screen.getByTestId('listing-card').getAttribute('data-state')).toBe('gone'));
      expect(screen.getByTestId('listing-card').textContent).toContain('No longer available');
      expect(screen.getByTestId('listing-card').tagName).not.toBe('A');
      cleanup();
    }
  });

  it('writes nothing', async () => {
    const core = await makeShop({ listings: [listing('l1')] });
    const put = vi.spyOn(core.store, 'put');
    renderCard(core, 'l1', { postId: 'p1', by: 'author-1' });
    await screen.findByText('Terracotta pot');
    expect(put).not.toHaveBeenCalled();
  });
});
