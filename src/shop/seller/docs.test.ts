// The documents My shop writes and the order of its writes. Made-up people only.
import { describe, expect, it } from 'vitest';
import { paths } from '../../data/core/paths';
import { createLocalStore } from '../../data/core/localStore';
import type { Photos, Store } from '../../data/core/store';
import type { Enquiry, Listing, Post, Profile, Seller } from '../../domain/types';
import {
  addListing,
  changeListingPhoto,
  deleteListing,
  enquiryRows,
  listingPath,
  myListingsQuery,
  referrerNames,
  saveSellerProfile,
  setListingStatus,
  startSelling,
  type SellerPhotoServices,
} from './actions';
import {
  buildListing,
  buildSeller,
  checkListing,
  checkSeller,
  emptyListingDraft,
  emptySellerDraft,
  listingEditPatch,
  normaliseMobile,
  parsePaise,
  type ListingDraft,
  type SellerDraft,
} from './docs';

const UID = 'u-seller-1';
const NOW = 1_765_022_400_000;

const goodSeller = (over: Partial<SellerDraft> = {}): SellerDraft => ({
  ...emptySellerDraft('pune'),
  name: 'Kavya Greens',
  kind: 'nursery',
  area: 'Kothrud',
  whatsapp: '98765 43210',
  agreed: true,
  ...over,
});
const goodListing = (over: Partial<ListingDraft> = {}): ListingDraft => ({
  ...emptyListingDraft(),
  title: 'Tulsi in a 6 inch pot',
  category: 'plant',
  price: 'Rs 120.50',
  unit: 'per plant',
  ...over,
});

const SELLER_KEYS = ['uid', 'name', 'kind', 'cityId', 'area', 'contact', 'about', 'createdAt'];
const LISTING_KEYS = ['id', 'seller', 'sellerName', 'title', 'category', 'pricePaise', 'unit', 'catalogId', 'photoId', 'thumb', 'cityId', 'fulfil', 'note', 'rewardText', 'status', 'hidden', 'createdAt', 'updatedAt'];

type Log = string[];

function fakePhotos(log: Log): Photos {
  let n = 0;
  return {
    async save() {
      const photoId = `${UID}_${n++}`;
      log.push(`photo.save ${photoId}`);
      return { photoId, thumb: 'data:image/jpeg;base64,AA' };
    },
    async url(id) {
      return `blob:${id}`;
    },
    async remove(id) {
      log.push(`photo.remove ${id}`);
    },
    async forVision() {
      return { mediaType: 'image/jpeg', data: '' };
    },
  };
}

function logged(store: Store, log: Log): Store {
  return {
    ...store,
    get: store.get.bind(store),
    list: store.list.bind(store),
    watch: store.watch.bind(store),
    count: store.count.bind(store),
    listGroup: store.listGroup.bind(store),
    async put(col, doc, opts) {
      log.push(`put ${col}/${doc.id}`);
      return store.put(col, doc, opts);
    },
    async set(path, doc) {
      log.push(`set ${path}`);
      return store.set(path, doc);
    },
    async patch(path, fields) {
      log.push(`patch ${path} ${Object.keys(fields).sort().join(',')}`);
      return store.patch(path, fields);
    },
    async remove(path, opts) {
      log.push(`remove ${path}`);
      return store.remove(path, opts);
    },
  };
}

async function setup(refuse?: (op: 'read' | 'write', path: string) => boolean) {
  const raw = createLocalStore({ persist: false, refuse });
  const log: Log = [];
  const store = logged(raw, log);
  const profile: Profile = { uid: UID, displayName: 'Kavya Test', city: null, consentAt: NOW, analyticsOn: true, isSeller: false, createdAt: NOW };
  await raw.set(paths.user(UID), profile);
  const s: SellerPhotoServices = { store, uid: UID, clock: { now: () => NOW }, photos: fakePhotos(log) };
  return { raw, store, log, s };
}

describe('phone numbers and prices', () => {
  it('accepts a 10-digit Indian mobile typed with spaces, +91, 91 or a leading 0', () => {
    expect(normaliseMobile('98765 43210')).toBe('+919876543210');
    expect(normaliseMobile('+91 98765-43210')).toBe('+919876543210');
    expect(normaliseMobile('919876543210')).toBe('+919876543210');
    expect(normaliseMobile('09876543210')).toBe('+919876543210');
  });

  it('refuses landlines, short numbers and numbers that do not start 6 to 9', () => {
    expect(normaliseMobile('12345 67890')).toBeNull();
    expect(normaliseMobile('98765 4321')).toBeNull();
    expect(normaliseMobile('020 2553 1234')).toBeNull();
    expect(normaliseMobile('')).toBeNull();
  });

  it('"Rs 120.50" is 12050 paise, a whole number', () => {
    expect(parsePaise('Rs 120.50')).toBe(12050);
    expect(Number.isInteger(parsePaise('Rs 120.50'))).toBe(true);
    expect(parsePaise('120')).toBe(12000);
    expect(parsePaise('Rs. 99.5')).toBe(9950);
    expect(parsePaise('1,250')).toBe(125000);
    expect(parsePaise('0.333')).toBe(33);
    expect(parsePaise('0')).toBe(0);
    expect(parsePaise('free')).toBe(0);
  });
});

describe('the seller profile', () => {
  it('needs a name, a kind, a city, an area and one mobile number', () => {
    expect(checkSeller(goodSeller())).toEqual({});
    expect(checkSeller(goodSeller({ name: '  ' }))).toHaveProperty('name');
    expect(checkSeller(goodSeller({ kind: '' }))).toHaveProperty('kind');
    expect(checkSeller(goodSeller({ cityId: '' }))).toHaveProperty('cityId');
    expect(checkSeller(goodSeller({ area: '' }))).toHaveProperty('area');
    expect(checkSeller(goodSeller({ whatsapp: '' }))).toHaveProperty('contact');
    expect(checkSeller(goodSeller({ whatsapp: '12345' }))).toHaveProperty('whatsapp');
    expect(checkSeller(goodSeller({ whatsapp: '', phone: '87654 32109' }))).toEqual({});
  });

  it('cannot be saved until the visibility line is ticked', () => {
    expect(checkSeller(goodSeller({ agreed: false }))).toHaveProperty('agreed');
    expect(() => buildSeller(UID, goodSeller({ agreed: false }), NOW)).toThrow();
  });

  it('builds the document with only the keys the rules allow, numbers as +91 and 10 digits', () => {
    const s = buildSeller(UID, goodSeller({ phone: '087654 32109', about: '  Herbs. ' }), NOW);
    expect(Object.keys(s).sort()).toEqual([...SELLER_KEYS].sort());
    expect(s).toEqual({
      uid: UID,
      name: 'Kavya Greens',
      kind: 'nursery',
      cityId: 'pune',
      area: 'Kothrud',
      contact: { whatsapp: '+919876543210', phone: '+918765432109' },
      about: 'Herbs.',
      createdAt: NOW,
    });
    expect(buildSeller(UID, goodSeller(), NOW).contact).toEqual({ whatsapp: '+919876543210' });
    expect(buildSeller(UID, goodSeller(), NOW).about).toBe('');
  });

  it('Start selling writes sellers/{uid}, then isSeller on the profile', async () => {
    const { raw, log, s } = await setup();
    await startSelling(s, goodSeller());
    expect(log).toEqual([`set ${paths.seller(UID)}`, `patch ${paths.user(UID)} isSeller`]);
    expect((await raw.get<Seller>(paths.seller(UID)))?.name).toBe('Kavya Greens');
    expect((await raw.get<Profile>(paths.user(UID)))?.isSeller).toBe(true);
  });

  it('Start selling refuses an unticked or incomplete form and writes nothing', async () => {
    const { log, s } = await setup();
    await expect(startSelling(s, goodSeller({ agreed: false }))).rejects.toThrow();
    await expect(startSelling(s, goodSeller({ whatsapp: '' }))).rejects.toThrow();
    expect(log).toEqual([]);
  });

  it('renaming saves the seller first, keeps createdAt, then brings each listing in line', async () => {
    const { raw, log, s } = await setup();
    const before = await startSelling(s, goodSeller());
    const l1 = await addListing(s, before, goodListing());
    log.length = 0;
    const later = { ...s, clock: { now: () => NOW + 5000 } };
    const { seller, updated } = await saveSellerProfile(later, before, goodSeller({ name: 'Kavya Plants', cityId: 'mumbai' }));
    expect(seller.createdAt).toBe(NOW);
    expect(updated).toBe(1);
    expect(log).toEqual([`set ${paths.seller(UID)}`, `patch ${listingPath(l1.id)} cityId,sellerName,updatedAt`]);
    const l = await raw.get<Listing>(listingPath(l1.id));
    expect(l?.sellerName).toBe('Kavya Plants');
    expect(l?.cityId).toBe('mumbai');
  });

  it('a save that keeps the name and city touches no listing', async () => {
    const { log, s } = await setup();
    const before = await startSelling(s, goodSeller());
    await addListing(s, before, goodListing());
    log.length = 0;
    await saveSellerProfile(s, before, goodSeller({ about: 'Open 8 to 12.' }));
    expect(log).toEqual([`set ${paths.seller(UID)}`]);
  });
});

describe('listings', () => {
  const seller = buildSeller(UID, goodSeller(), NOW);

  it('needs a title, a category, a unit and a price above zero', () => {
    expect(checkListing(goodListing())).toEqual({});
    expect(checkListing(goodListing({ title: '' }))).toHaveProperty('title');
    expect(checkListing(goodListing({ category: '' }))).toHaveProperty('category');
    expect(checkListing(goodListing({ unit: ' ' }))).toHaveProperty('unit');
    expect(checkListing(goodListing({ price: '0' }))).toHaveProperty('price');
    expect(checkListing(goodListing({ price: '' }))).toHaveProperty('price');
  });

  it('builds a new listing: active, not hidden, whole paise, the seller name and city, no undefined keys', () => {
    const l = buildListing({ id: 'L1', seller, draft: goodListing(), now: NOW });
    expect(l.pricePaise).toBe(12050);
    expect(Number.isInteger(l.pricePaise)).toBe(true);
    expect(l).toMatchObject({ id: 'L1', seller: UID, sellerName: 'Kavya Greens', cityId: 'pune', status: 'active', hidden: false, note: '', createdAt: NOW, updatedAt: NOW });
    for (const k of Object.keys(l)) expect(LISTING_KEYS).toContain(k);
    expect(Object.values(l)).not.toContain(undefined);
    expect('catalogId' in l || 'rewardText' in l || 'photoId' in l).toBe(false);
    const full = buildListing({ id: 'L2', seller, draft: goodListing({ catalogId: 'tulsi', rewardText: 'Rs 20 off' }), now: NOW, photo: { photoId: `${UID}_0`, thumb: 't' } });
    expect(full).toMatchObject({ catalogId: 'tulsi', rewardText: 'Rs 20 off', photoId: `${UID}_0`, thumb: 't' });
  });

  it('an edit never touches seller, hidden or createdAt, and clears a removed plant link', () => {
    const p = listingEditPatch(seller, goodListing({ catalogId: null }), NOW + 1);
    expect(p).not.toHaveProperty('seller');
    expect(p).not.toHaveProperty('hidden');
    expect(p).not.toHaveProperty('createdAt');
    expect(p).toHaveProperty('catalogId', undefined);
    expect(p).toMatchObject({ sellerName: 'Kavya Greens', pricePaise: 12050, updatedAt: NOW + 1 });
  });

  it('a new listing with a photo saves the photo first; a refused listing write removes it again', async () => {
    const { log, s } = await setup((op, path) => op === 'write' && path.startsWith(paths.listings));
    await expect(addListing(s, seller, goodListing(), new Blob(['x']))).rejects.toThrow();
    expect(log).toEqual([`photo.save ${UID}_0`, expect.stringMatching(/^put listings\//), `photo.remove ${UID}_0`]);
  });

  it('a bad draft saves no photo', async () => {
    const { log, s } = await setup();
    await expect(addListing(s, seller, goodListing({ price: '0' }), new Blob(['x']))).rejects.toThrow();
    expect(log).toEqual([]);
  });

  it('Pause and Resume change status', async () => {
    const { raw, s } = await setup();
    const l = await addListing(s, seller, goodListing());
    await setListingStatus(s, l, 'paused');
    expect((await raw.get<Listing>(listingPath(l.id)))?.status).toBe('paused');
    await setListingStatus(s, l, 'active');
    const back = await raw.get<Listing>(listingPath(l.id));
    expect(back?.status).toBe('active');
    expect(back?.hidden).toBe(false);
  });

  it('Delete removes the listing first, then its photo', async () => {
    const { raw, log, s } = await setup();
    const l = await addListing(s, seller, goodListing(), new Blob(['x']));
    log.length = 0;
    expect(await deleteListing(s, l)).toBe(true);
    expect(log).toEqual([`remove ${listingPath(l.id)}`, `photo.remove ${l.photoId}`]);
    expect(await raw.get(listingPath(l.id))).toBeNull();
  });

  it('a changed photo points the listing at the new photo before the old one goes', async () => {
    const { raw, log, s } = await setup();
    const l = await addListing(s, seller, goodListing(), new Blob(['x']));
    log.length = 0;
    const saved = await changeListingPhoto(s, l, new Blob(['y']));
    expect(log).toEqual([`photo.save ${saved.photoId}`, `patch ${listingPath(l.id)} photoId,thumb,updatedAt`, `photo.remove ${l.photoId}`]);
    expect((await raw.get<Listing>(listingPath(l.id)))?.photoId).toBe(saved.photoId);
  });

  it('my listings come newest first', async () => {
    const { raw, s } = await setup();
    await addListing(s, seller, goodListing({ title: 'Older' }));
    await addListing({ ...s, clock: { now: () => NOW + 10 } }, seller, goodListing({ title: 'Newer' }));
    const rows = await raw.list<Listing>(paths.listings, myListingsQuery(UID));
    expect(rows.map((r) => r.title)).toEqual(['Newer', 'Older']);
  });
});

describe('enquiries', () => {
  const enq = (id: string, at: number, ref?: Enquiry['ref']): Enquiry => ({ id, listingId: 'L1', seller: UID, buyer: 'b1', buyerName: 'Rohan Mehta', at, ...(ref ? { ref } : {}) });

  it('rows are newest first with the buyer, the listing and "via <name>" or "via a post"', () => {
    const rows = enquiryRows(
      [enq('e1', NOW), enq('e2', NOW + 20, { postId: 'p1', by: 'r1' }), enq('e3', NOW + 10, { postId: 'p2', by: 'r2' })],
      [{ id: 'L1', title: 'Tulsi in a 6 inch pot' }],
      { p1: 'Meera Pillai', p2: null },
    );
    expect(rows.map((r) => r.id)).toEqual(['e2', 'e3', 'e1']);
    expect(rows[0]).toMatchObject({ buyerName: 'Rohan Mehta', listing: 'Tulsi in a 6 inch pot', via: 'via Meera Pillai' });
    expect(rows[1]?.via).toBe('via a post');
    expect(rows[2]?.via).toBeNull();
  });

  it('reads the referrer name from the post; a refused or missing post gives null', async () => {
    const store = createLocalStore({ persist: false, refuse: (op, path) => op === 'read' && path === paths.post('p2') });
    const post: Post = { id: 'p1', by: 'r1', byName: 'Meera Pillai', text: 'Look', plantIds: [], hidden: false, createdAt: NOW };
    await store.put(paths.posts, post);
    await store.put(paths.posts, { ...post, id: 'p2' });
    const names = await referrerNames(store, [enq('a', 1, { postId: 'p1', by: 'r1' }), enq('b', 2, { postId: 'p2', by: 'r1' }), enq('c', 3, { postId: 'p3', by: 'r1' }), enq('d', 4)]);
    expect(names).toEqual({ p1: 'Meera Pillai', p2: null, p3: null });
  });
});
