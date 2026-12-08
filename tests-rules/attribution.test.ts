// Check 5 (attribution): the fields the draft trusted. A tap credits only the post's real author, an enquiry
// names only the post's real author as referrer, and names other people see come from the token or the
// seller profile.
import { describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  comment,
  del,
  enquiry,
  fs,
  get,
  list,
  listing,
  patch,
  post,
  seller,
  set,
  tap,
  today,
  useRulesSuite,
} from './helpers';

const DAY = today();

// s55: the taps and enquiries these tests create come from the helpers' builders, dated now, inside the
// rules' one-day bound on `at`. The seeded tap is yesterday's, so its `at` is yesterday too.
const s = useRulesSuite(() => ({
  'posts/p1': post('p1', 'asha', { attach: { type: 'listing', listingId: 'l1' } }),
  'sellers/ravi': seller('ravi', 'Ravi Nursery'),
  'listings/l1': listing('l1', 'ravi', 'Ravi Nursery'),
  [`taps/p1_nina_${DAY - 1}`]: tap('p1', 'nina', 'asha', { id: `p1_nina_${DAY - 1}`, at: Date.now() - 86_400_000 }),
}));

describe('taps', () => {
  it('a member’s tap credits the post’s real author', async () => {
    await assertSucceeds(set(s.db('kabir'), `taps/p1_kabir_${DAY}`, tap('p1', 'kabir', 'asha')));
  });

  it('a tap whose author is not the post’s by is refused', async () => {
    await assertFails(set(s.db('kabir'), `taps/p1_kabir_${DAY}`, tap('p1', 'kabir', 'ravi')));
    await assertFails(set(s.db('kabir'), `taps/p1_kabir_${DAY}`, tap('p1', 'kabir', 'kabir')));
  });

  it('a tap on a post that does not exist is refused', async () => {
    await assertFails(set(s.db('kabir'), `taps/p404_kabir_${DAY}`, tap('p404', 'kabir', 'asha')));
  });

  it('a tap for someone else, or on your own post, is refused', async () => {
    await assertFails(set(s.db('kabir'), `taps/p1_ravi_${DAY}`, tap('p1', 'ravi', 'asha')));
    await assertFails(set(s.db('asha'), `taps/p1_asha_${DAY}`, tap('p1', 'asha', 'asha')));
  });

  it('the id must be postId_by_day; a second tap the same day is refused', async () => {
    await assertFails(set(s.db('kabir'), 'taps/anything', { ...tap('p1', 'kabir', 'asha'), id: 'anything' }));
    await assertFails(set(s.db('kabir'), `taps/p1_ravi_${DAY}`, { ...tap('p1', 'kabir', 'asha'), id: `p1_ravi_${DAY}` }));
    await assertSucceeds(set(s.db('kabir'), `taps/p1_kabir_${DAY}`, tap('p1', 'kabir', 'asha')));
    await assertFails(set(s.db('kabir'), `taps/p1_kabir_${DAY}`, tap('p1', 'kabir', 'asha', { target: 'link' })));
  });

  it('an unknown target, extra fields, a non-member and signed out are refused', async () => {
    await assertFails(set(s.db('kabir'), `taps/p1_kabir_${DAY}`, tap('p1', 'kabir', 'asha', { target: 'banner' })));
    await assertFails(set(s.db('kabir'), `taps/p1_kabir_${DAY}`, tap('p1', 'kabir', 'asha', { reward: 2000 })));
    await assertFails(set(s.db('meher'), `taps/p1_meher_${DAY}`, tap('p1', 'meher', 'asha')));
    await assertFails(set(s.anon(), `taps/p1_kabir_${DAY}`, tap('p1', 'kabir', 'asha')));
  });

  it('the author reads taps on their posts; the tapper reads and deletes their own; no update', async () => {
    const id = `taps/p1_nina_${DAY - 1}`;
    const mine = await assertSucceeds(list(s.db('asha'), 'taps', fs.where('author', '==', 'asha'), fs.orderBy('at', 'desc')));
    expect(mine.size).toBe(1);
    await assertSucceeds(list(s.db('nina'), 'taps', fs.where('by', '==', 'nina')));
    await assertFails(list(s.db('kabir'), 'taps', fs.where('author', '==', 'asha')));
    await assertFails(get(s.db('kabir'), id));
    await assertFails(patch(s.db('nina'), id, { target: 'link' }));
    await assertFails(del(s.db('asha'), id));
    await assertSucceeds(del(s.db('nina'), id));
  });
});

describe('enquiries carrying a referral', () => {
  it('ref.by must be the post’s author', async () => {
    await assertSucceeds(set(s.db('kabir'), 'enquiries/q1', enquiry('q1', 'kabir', 'ravi', { ref: { postId: 'p1', by: 'asha' } })));
    await assertFails(set(s.db('kabir'), 'enquiries/q2', enquiry('q2', 'kabir', 'ravi', { ref: { postId: 'p1', by: 'nina' } })));
    await assertFails(set(s.db('kabir'), 'enquiries/q2', enquiry('q2', 'kabir', 'ravi', { ref: { postId: 'p404', by: 'asha' } })));
    await assertFails(set(s.db('kabir'), 'enquiries/q2', enquiry('q2', 'kabir', 'ravi', { ref: { postId: 'p1', by: 'asha', bonus: 1 } })));
  });

  it('a forged referrer would have read the buyer’s name; the real one does', async () => {
    await assertSucceeds(set(s.db('kabir'), 'enquiries/q1', enquiry('q1', 'kabir', 'ravi', { ref: { postId: 'p1', by: 'asha' } })));
    await assertSucceeds(get(s.db('asha'), 'enquiries/q1'));
    await assertFails(get(s.db('nina'), 'enquiries/q1'));
  });
});

describe('names other people see', () => {
  it('byName and buyerName are the token’s name; sellerName is the seller profile’s', async () => {
    await assertFails(set(s.db('kabir'), 'posts/x1', { ...post('x1', 'kabir'), byName: 'Asha Rao' }));
    // The name in the document must follow the token, whatever it is today.
    await assertSucceeds(set(s.db('kabir', 'Kabir S'), 'posts/x1', { ...post('x1', 'kabir'), byName: 'Kabir S' }));
    await assertFails(set(s.db('kabir', 'Kabir S'), 'posts/x2', post('x2', 'kabir')));
    await assertFails(set(s.db('kabir', 'Kabir S'), 'posts/p1/comments/k1', comment('k1', 'kabir')));
    await assertSucceeds(set(s.db('kabir', 'Kabir S'), 'posts/p1/comments/k1', { ...comment('k1', 'kabir'), byName: 'Kabir S' }));
    await assertFails(set(s.db('kabir', 'Kabir S'), 'enquiries/q3', enquiry('q3', 'kabir', 'ravi')));
    await assertFails(set(s.db('ravi'), 'listings/l2', listing('l2', 'ravi', 'Ravi Iyer')));
  });
});
