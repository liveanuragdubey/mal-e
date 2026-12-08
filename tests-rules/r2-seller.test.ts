// s26 (My shop): the documents the screen writes, built by the same functions it calls
// (src/shop/seller/docs.ts), checked against firestore.rules. The seller (asha) is a member and
// succeeds; meher is signed in with no members document and is refused every write.
// s51 (Stop selling): the owner deletes their listings, the listing photos and sellers/{uid}, and sets
// isSeller false with sellerOffFlag; another member, a non-member and a signed-out caller may not.
import { describe, expect, it } from 'vitest';
import {
  buildListing,
  buildSeller,
  emptyListingDraft,
  emptySellerDraft,
  followSellerPatch,
  listingEditPatch,
  photoPatch,
  sellerFlag,
  sellerOffFlag,
  statusPatch,
  type ListingDraft,
  type SellerDraft,
} from '../src/shop/seller/docs';
import type { Seller } from '../src/domain/types';
import { assertFails, assertSucceeds, del, fs, patch, photo, plant, profile, set, T, useRulesSuite } from './helpers';

const draft = (over: Partial<SellerDraft> = {}): SellerDraft => ({
  ...emptySellerDraft('pune'),
  name: 'Asha Herb Corner',
  kind: 'nursery',
  area: 'Kothrud',
  whatsapp: '98765 43210',
  agreed: true,
  ...over,
});
const listingDraft = (over: Partial<ListingDraft> = {}): ListingDraft => ({
  ...emptyListingDraft(),
  title: 'Tulsi in a 6 inch pot',
  category: 'plant',
  price: 'Rs 120.50',
  unit: 'per plant',
  ...over,
});

/** store.patch deletes a field set to undefined; the Firestore adapter sends deleteField(). */
const forFirestore = (p: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v === undefined ? fs.deleteField() : v]));

const ASHA: Seller = buildSeller('asha', draft(), T);
const MEHER: Seller = buildSeller('meher', draft({ name: 'Meher Pots' }), T);

const s = useRulesSuite(() => ({
  'users/asha': profile('asha'),
  'users/meher': { ...profile('asha'), uid: 'meher', displayName: 'Meher Das' },
}));

describe('r2 seller: sellers/{uid}', () => {
  it('a member writes their own seller profile from buildSeller; a later save keeps createdAt', async () => {
    await assertSucceeds(set(s.db('asha'), 'sellers/asha', ASHA));
    const again = buildSeller('asha', draft({ about: 'Herbs and pots.', phone: '087654 32109' }), ASHA.createdAt);
    await assertSucceeds(set(s.db('asha'), 'sellers/asha', again));
    expect(await s.peek('sellers/asha')).toMatchObject({ contact: { whatsapp: '+919876543210', phone: '+918765432109' } });
  });

  it('a signed-in non-member is refused', async () => {
    await assertFails(set(s.db('meher'), 'sellers/meher', MEHER));
  });
});

describe('r2 seller: isSeller on the profile', () => {
  it('the member sets isSeller with sellerFlag; the non-member cannot', async () => {
    await assertSucceeds(patch(s.db('asha'), 'users/asha', sellerFlag()));
    expect((await s.peek('users/asha'))?.isSeller).toBe(true);
    await assertFails(patch(s.db('meher'), 'users/meher', sellerFlag()));
  });
});

describe('r2 seller: listings', () => {
  it('create, edit, pause, resume, photo and delete by the seller', async () => {
    await s.seed({ 'sellers/asha': ASHA });
    const db = s.db('asha');
    const l = buildListing({ id: 'L1', seller: ASHA, draft: listingDraft({ catalogId: 'tulsi', rewardText: 'Rs 20 off your next order' }), now: T, photo: { photoId: 'asha_0', thumb: 'data:image/jpeg;base64,AA' } });
    await assertSucceeds(set(db, 'listings/L1', l));
    expect((await s.peek('listings/L1'))?.pricePaise).toBe(12050);

    await assertSucceeds(patch(db, 'listings/L1', forFirestore(listingEditPatch(ASHA, listingDraft({ price: '150', catalogId: null }), T + 1))));
    expect(await s.peek('listings/L1')).not.toHaveProperty('catalogId');

    await assertSucceeds(patch(db, 'listings/L1', statusPatch('paused', T + 2)));
    expect((await s.peek('listings/L1'))?.status).toBe('paused');
    await assertSucceeds(patch(db, 'listings/L1', statusPatch('active', T + 3)));
    expect((await s.peek('listings/L1'))?.status).toBe('active');

    await assertSucceeds(patch(db, 'listings/L1', forFirestore(photoPatch(null, T + 4))));
    await assertSucceeds(del(db, 'listings/L1'));
    expect(await s.peek('listings/L1')).toBeNull();
  });

  it('a listing without photo or optional keys is accepted', async () => {
    await s.seed({ 'sellers/asha': ASHA });
    await assertSucceeds(set(s.db('asha'), 'listings/L2', buildListing({ id: 'L2', seller: ASHA, draft: listingDraft(), now: T })));
  });

  it('after a rename the seller document goes first, then followSellerPatch brings the listing in line', async () => {
    await s.seed({ 'sellers/asha': ASHA, 'listings/L1': buildListing({ id: 'L1', seller: ASHA, draft: listingDraft(), now: T }) });
    const db = s.db('asha');
    const renamed = buildSeller('asha', draft({ name: 'Asha Plant House', cityId: 'mumbai' }), ASHA.createdAt);
    await assertSucceeds(set(db, 'sellers/asha', renamed));
    const p = followSellerPatch({ sellerName: ASHA.name, cityId: ASHA.cityId }, renamed, T + 5);
    expect(p).not.toBeNull();
    await assertSucceeds(patch(db, 'listings/L1', p!));
  });

  it('a signed-in non-member is refused create, pause, resume and delete', async () => {
    await s.seed({ 'sellers/asha': ASHA, 'sellers/meher': MEHER, 'listings/L1': buildListing({ id: 'L1', seller: ASHA, draft: listingDraft(), now: T }) });
    const db = s.db('meher');
    await assertFails(set(db, 'listings/M1', buildListing({ id: 'M1', seller: MEHER, draft: listingDraft(), now: T })));
    await assertFails(patch(db, 'listings/L1', statusPatch('paused', T + 1)));
    await assertFails(patch(db, 'listings/L1', statusPatch('active', T + 2)));
    await assertFails(del(db, 'listings/L1'));
    expect((await s.peek('listings/L1'))?.status).toBe('active');
  });
});

describe('r2 seller: Stop selling (s51)', () => {
  const shop = () => ({
    'sellers/asha': ASHA,
    'users/asha/plants/p1': plant('p1'),
    'photos/asha_0': photo('asha_0', 'asha', { kind: 'listing', visibility: 'members' }),
    'listings/L1': buildListing({ id: 'L1', seller: ASHA, draft: listingDraft(), now: T, photo: { photoId: 'asha_0', thumb: 'data:image/jpeg;base64,AA' } }),
    'listings/L2': { ...buildListing({ id: 'L2', seller: ASHA, draft: listingDraft(), now: T }), hidden: true },
  });

  it('the owner deletes each listing, its photo, then the seller profile, and turns isSeller off; the garden stays', async () => {
    await s.seed(shop());
    await assertSucceeds(patch(s.db('asha'), 'users/asha', sellerFlag()));
    const db = s.db('asha');
    await assertSucceeds(del(db, 'listings/L1'));
    await assertSucceeds(del(db, 'photos/asha_0'));
    await assertSucceeds(del(db, 'listings/L2'));
    await assertSucceeds(del(db, 'sellers/asha'));
    await assertSucceeds(patch(db, 'users/asha', sellerOffFlag()));
    expect(await s.peek('sellers/asha')).toBeNull();
    expect(await s.peek('listings/L1')).toBeNull();
    expect(await s.peek('listings/L2')).toBeNull();
    expect(await s.peek('photos/asha_0')).toBeNull();
    expect((await s.peek('users/asha'))?.isSeller).toBe(false);
    expect(await s.peek('users/asha/plants/p1')).not.toBeNull();
  });

  it('another member, a non-member and a signed-out caller cannot delete the seller profile, a listing or its photo', async () => {
    await s.seed(shop());
    for (const db of [s.db('kabir'), s.db('meher'), s.anon()]) {
      await assertFails(del(db, 'sellers/asha'));
      await assertFails(del(db, 'listings/L1'));
      await assertFails(del(db, 'listings/L2'));
      await assertFails(del(db, 'photos/asha_0'));
      await assertFails(patch(db, 'users/asha', sellerOffFlag()));
    }
    expect(await s.peek('sellers/asha')).not.toBeNull();
    expect(await s.peek('listings/L1')).not.toBeNull();
    expect(await s.peek('listings/L2')).not.toBeNull();
    expect(await s.peek('photos/asha_0')).not.toBeNull();
  });
});
