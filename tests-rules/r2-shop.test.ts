// s25: the documents the Shop screens write, built by the same exported functions the screens call
// (src/shop/browse/docs.ts), checked against firestore.rules. No hand-written copy of a document here.
//   - an Enquiry with and without `ref` is accepted for a member buying from someone else's listing
//   - a same-day repeat (same id) is refused: enquiries are create-only
//   - a signed-in non-member is refused
//   - a listing report is accepted for a member and refused for a non-member
import { describe, it } from 'vitest';
import { buildEnquiry, buildListingReport } from '../src/shop/browse/docs';
import { assertFails, assertSucceeds, listing, NAMES, post, seller, set, useRulesSuite, type Who } from './helpers';

const s = useRulesSuite(() => ({
  'sellers/asha': seller('asha'),
  'listings/l1': listing('l1', 'asha'),
  'posts/p9': post('p9', 'ravi'),
}));

const L1 = { id: 'l1', seller: 'asha' };
const enquiry = (buyer: Who, ref?: { postId: string; by: string }) =>
  buildEnquiry({ listing: L1, buyer, buyerName: NAMES[buyer], now: Date.now(), ref });

describe('r2 shop: enquiries from buildEnquiry', () => {
  it('a member enquires without a ref; a same-day repeat is refused', async () => {
    const e = enquiry('kabir');
    await assertSucceeds(set(s.db('kabir'), `enquiries/${e.id}`, e));
    const again = enquiry('kabir');
    await assertFails(set(s.db('kabir'), `enquiries/${again.id}`, again));
  });

  it('a member enquires with a ref from a post; a same-day repeat is refused', async () => {
    const e = enquiry('nina', { postId: 'p9', by: 'ravi' });
    await assertSucceeds(set(s.db('nina'), `enquiries/${e.id}`, e));
    const again = enquiry('nina', { postId: 'p9', by: 'ravi' });
    await assertFails(set(s.db('nina'), `enquiries/${again.id}`, again));
  });

  it('a signed-in non-member is refused, with or without a ref', async () => {
    const plain = enquiry('meher');
    await assertFails(set(s.db('meher'), `enquiries/${plain.id}`, plain));
    const withRef = enquiry('meher', { postId: 'p9', by: 'ravi' });
    await assertFails(set(s.db('meher'), `enquiries/${withRef.id}`, withRef));
  });
});

describe('r2 shop: listing reports from buildListingReport', () => {
  it('a member reports a listing; a non-member is refused', async () => {
    const r = buildListingReport({ id: 'rep1', by: 'kabir', listingId: 'l1', reason: 'Wrong price', now: Date.now() });
    await assertSucceeds(set(s.db('kabir'), `reports/${r.id}`, r));
    const m = buildListingReport({ id: 'rep2', by: 'meher', listingId: 'l1', reason: 'Wrong price', now: Date.now() });
    await assertFails(set(s.db('meher'), `reports/${m.id}`, m));
  });
});
