// Check 5 (sellers, listings, enquiries): only the owner writes their own; sellerName must be the seller
// profile's name and buyerName the token's; hidden changes only by an admin; enquiries are readable by the
// buyer, the seller and the referrer, deletable by the buyer and the seller.
import { describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  del,
  enquiry,
  fs,
  get,
  list,
  listing,
  patch,
  post,
  seller,
  SELLER_NAME,
  set,
  useRulesSuite,
} from './helpers';

// Enquiries made a day ago: the shared T (6 Dec 2025) is now more than 12 months back, and since wave 22
// (s53) the admin may read and delete an enquiry that old, which r2-retention.test.ts covers.
const RECENT = Date.now() - 86_400_000;

const s = useRulesSuite(() => ({
  'sellers/asha': seller('asha'),
  'listings/l1': listing('l1', 'asha'),
  'listings/l3': listing('l3', 'asha', SELLER_NAME, { hidden: true }),
  'posts/p9': post('p9', 'ravi'),
  'enquiries/e1': enquiry('e1', 'kabir', 'asha', { at: RECENT }),
  'enquiries/e2': enquiry('e2', 'kabir', 'asha', { at: RECENT, ref: { postId: 'p9', by: 'ravi' } }),
}));

describe('sellers', () => {
  it('a member registers and edits their own seller profile', async () => {
    await assertSucceeds(set(s.db('kabir'), 'sellers/kabir', seller('kabir', 'Kabir Pots')));
    await assertSucceeds(patch(s.db('asha'), 'sellers/asha', { about: 'Herbs and pots.' }));
  });

  it('nobody writes another’s seller profile, or one with a different uid', async () => {
    await assertFails(set(s.db('kabir'), 'sellers/asha', seller('asha', 'Taken over')));
    await assertFails(patch(s.db('kabir'), 'sellers/asha', { about: 'Mine now' }));
    await assertFails(set(s.db('kabir'), 'sellers/kabir', seller('asha')));
    await assertFails(patch(s.db('asha'), 'sellers/asha', { uid: 'kabir' }));
    await assertFails(set(s.db('kabir'), 'sellers/kabir', { ...seller('kabir'), kind: 'factory' }));
    await assertFails(set(s.db('meher'), 'sellers/meher', seller('meher')));
  });

  it('members read seller profiles; a non-member and signed out do not', async () => {
    await assertSucceeds(get(s.db('kabir'), 'sellers/asha'));
    await assertFails(get(s.db('meher'), 'sellers/asha'));
    await assertFails(get(s.anon(), 'sellers/asha'));
  });

  it('only the owner deletes', async () => {
    await assertFails(del(s.db('kabir'), 'sellers/asha'));
    await assertSucceeds(del(s.db('asha'), 'sellers/asha'));
  });
});

describe('listings', () => {
  it('a seller lists under their seller name, at a whole price above 0', async () => {
    await assertSucceeds(set(s.db('asha'), 'listings/l2', listing('l2', 'asha')));
  });

  it('a wrong seller name, someone else’s uid, a bad price or a hidden listing are refused', async () => {
    const db = s.db('asha');
    await assertFails(set(db, 'listings/l2', listing('l2', 'asha', 'Asha Rao')));
    await assertFails(set(db, 'listings/l2', listing('l2', 'kabir')));
    await assertFails(set(db, 'listings/l2', listing('l2', 'asha', SELLER_NAME, { pricePaise: 0 })));
    await assertFails(set(db, 'listings/l2', listing('l2', 'asha', SELLER_NAME, { pricePaise: 120.5 })));
    await assertFails(set(db, 'listings/l2', listing('l2', 'asha', SELLER_NAME, { pricePaise: '12000' })));
    await assertFails(set(db, 'listings/l2', listing('l2', 'asha', SELLER_NAME, { hidden: true })));
    await assertFails(set(db, 'listings/l2', listing('l2', 'asha', SELLER_NAME, { category: 'pets' })));
  });

  it('a member with no seller profile cannot list', async () => {
    await assertFails(set(s.db('kabir'), 'listings/l2', listing('l2', 'kabir', 'Kabir Pots')));
  });

  it('the seller edits; seller, hidden and createdAt stay; nobody else edits', async () => {
    await assertSucceeds(patch(s.db('asha'), 'listings/l1', { pricePaise: 15000, status: 'paused', updatedAt: 2 }));
    await assertFails(patch(s.db('asha'), 'listings/l1', { hidden: true }));
    await assertFails(patch(s.db('asha'), 'listings/l3', { hidden: false }));
    await assertFails(patch(s.db('asha'), 'listings/l1', { seller: 'kabir' }));
    await assertFails(patch(s.db('asha'), 'listings/l1', { createdAt: 1 }));
    await assertFails(patch(s.db('kabir'), 'listings/l1', { pricePaise: 1 }));
  });

  it('only the admin hides, and changes nothing else', async () => {
    await assertSucceeds(patch(s.db('zoya'), 'listings/l1', { hidden: true }));
    await assertFails(patch(s.db('zoya'), 'listings/l3', { hidden: false, pricePaise: 1 }));
    await assertFails(patch(s.db('kabir'), 'listings/l1', { hidden: true }));
  });

  it('members read visible listings; hidden ones only by the seller or an admin', async () => {
    await assertSucceeds(get(s.db('kabir'), 'listings/l1'));
    await assertFails(get(s.db('kabir'), 'listings/l3'));
    await assertSucceeds(get(s.db('asha'), 'listings/l3'));
    await assertSucceeds(get(s.db('zoya'), 'listings/l3'));
    await assertFails(get(s.db('meher'), 'listings/l1'));
  });

  it('shop queries must filter hidden == false; a seller lists their own', async () => {
    const db = s.db('kabir');
    const shop = await assertSucceeds(
      list(db, 'listings', fs.where('hidden', '==', false), fs.where('status', '==', 'active'), fs.where('cityId', '==', 'pune'),
        fs.where('category', '==', 'plant'), fs.orderBy('createdAt', 'desc')),
    );
    expect(shop.docs.map((d) => d.id)).toEqual(['l1']);
    await assertFails(list(db, 'listings', fs.where('status', '==', 'active')));
    await assertSucceeds(list(s.db('asha'), 'listings', fs.where('seller', '==', 'asha'), fs.orderBy('createdAt', 'desc')));
  });

  it('the seller or an admin deletes; another member does not', async () => {
    await assertFails(del(s.db('kabir'), 'listings/l1'));
    await assertSucceeds(del(s.db('asha'), 'listings/l1'));
    await assertSucceeds(del(s.db('zoya'), 'listings/l3'));
  });
});

describe('enquiries', () => {
  it('a buyer enquires under their token name, with the listing’s real seller', async () => {
    await assertSucceeds(set(s.db('nina'), 'enquiries/n1', enquiry('n1', 'nina', 'asha')));
    await assertFails(set(s.db('nina'), 'enquiries/n2', enquiry('n2', 'nina', 'asha', { buyerName: 'Someone' })));
    await assertFails(set(s.db('nina', 'Someone'), 'enquiries/n2', enquiry('n2', 'nina', 'asha')));
    await assertFails(set(s.db('nina'), 'enquiries/n2', enquiry('n2', 'nina', 'kabir')));
    await assertFails(set(s.db('nina'), 'enquiries/n2', enquiry('n2', 'kabir', 'asha')));
    await assertFails(set(s.db('nina'), 'enquiries/n2', enquiry('n2', 'nina', 'asha', { listingId: 'nope' })));
    await assertFails(set(s.db('meher'), 'enquiries/n2', enquiry('n2', 'meher', 'asha')));
  });

  it('readable by the buyer, the seller and the referrer; nobody else', async () => {
    for (const who of ['kabir', 'asha', 'ravi'] as const) await assertSucceeds(get(s.db(who), 'enquiries/e2'));
    await assertFails(get(s.db('ravi'), 'enquiries/e1'));
    await assertFails(get(s.db('nina'), 'enquiries/e2'));
    await assertFails(get(s.db('zoya'), 'enquiries/e2'));
    await assertFails(get(s.db('meher'), 'enquiries/e2'));
    await assertFails(get(s.anon(), 'enquiries/e2'));
  });

  it('the three queries: by seller, by buyer and by referrer, each only for the caller', async () => {
    await assertSucceeds(list(s.db('asha'), 'enquiries', fs.where('seller', '==', 'asha'), fs.orderBy('at', 'desc')));
    await assertSucceeds(list(s.db('kabir'), 'enquiries', fs.where('buyer', '==', 'kabir'), fs.orderBy('at', 'desc')));
    const ref = await assertSucceeds(list(s.db('ravi'), 'enquiries', fs.where('ref.by', '==', 'ravi'), fs.orderBy('at', 'desc')));
    expect(ref.docs.map((d) => d.id)).toEqual(['e2']);
    await assertFails(list(s.db('nina'), 'enquiries', fs.where('seller', '==', 'asha')));
    await assertFails(list(s.db('nina'), 'enquiries', fs.where('ref.by', '==', 'ravi')));
    await assertFails(list(s.db('asha'), 'enquiries'));
  });

  it('deletable by the buyer and the seller; not by the referrer or anyone else', async () => {
    await assertFails(del(s.db('ravi'), 'enquiries/e2'));
    await assertFails(del(s.db('nina'), 'enquiries/e2'));
    await assertSucceeds(del(s.db('kabir'), 'enquiries/e1'));
    await assertSucceeds(del(s.db('asha'), 'enquiries/e2'));
  });

  it('the referrer may only take their name off; buyer and seller edit nothing', async () => {
    await assertFails(patch(s.db('ravi'), 'enquiries/e2', { buyerName: 'Changed' }));
    await assertFails(patch(s.db('ravi'), 'enquiries/e2', { ref: { postId: 'p9', by: 'nina' } }));
    await assertFails(patch(s.db('kabir'), 'enquiries/e2', { at: 2 }));
    await assertFails(patch(s.db('asha'), 'enquiries/e2', { ref: fs.deleteField() }));
    await assertSucceeds(patch(s.db('ravi'), 'enquiries/e2', { ref: fs.deleteField() }));
    expect(await s.peek('enquiries/e2')).not.toHaveProperty('ref');
  });
});
