// My shop on screen: Start selling, the visibility tick, a listing's life, and the enquiries list.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it } from 'vitest';
import { paths } from '../../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../../data/core/services';
import type { City, Enquiry, Listing, Post, Profile, Seller } from '../../domain/types';
import { ToastProvider } from '../../ui';
import { MyShopScreen, VISIBLE_LINE } from './index';

const UID = 'u-shop-1';
const NOW = 1_765_022_400_000;
const DELHI: City = { id: 'delhi', name: 'Delhi', state: 'Delhi', lat: 28.61, lng: 77.21, zone: 'north-plains' };

async function makeCore(): Promise<CoreServices> {
  const core = createLocalServices({ user: { uid: UID, displayName: 'Kavya Test' }, clock: { now: () => NOW } });
  const profile: Profile = { uid: UID, displayName: 'Kavya Test', city: DELHI, consentAt: NOW, analyticsOn: true, isSeller: false, createdAt: NOW };
  await core.store.set(paths.user(UID), profile);
  return core;
}

function Wrap({ core, children }: { core: CoreServices; children: ReactNode }) {
  return (
    <MemoryRouter initialEntries={['/my-shop']}>
      <ServicesProvider core={core}>
        <ToastProvider>{children}</ToastProvider>
      </ServicesProvider>
    </MemoryRouter>
  );
}

const SELLER: Seller = {
  uid: UID,
  name: 'Kavya Greens',
  kind: 'nursery',
  cityId: 'delhi',
  area: 'Lajpat Nagar',
  contact: { whatsapp: '+919876543210' },
  about: '',
  createdAt: NOW,
};

const type = (id: string, value: string) => fireEvent.change(screen.getByTestId(id), { target: { value } });

afterEach(() => cleanup());

describe('Start selling', () => {
  it('explains selling, then saves the profile only once it is complete and ticked', async () => {
    const core = await makeCore();
    render(
      <Wrap core={core}>
        <MyShopScreen />
      </Wrap>,
    );
    const intro = await screen.findByTestId('shop-intro');
    expect(within(intro).getByText(/free/i)).toBeTruthy();
    expect(within(intro).getByText(/shown to members/i)).toBeTruthy();
    expect(within(intro).getByText(/pay you directly/i)).toBeTruthy();
    fireEvent.click(screen.getByTestId('act-start-selling'));

    // The city starts on the profile's city.
    expect((screen.getByTestId('input-shop-city') as HTMLInputElement).value).toBe('Delhi');
    expect(screen.getByText(VISIBLE_LINE)).toBeTruthy();
    const save = screen.getByTestId('act-save-shop') as HTMLButtonElement;
    expect(save.disabled).toBe(true);

    type('input-shop-name', 'Kavya Greens');
    fireEvent.change(screen.getByTestId('select-shop-kind'), { target: { value: 'nursery' } });
    type('input-shop-area', 'Lajpat Nagar');
    type('input-shop-whatsapp', '12345');
    expect(save.disabled).toBe(true);

    fireEvent.click(screen.getByTestId('check-shop-visible'));
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    expect(await screen.findByText(/10-digit Indian mobile/)).toBeTruthy();
    expect(await core.store.get(paths.seller(UID))).toBeNull();

    type('input-shop-whatsapp', '+91 98765 43210');
    fireEvent.click(save);
    await screen.findByTestId('tab-listings');
    const seller = await core.store.get<Seller>(paths.seller(UID));
    expect(seller).toMatchObject({ name: 'Kavya Greens', kind: 'nursery', cityId: 'delhi', area: 'Lajpat Nagar', contact: { whatsapp: '+919876543210' } });
    expect((await core.store.get<Profile>(paths.user(UID)))?.isSeller).toBe(true);
  });

  it('a city is picked from the search results', async () => {
    const core = await makeCore();
    render(
      <Wrap core={core}>
        <MyShopScreen />
      </Wrap>,
    );
    fireEvent.click(await screen.findByTestId('act-start-selling'));
    type('input-shop-city', 'Gurug');
    fireEvent.click(await screen.findByTestId('pick-city-gurugram'));
    expect((screen.getByTestId('input-shop-city') as HTMLInputElement).value).toBe('Gurugram');
    expect(screen.queryByTestId('pick-city-gurugram')).toBeNull();
  });
});

describe('Listings', () => {
  it('adds a listing in paise, pauses, resumes and deletes it', async () => {
    const core = await makeCore();
    await core.store.set(paths.seller(UID), SELLER);
    render(
      <Wrap core={core}>
        <MyShopScreen />
      </Wrap>,
    );
    expect(await screen.findByTestId('listings-empty')).toBeTruthy();
    fireEvent.click(screen.getByTestId('act-add-listing'));
    fireEvent.click(await screen.findByTestId('act-save-listing'));
    expect(await screen.findByText(/Give it a title/)).toBeTruthy();

    type('input-listing-title', 'Curry leaf sapling');
    fireEvent.change(screen.getByTestId('select-listing-category'), { target: { value: 'plant' } });
    type('input-listing-price', 'Rs 120.50');
    type('input-listing-unit', 'per plant');
    fireEvent.click(screen.getByTestId('act-save-listing'));

    await waitFor(() => expect(screen.queryByTestId('listing-sheet')).toBeNull());
    const rows = await core.store.list<Listing>(paths.listings);
    expect(rows).toHaveLength(1);
    const l = rows[0]!;
    expect(l).toMatchObject({ title: 'Curry leaf sapling', pricePaise: 12050, sellerName: 'Kavya Greens', cityId: 'delhi', status: 'active', hidden: false });
    const card = await screen.findByTestId(`listing-${l.id}`);
    expect(within(card).getByText('Rs 120.50')).toBeTruthy();

    fireEvent.click(within(card).getByTestId('act-pause-listing'));
    await within(card).findByTestId('act-resume-listing');
    expect((await core.store.get<Listing>(`${paths.listings}/${l.id}`))?.status).toBe('paused');
    expect(within(card).getByText('Paused')).toBeTruthy();

    fireEvent.click(within(card).getByTestId('act-resume-listing'));
    await within(card).findByTestId('act-pause-listing');
    expect((await core.store.get<Listing>(`${paths.listings}/${l.id}`))?.status).toBe('active');

    fireEvent.click(within(card).getByTestId('act-delete-listing'));
    fireEvent.click(await screen.findByTestId('act-confirm'));
    await screen.findByTestId('listings-empty');
    expect(await core.store.get(`${paths.listings}/${l.id}`)).toBeNull();
  });

  it('marks a listing the admin hid', async () => {
    const core = await makeCore();
    await core.store.set(paths.seller(UID), SELLER);
    const l: Listing = { id: 'L9', seller: UID, sellerName: SELLER.name, title: 'Neem khali 1 kg', category: 'fertiliser', pricePaise: 9000, unit: 'per kg', cityId: 'delhi', fulfil: 'both', note: '', status: 'active', hidden: true, createdAt: NOW, updatedAt: NOW };
    await core.store.put(paths.listings, l);
    render(
      <Wrap core={core}>
        <MyShopScreen />
      </Wrap>,
    );
    const card = await screen.findByTestId('listing-L9');
    expect(within(card).getByText('Hidden by the admin')).toBeTruthy();
    expect(within(card).getByTestId('act-pause-listing')).toBeTruthy();
    expect(within(card).getByTestId('act-delete-listing')).toBeTruthy();
  });
});

describe('Enquiries', () => {
  it('lists enquiries newest first with the buyer, the listing and the referrer', async () => {
    const core = await makeCore();
    await core.store.set(paths.seller(UID), SELLER);
    const l: Listing = { id: 'L1', seller: UID, sellerName: SELLER.name, title: 'Tulsi in a 6 inch pot', category: 'plant', pricePaise: 12000, unit: 'per plant', cityId: 'delhi', fulfil: 'pickup', note: '', status: 'active', hidden: false, createdAt: NOW, updatedAt: NOW };
    await core.store.put(paths.listings, l);
    const post: Post = { id: 'p1', by: 'r1', byName: 'Meera Pillai', text: 'Got mine here', plantIds: [], hidden: false, createdAt: NOW };
    await core.store.put(paths.posts, post);
    const enq = (id: string, at: number, buyerName: string, ref?: Enquiry['ref']): Enquiry => ({ id, listingId: 'L1', seller: UID, buyer: `b-${id}`, buyerName, at, ...(ref ? { ref } : {}) });
    await core.store.put(paths.enquiries, enq('e1', NOW - 3000, 'Arjun Nair'));
    await core.store.put(paths.enquiries, enq('e2', NOW - 1000, 'Divya Menon', { postId: 'p1', by: 'r1' }));
    await core.store.put(paths.enquiries, enq('e3', NOW - 2000, 'Farhan Ali', { postId: 'gone', by: 'r2' }));
    await core.store.put(paths.enquiries, { ...enq('x1', NOW, 'Someone Else'), seller: 'other-seller' });

    render(
      <Wrap core={core}>
        <MyShopScreen />
      </Wrap>,
    );
    fireEvent.click(await screen.findByTestId('tab-enquiries'));
    const panel = await screen.findByTestId('panel-enquiries');
    await waitFor(() => expect(within(panel).getByText('via Meera Pillai')).toBeTruthy());
    const cards = within(panel).getAllByTestId(/^enquiry-/);
    expect(cards.map((c) => c.getAttribute('data-testid'))).toEqual(['enquiry-e2', 'enquiry-e3', 'enquiry-e1']);
    expect(within(cards[0]!).getByText('Divya Menon')).toBeTruthy();
    expect(within(cards[0]!).getByText('About Tulsi in a 6 inch pot')).toBeTruthy();
    expect(within(cards[1]!).getByText('via a post')).toBeTruthy();
    expect(within(cards[2]!).queryByText(/^via /)).toBeNull();
  });
});

describe('Profile', () => {
  it('renaming the shop updates the seller, then its listings', async () => {
    const core = await makeCore();
    await core.store.set(paths.seller(UID), SELLER);
    const l: Listing = { id: 'L1', seller: UID, sellerName: SELLER.name, title: 'Snake plant', category: 'plant', pricePaise: 25000, unit: 'each', cityId: 'delhi', fulfil: 'pickup', note: '', status: 'active', hidden: false, createdAt: NOW, updatedAt: NOW };
    await core.store.put(paths.listings, l);
    render(
      <Wrap core={core}>
        <MyShopScreen />
      </Wrap>,
    );
    fireEvent.click(await screen.findByTestId('tab-profile'));
    expect((screen.getByTestId('check-shop-visible') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByTestId('input-shop-whatsapp') as HTMLInputElement).value).toBe('9876543210');
    type('input-shop-name', 'Kavya Plant House');
    fireEvent.click(screen.getByTestId('act-save-shop'));
    await waitFor(async () => expect((await core.store.get<Listing>(`${paths.listings}/L1`))?.sellerName).toBe('Kavya Plant House'));
    expect((await core.store.get<Seller>(paths.seller(UID)))?.createdAt).toBe(NOW);
  });
});
