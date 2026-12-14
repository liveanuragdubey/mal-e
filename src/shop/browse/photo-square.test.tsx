// s62 (R-56): a listing's photo is shown whole, a tap opens the viewer, and the seller may change the
// square its small picture shows from there. Made-up people only.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { paths } from '../../data/core/paths';
import type { Listing } from '../../domain/types';
import { SQUARE_CHANGED } from '../../ui';
import { ListingScreen } from './ListingScreen';
import { ShopScreen } from './ShopScreen';
import { Harness, listing, makeShop, routes } from './testkit';

const OLD = 'data:image/jpeg;base64,T0xE';
const FULL = 'data:image/jpeg;base64,RlVMTA==';
const NEW = 'data:image/jpeg;base64,TkVX';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function shopWith(uid: string) {
  const core = await makeShop({ uid, listings: [listing('l1', { title: 'Jade in a hands pot', photoId: 'seller-1_0', thumb: OLD })] });
  vi.spyOn(core.photos, 'url').mockResolvedValue(FULL);
  const rethumb = vi.fn(async () => NEW);
  core.photos.rethumb = rethumb;
  render(<Harness core={core} at="/shop/l1">{routes(<ShopScreen />, <ListingScreen />)}</Harness>);
  return { core, rethumb };
}

describe('the listing page shows the photo whole (s62)', () => {
  it('the full photo replaces the small one in a box of its own shape, and a tap opens the viewer', async () => {
    await shopWith('buyer-1');
    await waitFor(() => expect(screen.getByTestId('listing-photo').getAttribute('src')).toBe(FULL));
    const box = screen.getByTestId('act-open-listing-photo');
    expect(box.classList.contains('photo-whole')).toBe(true);
    expect(box.closest('.shop-photo')).toBeNull(); // the old 4:3 cropping box is gone
    fireEvent.click(box);
    expect((await screen.findByTestId('photo-viewer-img')).getAttribute('src')).toBe(FULL);
    // A buyer cannot change the seller's small picture.
    expect(screen.queryByTestId('act-change-square')).toBeNull();
    fireEvent.click(screen.getByTestId('act-close-photo'));
    await waitFor(() => expect(screen.queryByTestId('photo-viewer')).toBeNull());
  });

  it("the seller's own listing offers Change the small picture, which saves a new thumb on the listing", async () => {
    const { core, rethumb } = await shopWith('seller-1');
    fireEvent.click(await screen.findByTestId('act-open-listing-photo'));
    await screen.findByTestId('photo-viewer-img');
    fireEvent.click(screen.getByTestId('act-change-square'));
    await screen.findByTestId('sheet-square');
    fireEvent.click(screen.getByTestId('act-use-square'));
    expect(await screen.findByText(SQUARE_CHANGED)).toBeTruthy();
    expect(rethumb).toHaveBeenCalledWith('seller-1_0', expect.objectContaining({ size: 1 }));
    const saved = await core.store.get<Listing>(`${paths.listings}/l1`);
    expect(saved?.thumb).toBe(NEW);
    expect(saved?.photoId).toBe('seller-1_0');
    expect(screen.queryByTestId('sheet-square')).toBeNull();
  });

  it('a listing with no photo keeps its plant stand-in and nothing to open', async () => {
    const core = await makeShop({ listings: [listing('l2')] });
    render(<Harness core={core} at="/shop/l2">{routes(<ShopScreen />, <ListingScreen />)}</Harness>);
    await screen.findByTestId('listing-price');
    expect(screen.queryByTestId('act-open-listing-photo')).toBeNull();
    expect(document.querySelector('.shop-photo')).not.toBeNull();
  });
});
