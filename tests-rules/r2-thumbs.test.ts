// s52 (harm-1): a post's or a listing's thumb is a picture stored inside the document, never an outside
// address that every reader's phone would fetch. Needs the rule s52 asked the integrator for:
// `thumb.matches('^data:image/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$')` in validPost and validListing.
// Before it lands the https cases fail. Made-up people from helpers.ts.
import { describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, listing, patch, post, seller, set, useRulesSuite } from './helpers';

const JPEG = 'data:image/jpeg;base64,/9j/AAAA';
const TRACKER = 'https://tracker.example.net/p.gif?who=1';
const BAD = [TRACKER, 'http://tracker.example.net/p.gif', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:text/html;base64,PGI+', 'data:image/jpeg;base64,AA AA', 'javascript:alert(1)'];

const s = useRulesSuite(() => ({ 'sellers/asha': seller('asha') }));

describe('thumbs: posts', () => {
  it('a member’s post with a data:image/jpeg thumb is accepted', async () => {
    await assertSucceeds(set(s.db('asha'), 'posts/p1', post('p1', 'asha', { photoId: 'asha_0', thumb: JPEG })));
    expect(await s.peek('posts/p1')).toMatchObject({ thumb: JPEG });
  });

  it('a post with no thumb is still accepted', async () => {
    await assertSucceeds(set(s.db('asha'), 'posts/p1', post('p1', 'asha')));
  });

  it.each(BAD)('a post with the thumb %s is refused', async (thumb) => {
    await assertFails(set(s.db('asha'), 'posts/p1', post('p1', 'asha', { photoId: 'asha_0', thumb })));
    expect(await s.peekIds('posts')).toEqual([]);
  });

  it('the author cannot change a stored thumb to an https address', async () => {
    await s.seed({ 'posts/p1': post('p1', 'asha', { photoId: 'asha_0', thumb: JPEG }) });
    await assertFails(patch(s.db('asha'), 'posts/p1', { thumb: TRACKER }));
    expect(await s.peek('posts/p1')).toMatchObject({ thumb: JPEG });
  });
});

describe('thumbs: listings', () => {
  it('a seller’s listing with a data:image/jpeg thumb is accepted', async () => {
    await assertSucceeds(set(s.db('asha'), 'listings/l1', listing('l1', 'asha', undefined, { photoId: 'asha_0', thumb: JPEG })));
    expect(await s.peek('listings/l1')).toMatchObject({ thumb: JPEG });
  });

  it.each(BAD)('a listing with the thumb %s is refused', async (thumb) => {
    await assertFails(set(s.db('asha'), 'listings/l1', listing('l1', 'asha', undefined, { photoId: 'asha_0', thumb })));
    expect(await s.peekIds('listings')).toEqual([]);
  });

  it('the seller cannot change a stored thumb to an https address', async () => {
    await s.seed({ 'listings/l1': listing('l1', 'asha', undefined, { photoId: 'asha_0', thumb: JPEG }) });
    await assertFails(patch(s.db('asha'), 'listings/l1', { thumb: TRACKER, updatedAt: 1 }));
    expect(await s.peek('listings/l1')).toMatchObject({ thumb: JPEG });
  });
});
