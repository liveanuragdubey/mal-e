// s62 (R-56): the listing form's photo picker asks for the square its small picture shows and hands it
// to Photos.save; changeListingThumb cuts a new small picture and changes only thumb and updatedAt.
// Made-up people only.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { paths } from '../../data/core/paths';
import { createLocalServices, ServicesProvider, type CoreServices } from '../../data/core/services';
import type { Listing, Profile, Seller } from '../../domain/types';
import { ToastProvider } from '../../ui';
import { changeListingThumb } from './actions';
import { ListingSheet } from './ListingSheet';

const UID = 'u-sq-seller';
const NOW = 1_765_700_000_000;
const SELLER: Seller = { uid: UID, name: 'Noor Pots', kind: 'shop', cityId: 'pune', area: 'Baner', contact: { whatsapp: '+919812345678' }, about: '', createdAt: NOW };

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function makeCore(): Promise<CoreServices> {
  const core = createLocalServices({ user: { uid: UID, displayName: 'Noor Test' }, clock: { now: () => NOW } });
  const profile: Profile = { uid: UID, displayName: 'Noor Test', city: null, consentAt: NOW, analyticsOn: false, isSeller: true, createdAt: NOW };
  await core.store.set(paths.user(UID), profile);
  await core.store.set(paths.seller(UID), SELLER);
  return core;
}

describe('the listing form asks for the square (s62)', () => {
  it('a picked photo opens the chooser, and Save hands the square to Photos.save', async () => {
    const core = await makeCore();
    const save = vi.spyOn(core.photos, 'save').mockResolvedValue({ photoId: `${UID}_0`, thumb: 'data:image/jpeg;base64,AAAA' });
    render(
      <MemoryRouter>
        <ServicesProvider core={core}>
          <ToastProvider>
            <ListingSheet open seller={SELLER} listing={null} onClose={() => {}} />
          </ToastProvider>
        </ServicesProvider>
      </MemoryRouter>,
    );
    fireEvent.change(await screen.findByTestId('input-listing-title'), { target: { value: 'Jade in a clay pot' } });
    fireEvent.change(screen.getByTestId('select-listing-category'), { target: { value: 'plant' } });
    fireEvent.change(screen.getByTestId('input-listing-price'), { target: { value: '450' } });
    fireEvent.change(screen.getByTestId('input-listing-unit'), { target: { value: 'per plant' } });
    fireEvent.change(screen.getByTestId('input-library-listing-photo'), { target: { files: [new File(['x'], 'jade.jpg', { type: 'image/jpeg' })] } });
    await screen.findByTestId('sheet-square');
    fireEvent.keyDown(screen.getByTestId('square-frame'), { key: 'ArrowDown' }); // a full square cannot move: it stays inside
    fireEvent.click(screen.getByTestId('act-use-square'));
    expect(screen.queryByTestId('sheet-square')).toBeNull();
    fireEvent.click(screen.getByTestId('act-save-listing'));
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]!.slice(1)).toEqual(['listing', 'members', { x: 0, y: 0, size: 1 }]);
    const [saved] = await core.store.list<Listing>(paths.listings);
    expect(saved?.photoId).toBe(`${UID}_0`);
  });
});

describe('changeListingThumb (s62)', () => {
  it('cuts the new small picture from the stored photo and patches only thumb and updatedAt', async () => {
    const core = await makeCore();
    const l: Listing = { id: 'L1', seller: UID, sellerName: SELLER.name, title: 'Jade', category: 'plant', pricePaise: 45000, unit: 'per plant', cityId: 'pune', fulfil: 'pickup', note: '', status: 'active', hidden: false, photoId: `${UID}_3`, thumb: 'data:image/jpeg;base64,T0xE', createdAt: 1, updatedAt: 1 };
    await core.store.put(paths.listings, l);
    const rethumb = vi.fn(async () => 'data:image/jpeg;base64,TkVX');
    const services = { store: core.store, uid: UID, clock: { now: () => NOW }, photos: { ...core.photos, rethumb } };
    const thumb = await changeListingThumb(services, l, { x: 0, y: 0.5, size: 1 });
    expect(thumb).toBe('data:image/jpeg;base64,TkVX');
    expect(rethumb).toHaveBeenCalledWith(`${UID}_3`, { x: 0, y: 0.5, size: 1 });
    expect(await core.store.get<Listing>(`${paths.listings}/L1`)).toEqual({ ...l, thumb: 'data:image/jpeg;base64,TkVX', updatedAt: NOW });
  });

  it('refuses a listing with no photo, and writes nothing', async () => {
    const core = await makeCore();
    const patch = vi.spyOn(core.store, 'patch');
    const services = { store: core.store, uid: UID, clock: { now: () => NOW }, photos: core.photos };
    await expect(changeListingThumb(services, { id: 'L2' }, { x: 0, y: 0, size: 1 })).rejects.toThrow();
    expect(patch).not.toHaveBeenCalled();
  });
});
