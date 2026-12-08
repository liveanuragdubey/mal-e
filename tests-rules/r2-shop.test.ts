// s25: the documents the Shop screens write, built by the same exported functions the screens call
// (src/shop/browse/docs.ts), checked against firestore.rules. No hand-written copy of a document here.
//   - an Enquiry with and without `ref` is accepted for a member buying from someone else's listing
//   - a same-day repeat (same id) is refused: enquiries are create-only
//   - a signed-in non-member is refused
//   - a listing report is accepted for a member and refused for a non-member
//   - s51: the buyer may add a missing `ref` to their own enquiry (enquiryRefPatch) and change nothing
//     else; a second ref, a ref by anyone else, a ref naming someone other than the post's author, a
//     self-ref and a ref to a missing post are refused
import { describe, expect, it } from 'vitest';
import { buildEnquiry, buildListingReport, enquiryRefPatch } from '../src/shop/browse/docs';
import { assertFails, assertSucceeds, listing, NAMES, patch, post, seller, set, useRulesSuite, type Who } from './helpers';

const s = useRulesSuite(() => ({
  'sellers/asha': seller('asha'),
  'listings/l1': listing('l1', 'asha'),
  'posts/p9': post('p9', 'ravi'),
  'posts/p8': post('p8', 'nina'),
  'posts/p7': post('p7', 'kabir'),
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

describe('r2 shop: a later contact from a post adds the missing ref (s51)', () => {
  const NOW = 1_765_022_400_000;
  const plain = (buyer: Who) => buildEnquiry({ listing: L1, buyer, buyerName: NAMES[buyer], now: NOW });
  const withRef = (buyer: Who) => buildEnquiry({ listing: L1, buyer, buyerName: NAMES[buyer], now: NOW, ref: { postId: 'p9', by: 'ravi' } });
  const path = (id: string) => `enquiries/${id}`;

  it('the buyer adds a missing ref to their own enquiry, and nothing else changes', async () => {
    const e = plain('kabir');
    await s.seed({ [path(e.id)]: e });
    await assertSucceeds(patch(s.db('kabir'), path(e.id), enquiryRefPatch({ postId: 'p9', by: 'ravi' })));
    expect(await s.peek(path(e.id))).toEqual({ ...e, ref: { postId: 'p9', by: 'ravi' } });
  });

  it('the buyer cannot change another field along with the ref', async () => {
    const e = plain('kabir');
    await s.seed({ [path(e.id)]: e });
    await assertFails(patch(s.db('kabir'), path(e.id), { ...enquiryRefPatch({ postId: 'p9', by: 'ravi' }), at: NOW + 1 }));
    await assertFails(patch(s.db('kabir'), path(e.id), { ...enquiryRefPatch({ postId: 'p9', by: 'ravi' }), buyerName: 'Someone Else' }));
    await assertFails(patch(s.db('kabir'), path(e.id), { at: NOW + 1 }));
    expect(await s.peek(path(e.id))).toEqual(e);
  });

  it('an enquiry that already has a ref keeps it', async () => {
    const e = withRef('kabir');
    await s.seed({ [path(e.id)]: e });
    await assertFails(patch(s.db('kabir'), path(e.id), enquiryRefPatch({ postId: 'p8', by: 'nina' })));
    await assertFails(patch(s.db('kabir'), path(e.id), enquiryRefPatch({ postId: 'p9', by: 'ravi' })));
    expect((await s.peek(path(e.id)))?.ref).toEqual({ postId: 'p9', by: 'ravi' });
  });

  it('nobody but the buyer may add it: another member, the seller, the referrer, a non-member, signed out', async () => {
    const e = plain('kabir');
    await s.seed({ [path(e.id)]: e });
    const p = enquiryRefPatch({ postId: 'p9', by: 'ravi' });
    await assertFails(patch(s.db('nina'), path(e.id), p));
    await assertFails(patch(s.db('asha'), path(e.id), p));
    await assertFails(patch(s.db('ravi'), path(e.id), p));
    await assertFails(patch(s.db('meher'), path(e.id), p));
    await assertFails(patch(s.anon(), path(e.id), p));
    expect(await s.peek(path(e.id))).toEqual(e);
  });

  it('the ref must name the post author, a post that exists, and someone other than the buyer', async () => {
    const e = plain('kabir');
    await s.seed({ [path(e.id)]: e });
    await assertFails(patch(s.db('kabir'), path(e.id), enquiryRefPatch({ postId: 'p9', by: 'nina' })));
    await assertFails(patch(s.db('kabir'), path(e.id), enquiryRefPatch({ postId: 'gone', by: 'ravi' })));
    await assertFails(patch(s.db('kabir'), path(e.id), enquiryRefPatch({ postId: 'p7', by: 'kabir' })));
    await assertFails(patch(s.db('kabir'), path(e.id), { ref: { postId: 'p9', by: 'ravi', extra: 1 } }));
    expect(await s.peek(path(e.id))).toEqual(e);
  });

  it('a buyer whose membership is gone cannot add it', async () => {
    const e = plain('kabir');
    await s.seed({ [path(e.id)]: e });
    await s.env().withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc('members/kabir').delete();
    });
    await assertFails(patch(s.db('kabir'), path(e.id), enquiryRefPatch({ postId: 'p9', by: 'ravi' })));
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
