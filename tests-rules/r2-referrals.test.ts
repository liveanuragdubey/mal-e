// s27 (referrals): the Tap that recordTap writes, built by the same exported tapDoc the screen's code path
// calls (src/shop/referrals/docs.ts), checked against firestore.rules. One per viewer, post and day:
// the id is `${postId}_${by}_${epochDay}` and taps are create-only, so a same-day repeat is refused.
import { describe, expect, it } from 'vitest';
import { tapDoc } from '../src/shop/referrals/docs';
import { assertFails, assertSucceeds, get, post, set, today, useRulesSuite } from './helpers';

const DAY_MS = 86_400_000;
/** An instant inside today's UTC day, as the phone's clock would give it. */
const AT = today() * DAY_MS + 3 * 3_600_000;

const s = useRulesSuite(() => ({ 'posts/p1': post('p1', 'ravi') }));

const kabirsTap = (at = AT) => tapDoc({ postId: 'p1', author: 'ravi', by: 'kabir', target: 'listing', at });

describe('referrals: taps built by tapDoc', () => {
  it('a member tapping another member’s post writes the tap under its `${postId}_${by}_${epochDay}` id', async () => {
    const t = kabirsTap();
    expect(t.id).toBe(`p1_kabir_${today()}`);
    await assertSucceeds(set(s.db('kabir'), `taps/${t.id}`, t));
    expect(await s.peek(`taps/${t.id}`)).toEqual({ ...t });
    // The post's author reads it; an uninvolved member does not.
    await assertSucceeds(get(s.db('ravi'), `taps/${t.id}`));
    await assertFails(get(s.db('nina'), `taps/${t.id}`));
  });

  it('a link tap is accepted the same way', async () => {
    const t = tapDoc({ postId: 'p1', author: 'ravi', by: 'nina', target: 'link', at: AT });
    await assertSucceeds(set(s.db('nina'), `taps/${t.id}`, t));
  });

  it('a same-day repeat (same id, later instant) is refused and the first tap stays', async () => {
    const first = kabirsTap();
    await assertSucceeds(set(s.db('kabir'), `taps/${first.id}`, first));
    const again = kabirsTap(AT + 60_000);
    expect(again.id).toBe(first.id);
    await assertFails(set(s.db('kabir'), `taps/${again.id}`, again));
    expect(await s.peek(`taps/${first.id}`)).toEqual({ ...first });
  });

  it('a signed-in non-member, a signed-out caller and the author on their own post are refused', async () => {
    const meher = tapDoc({ postId: 'p1', author: 'ravi', by: 'meher', target: 'listing', at: AT });
    await assertFails(set(s.db('meher'), `taps/${meher.id}`, meher));
    const t = kabirsTap();
    await assertFails(set(s.anon(), `taps/${t.id}`, t));
    const own = tapDoc({ postId: 'p1', author: 'ravi', by: 'ravi', target: 'listing', at: AT });
    await assertFails(set(s.db('ravi'), `taps/${own.id}`, own));
    expect(await s.peekIds('taps')).toEqual([]);
  });
});
