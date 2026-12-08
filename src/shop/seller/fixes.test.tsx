// s51: prices parse honestly (requirements-5, data-2) and a seller can stop selling (harm-3).
// Made-up people only.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { paths } from '../../data/core/paths';
import { createLocalStore, type RefuseFn } from '../../data/core/localStore';
import { createLocalServices, ServicesProvider, type CoreServices } from '../../data/core/services';
import type { City, Listing, PlantEntry, Profile, Seller } from '../../domain/types';
import { ToastProvider } from '../../ui';
import { stopSelling } from './actions';
import { ListingSheet } from './ListingSheet';
import { buildListing, checkListing, emptyListingDraft, parsePaise, PRICE_ERROR, priceHint, type ListingDraft } from './docs';
import { MyShopScreen, STOP_BODY, STOP_TITLE, STOPPED } from './MyShopScreen';

const UID = 'u-shop-9';
const OTHER = 'u-shop-other';
const NOW = 1_765_022_400_000;
const PUNE: City = { id: 'pune', name: 'Pune', state: 'Maharashtra', lat: 18.52, lng: 73.86, zone: 'deccan' };

const draft = (price: string): ListingDraft => ({ ...emptyListingDraft(), title: 'Tulsi in a 6 inch pot', category: 'plant', price, unit: 'per plant' });

describe('prices: one number, read whole', () => {
  it.each(['120-150', '2 for 100', '12.3.4', '120 150', '1,2', '12,00', '0.333', '.50', 'Rs', '', '0', '0.00', 'free', '-120', '120 - 150', '₹120/150'])(
    'checkListing gives the price error for %j',
    (price) => {
      expect(parsePaise(price)).toBe(0);
      expect(checkListing(draft(price)).price).toBe(PRICE_ERROR);
      expect(priceHint(price)).toBeUndefined();
    },
  );

  it.each([
    ['Rs 1,200', 120000],
    ['120.50', 12050],
    ['120', 12000],
    ['Rs. 99.5', 9950],
    ['₹ 450', 45000],
    ['rs120', 12000],
    ['INR 75', 7500],
    ['1,20,000', 12000000],
    ['120,000', 12000000],
    ['  250/-  ', 25000],
    ['0.50', 50],
  ])('%j is stored as %i paise', (price, paise) => {
    expect(parsePaise(price)).toBe(paise);
    expect(checkListing(draft(price)).price).toBeUndefined();
  });

  it('buildListing stores the price it read', () => {
    const seller: Seller = { uid: UID, name: 'Noor Pots', kind: 'shop', cityId: 'pune', area: 'Baner', contact: { phone: '+919812345678' }, about: '', createdAt: NOW };
    expect(buildListing({ id: 'L1', seller, draft: draft('Rs 1,200'), now: NOW }).pricePaise).toBe(120000);
    expect(buildListing({ id: 'L2', seller, draft: draft('120.50'), now: NOW }).pricePaise).toBe(12050);
    expect(() => buildListing({ id: 'L3', seller, draft: draft('120-150'), now: NOW })).toThrow(PRICE_ERROR);
  });

  it('the hint under the price field shows the price understood, before saving', () => {
    expect(priceHint('120.50')).toBe('Buyers see Rs 120.50');
    expect(priceHint('Rs 1,200')).toBe('Buyers see Rs 1,200');
    expect(priceHint('1,20,000')).toBe('Buyers see Rs 1,20,000');
  });
});

// The form half of check 4 needs one line in ListingSheet.tsx (owned by s49): the Price field's
// `hint={priceHint(d.price)}`. It is asked for in .vibe/status/s51-fix-shop-referrals.md; once it is
// applied, turn `it.skip` into `it` below.
describe('the listing form shows the understood price before saving', () => {
  it('typing a price shows "Buyers see Rs ..." under the field; a range shows the error on save', async () => {
    const core = await makeCore();
    render(
      <Wrap core={core}>
        <ListingSheet open seller={SELLER} listing={null} onClose={() => {}} />
      </Wrap>,
    );
    const price = await screen.findByTestId('input-listing-price');
    fireEvent.change(price, { target: { value: '120.50' } });
    expect(screen.getByText('Buyers see Rs 120.50')).toBeTruthy();
    fireEvent.change(price, { target: { value: 'Rs 1,200' } });
    expect(screen.getByText('Buyers see Rs 1,200')).toBeTruthy();
    fireEvent.change(price, { target: { value: '120-150' } });
    expect(screen.queryByText(/^Buyers see/)).toBeNull();
    fireEvent.change(screen.getByTestId('input-listing-title'), { target: { value: 'Clay pot' } });
    fireEvent.submit(price.closest('form')!);
    expect(await screen.findByText(PRICE_ERROR)).toBeTruthy();
    expect(await core.store.list(paths.listings)).toHaveLength(4); // nothing new saved
  });
});

// ---------- Stop selling ----------

const SELLER: Seller = {
  uid: UID,
  name: 'Noor Pots',
  kind: 'shop',
  cityId: 'pune',
  area: 'Baner',
  contact: { whatsapp: '+919812345678' },
  about: 'Clay pots.',
  createdAt: NOW,
};

function listing(id: string, seller: string, over: Partial<Listing> = {}): Listing {
  return {
    id,
    seller,
    sellerName: seller === UID ? SELLER.name : 'Other Nursery',
    title: 'Clay pot',
    category: 'pot',
    pricePaise: 15000,
    unit: 'each',
    cityId: 'pune',
    fulfil: 'pickup',
    note: '',
    status: 'active',
    hidden: false,
    createdAt: NOW,
    updatedAt: NOW,
    ...over,
  };
}

const photoDoc = (id: string, owner: string) => ({ id, owner, kind: 'listing', visibility: 'members', bytes: new Uint8Array([1, 2, 3]), w: 10, h: 10, createdAt: NOW });
const plantEntry: PlantEntry = { id: 'pl1', catalogId: 'tulsi', status: 'have', spaceId: null, waterAdjDays: 0, createdAt: NOW, updatedAt: NOW };

/** `refuse` stands in for the rules once the sample data is in. */
async function makeCore(refuse?: RefuseFn): Promise<CoreServices> {
  let armed = false;
  const store = createLocalStore({ persist: false, refuse: (op, path, doc) => armed && !!refuse?.(op, path, doc) });
  const core = createLocalServices({ store, user: { uid: UID, displayName: 'Noor Test' }, clock: { now: () => NOW } });
  const profile: Profile = { uid: UID, displayName: 'Noor Test', city: PUNE, consentAt: NOW, analyticsOn: true, isSeller: true, createdAt: NOW };
  await store.set(paths.user(UID), profile);
  await store.put(`${paths.user(UID)}/plants`, plantEntry);
  await store.set(paths.seller(UID), SELLER);
  await store.set(paths.seller(OTHER), { ...SELLER, uid: OTHER, name: 'Other Nursery' });
  await store.set(paths.photo(`${UID}_0`), photoDoc(`${UID}_0`, UID));
  await store.set(paths.photo(`${UID}_1`), photoDoc(`${UID}_1`, UID));
  await store.set(paths.photo(`${OTHER}_0`), photoDoc(`${OTHER}_0`, OTHER));
  await store.put(paths.listings, listing('mine-1', UID, { photoId: `${UID}_0`, thumb: 'data:image/jpeg;base64,AA' }));
  await store.put(paths.listings, listing('mine-2', UID, { status: 'paused' }));
  await store.put(paths.listings, listing('mine-3', UID, { hidden: true, photoId: `${UID}_1`, thumb: 'data:image/jpeg;base64,AA' }));
  await store.put(paths.listings, listing('theirs-1', OTHER, { photoId: `${OTHER}_0` }));
  armed = true;
  return core;
}

const as = (core: CoreServices) => ({ ...core, uid: UID });

function Wrap({ core, children }: { core: CoreServices; children: ReactNode }) {
  return (
    <MemoryRouter initialEntries={['/my-shop?tab=profile']}>
      <ServicesProvider core={core}>
        <ToastProvider>{children}</ToastProvider>
      </ServicesProvider>
    </MemoryRouter>
  );
}

async function expectShopGone(core: CoreServices) {
  expect(await core.store.get(paths.seller(UID))).toBeNull();
  for (const id of ['mine-1', 'mine-2', 'mine-3']) expect(await core.store.get(`${paths.listings}/${id}`)).toBeNull();
  expect(await core.store.get(paths.photo(`${UID}_0`))).toBeNull();
  expect(await core.store.get(paths.photo(`${UID}_1`))).toBeNull();
  // the profile, the garden and everyone else's shop stay
  expect(await core.store.get<Profile>(paths.user(UID))).toMatchObject({ uid: UID, displayName: 'Noor Test', isSeller: false });
  expect(await core.store.get(`${paths.user(UID)}/plants/pl1`)).toEqual(plantEntry);
  expect(await core.store.get(paths.seller(OTHER))).not.toBeNull();
  expect(await core.store.get(`${paths.listings}/theirs-1`)).not.toBeNull();
  expect(await core.store.get(paths.photo(`${OTHER}_0`))).not.toBeNull();
}

afterEach(() => cleanup());

describe('stopSelling', () => {
  it('removes every listing (hidden ones too) before its photo, then the seller, then isSeller', async () => {
    const core = await makeCore();
    const order: string[] = [];
    const remove = core.store.remove.bind(core.store);
    vi.spyOn(core.store, 'remove').mockImplementation(async (p, o) => {
      order.push(p);
      return remove(p, o);
    });
    const res = await stopSelling(as(core));
    expect(res).toEqual({ listings: 3, photosLeft: 0 });
    await expectShopGone(core);
    expect(order.indexOf(`${paths.listings}/mine-1`)).toBeLessThan(order.indexOf(paths.photo(`${UID}_0`)));
    expect(order.indexOf(`${paths.listings}/mine-3`)).toBeLessThan(order.indexOf(paths.photo(`${UID}_1`)));
    expect(order[order.length - 1]).toBe(paths.seller(UID));
  });

  it('keeps the seller document while a listing could not be removed', async () => {
    const core = await makeCore((op, path) => op === 'write' && path === `${paths.listings}/mine-2`);
    await expect(stopSelling(as(core))).rejects.toMatchObject({ code: 'permission-denied' });
    expect(await core.store.get(paths.seller(UID))).not.toBeNull();
    expect((await core.store.get<Profile>(paths.user(UID)))?.isSeller).toBe(true);
  });

  it('a photo that could not be removed is counted, and the shop still goes', async () => {
    const core = await makeCore((op, path) => op === 'write' && path === paths.photo(`${UID}_1`));
    expect(await stopSelling(as(core))).toEqual({ listings: 3, photosLeft: 1 });
    expect(await core.store.get(paths.seller(UID))).toBeNull();
    expect(await core.store.get(`${paths.listings}/mine-3`)).toBeNull();
  });
});

describe('My shop: Stop selling', () => {
  it('asks first; Cancel changes nothing', async () => {
    const core = await makeCore();
    render(
      <Wrap core={core}>
        <MyShopScreen />
      </Wrap>,
    );
    fireEvent.click(await screen.findByTestId('act-stop-selling'));
    const dialog = screen.getByTestId('confirm-dialog');
    expect(within(dialog).getByText(STOP_TITLE)).toBeTruthy();
    expect(within(dialog).getByText(STOP_BODY)).toBeTruthy();
    fireEvent.click(within(dialog).getByTestId('act-cancel-confirm'));
    expect(screen.queryByTestId('confirm-dialog')).toBeNull();
    expect(await core.store.get(paths.seller(UID))).not.toBeNull();
    expect(await core.store.get(`${paths.listings}/mine-1`)).not.toBeNull();
  });

  it('after the confirm, the seller document, the listings and their photos go; the profile and garden stay', async () => {
    const core = await makeCore();
    render(
      <Wrap core={core}>
        <MyShopScreen />
      </Wrap>,
    );
    fireEvent.click(await screen.findByTestId('act-stop-selling'));
    fireEvent.click(within(screen.getByTestId('confirm-dialog')).getByTestId('act-confirm'));
    expect((await screen.findByTestId('toast')).textContent).toBe(STOPPED);
    await expectShopGone(core);
    // My shop goes back to its intro, so they can start again
    await screen.findByTestId('shop-intro');
    expect(screen.getByTestId('act-start-selling')).toBeTruthy();
  });

  it('a failure says so and leaves the shop up', async () => {
    const core = await makeCore((op, path) => op === 'write' && path === `${paths.listings}/mine-1`);
    render(
      <Wrap core={core}>
        <MyShopScreen />
      </Wrap>,
    );
    fireEvent.click(await screen.findByTestId('act-stop-selling'));
    fireEvent.click(within(screen.getByTestId('confirm-dialog')).getByTestId('act-confirm'));
    expect((await screen.findByRole('alert')).textContent).toBe('Could not stop selling. Check the connection and try again.');
    await waitFor(() => expect((screen.getByTestId('act-stop-selling') as HTMLButtonElement).disabled).toBe(false));
    expect(await core.store.get(paths.seller(UID))).not.toBeNull();
  });
});
