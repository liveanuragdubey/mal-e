// s53 (R-32): enquiries and referral taps are kept 12 months. The admin may read and delete an enquiry or
// a tap whose `at` is more than 365 days before the server's time, whoever made it (taps on a deleted
// member's posts included); a newer one stays with the buyer, the seller, the tapper and the author.
// The admin's cleanup (clearOldReferrals in src/admin/actions.ts) lists with `at <=` 366 days back.
// Not run by the builder: the integrator runs it with `npm run test:rules`.
import { describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, del, enquiry, fs, get, list, tap, useRulesSuite } from './helpers';

const DAY = 86_400_000;
const now = Date.now();
const OLD = now - 395 * DAY; // about 13 months
const NEW = now - 335 * DAY; // about 11 months
const CUTOFF = now - 366 * DAY; // what the cleanup asks for

const tOld = tap('p1', 'kabir', 'ravi', { at: OLD });
const tOldGone = { ...tap('p9', 'nina', 'gone-uid', { at: OLD }), id: `p9_nina_${Math.floor(OLD / DAY)}` };
const tNew = { ...tap('p1', 'nina', 'ravi', { at: NEW }), id: `p1_nina_${Math.floor(NEW / DAY)}` };

const s = useRulesSuite(() => ({
  'enquiries/e-old': enquiry('e-old', 'kabir', 'asha', { at: OLD, ref: { postId: 'p1', by: 'ravi' } }),
  'enquiries/e-new': enquiry('e-new', 'kabir', 'asha', { at: NEW }),
  [`taps/${tOld.id}`]: tOld,
  [`taps/${tOldGone.id}`]: tOldGone,
  [`taps/${tNew.id}`]: tNew,
}));

describe('r2 retention: the admin clears enquiries and taps older than 12 months', () => {
  it('the admin deletes an enquiry and a tap 13 months old, a deleted member\'s post included', async () => {
    const db = s.db('zoya');
    await assertSucceeds(del(db, 'enquiries/e-old'));
    await assertSucceeds(del(db, `taps/${tOld.id}`));
    await assertSucceeds(del(db, `taps/${tOldGone.id}`));
    expect(await s.peek('enquiries/e-old')).toBeNull();
    expect(await s.peek(`taps/${tOld.id}`)).toBeNull();
    expect(await s.peek(`taps/${tOldGone.id}`)).toBeNull();
  });

  it('one 11 months old is refused to the admin, for delete and read', async () => {
    const db = s.db('zoya');
    await assertFails(del(db, 'enquiries/e-new'));
    await assertFails(del(db, `taps/${tNew.id}`));
    await assertFails(get(db, 'enquiries/e-new'));
    await assertFails(get(db, `taps/${tNew.id}`));
    expect(await s.peek('enquiries/e-new')).not.toBeNull();
    expect(await s.peek(`taps/${tNew.id}`)).not.toBeNull();
  });

  it('the cleanup query (at <= 366 days back) is allowed to the admin; a list of everything is refused', async () => {
    const db = s.db('zoya');
    const e = await assertSucceeds(list(db, 'enquiries', fs.where('at', '<=', CUTOFF)));
    expect(e.docs.map((d) => d.id)).toEqual(['e-old']);
    const t = await assertSucceeds(list(db, 'taps', fs.where('at', '<=', CUTOFF)));
    expect(t.docs.map((d) => d.id).sort()).toEqual([tOld.id, tOldGone.id].sort());
    await assertFails(list(db, 'enquiries'));
    await assertFails(list(db, 'taps'));
    await assertFails(list(db, 'taps', fs.where('at', '<=', now)));
  });

  it('a member cannot delete another member\'s old tap or an old enquiry they are not part of', async () => {
    // nina: uninvolved; ravi: the tap's author and the enquiry's referrer, still no delete.
    await assertFails(del(s.db('nina'), `taps/${tOld.id}`));
    await assertFails(del(s.db('ravi'), `taps/${tOld.id}`));
    await assertFails(del(s.db('nina'), 'enquiries/e-old'));
    await assertFails(del(s.db('ravi'), 'enquiries/e-old'));
    await assertFails(list(s.db('nina'), 'taps', fs.where('at', '<=', CUTOFF)));
    expect(await s.peek(`taps/${tOld.id}`)).not.toBeNull();
    expect(await s.peek('enquiries/e-old')).not.toBeNull();
  });

  it('a non-member and a signed-out caller cannot delete old ones', async () => {
    await assertFails(del(s.db('meher'), `taps/${tOld.id}`));
    await assertFails(del(s.db('meher'), 'enquiries/e-old'));
    await assertFails(del(s.anon(), `taps/${tOld.id}`));
    await assertFails(del(s.anon(), 'enquiries/e-old'));
  });

  it('the tapper, buyer and seller keep their own deletes, old or new', async () => {
    await assertSucceeds(del(s.db('nina'), `taps/${tNew.id}`));
    await assertSucceeds(del(s.db('kabir'), `taps/${tOld.id}`));
    await assertSucceeds(del(s.db('asha'), 'enquiries/e-new'));
    await assertSucceeds(del(s.db('kabir'), 'enquiries/e-old'));
  });
});
