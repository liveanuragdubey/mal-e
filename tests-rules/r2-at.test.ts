// s55 (data-r2-1, harm-r2-2; R-32): an enquiry's and a tap's `at` comes from the phone's clock, and the
// admin's 12-month cleanup goes by it. A create is accepted only when `at` is within one day of the
// server's time, as left/{uid} already is: 400 days behind or 10 years ahead is refused, a minute ago is
// accepted. Each case keeps today's id and changes only `at`, so `at` is what the rules refuse; the
// screens' own builders (buildEnquiry, tapDoc) are checked the same way.
// Not run by the builder: the integrator runs it with `npm run test:rules`.
import { describe, expect, it } from 'vitest';
import { buildEnquiry } from '../src/shop/browse/docs';
import { tapDoc } from '../src/shop/referrals/docs';
import { assertFails, assertSucceeds, enquiry, listing, NAMES, post, seller, set, tap, useRulesSuite } from './helpers';

const DAY = 86_400_000;

const s = useRulesSuite(() => ({
  'sellers/asha': seller('asha'),
  'listings/l1': listing('l1', 'asha'),
  'posts/p9': post('p9', 'ravi'),
}));

const cases = [
  ['400 days behind', () => Date.now() - 400 * DAY],
  ['10 years ahead', () => Date.now() + 10 * 365 * DAY],
  ['two days behind', () => Date.now() - 2 * DAY],
  ['two days ahead', () => Date.now() + 2 * DAY],
] as const;

describe('r2 at: an enquiry dated far from the server is refused', () => {
  for (const [label, at] of cases) {
    it(`${label}: refused`, async () => {
      const e = enquiry('q1', 'kabir', 'asha', { at: at() });
      await assertFails(set(s.db('kabir'), 'enquiries/q1', e));
      expect(await s.peek('enquiries/q1')).toBeNull();
    });
  }

  it('a minute ago: accepted', async () => {
    await assertSucceeds(set(s.db('kabir'), 'enquiries/q1', enquiry('q1', 'kabir', 'asha', { at: Date.now() - 60_000 })));
  });

  it('built by buildEnquiry: 400 days behind and 10 years ahead refused, a minute ago accepted', async () => {
    const make = (now: number) => buildEnquiry({ listing: { id: 'l1', seller: 'asha' }, buyer: 'kabir', buyerName: NAMES.kabir, now });
    for (const now of [Date.now() - 400 * DAY, Date.now() + 10 * 365 * DAY]) {
      const e = make(now);
      await assertFails(set(s.db('kabir'), `enquiries/${e.id}`, e));
    }
    const ok = make(Date.now() - 60_000);
    await assertSucceeds(set(s.db('kabir'), `enquiries/${ok.id}`, ok));
  });
});

describe('r2 at: a tap dated far from the server is refused', () => {
  for (const [label, at] of cases) {
    it(`${label}: refused`, async () => {
      const t = tap('p9', 'kabir', 'ravi', { at: at() });
      await assertFails(set(s.db('kabir'), `taps/${t.id}`, t));
      expect(await s.peek(`taps/${t.id}`)).toBeNull();
    });
  }

  it('a minute ago: accepted', async () => {
    const t = tap('p9', 'kabir', 'ravi', { at: Date.now() - 60_000 });
    await assertSucceeds(set(s.db('kabir'), `taps/${t.id}`, t));
  });

  it('built by tapDoc: 400 days behind and 10 years ahead refused, a minute ago accepted', async () => {
    const make = (at: number) => tapDoc({ postId: 'p9', author: 'ravi', by: 'kabir', target: 'listing', at });
    for (const at of [Date.now() - 400 * DAY, Date.now() + 10 * 365 * DAY]) {
      const t = make(at);
      await assertFails(set(s.db('kabir'), `taps/${t.id}`, t));
    }
    const ok = make(Date.now() - 60_000);
    await assertSucceeds(set(s.db('kabir'), `taps/${ok.id}`, ok));
  });
});
