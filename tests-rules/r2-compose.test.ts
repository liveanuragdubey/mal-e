// s24 (compose): the Post the compose screen writes, built by the same exported buildPost the screen
// calls (src/social/compose/docs.ts), checked against firestore.rules. Made-up people from helpers.ts.
// The link cases need the https match in the posts rule (`d.attach.url.matches('^https://[^\\s]+$')`),
// which s24 asked the integrator to add; before it lands the http, javascript and data cases fail.
import { describe, expect, it } from 'vitest';
import { buildPost, type PostFields } from '../src/social/compose/docs';
import { parseVideoUrl } from '../src/social/compose/video';
import { NAMES, T, assertFails, assertSucceeds, set, useRulesSuite, type Who } from './helpers';

const s = useRulesSuite();

const fields = (by: Who, over: Partial<PostFields> = {}): PostFields => ({ id: `p-${by}`, by, byName: NAMES[by], text: 'Neem khali once a month, and the hibiscus is back.', now: T, ...over });

const textOnly = (by: Who) => buildPost(fields(by));
const withVideo = (by: Who) => buildPost(fields(by, { text: '', video: parseVideoUrl('https://www.youtube.com/shorts/Ab12Cd34Ef5') }));
const withPhoto = (by: Who) => buildPost(fields(by, { photo: { photoId: `${by}_0`, thumb: 'data:image/jpeg;base64,/9j/AAAA' }, plantIds: ['tulsi', 'money-plant'] }));
const withLink = (by: Who, url: string) => buildPost(fields(by, { attach: { type: 'link', url } }));

describe('compose: posts built by buildPost', () => {
  it.each([
    ['text only', textOnly],
    ['a video link', withVideo],
    ['a photo id, thumb and plant tags', withPhoto],
  ])('a member’s post with %s is accepted and stored as built', async (_label, make) => {
    const p = make('asha');
    await assertSucceeds(set(s.db('asha'), `posts/${p.id}`, p));
    expect(await s.peek(`posts/${p.id}`)).toEqual({ ...p });
  });

  it.each([
    ['text only', textOnly],
    ['a video link', withVideo],
    ['a photo id, thumb and plant tags', withPhoto],
  ])('a signed-in non-member’s post with %s is refused', async (_label, make) => {
    const p = make('meher');
    await assertFails(set(s.db('meher'), `posts/${p.id}`, p));
    expect(await s.peekIds('posts')).toEqual([]);
  });

  it('a listing attachment is accepted', async () => {
    const p = buildPost(fields('kabir', { attach: { type: 'listing', listingId: 'l1' } }));
    await assertSucceeds(set(s.db('kabir'), `posts/${p.id}`, p));
  });

  it('an https link attachment is accepted', async () => {
    const p = withLink('asha', 'https://pots.example.in/terracotta');
    await assertSucceeds(set(s.db('asha'), `posts/${p.id}`, p));
  });

  it.each(['http://pots.example.in/terracotta', 'javascript:alert(1)', 'data:text/html,hello'])('a %s link attachment is refused', async (url) => {
    const p = withLink('asha', url);
    await assertFails(set(s.db('asha'), `posts/${p.id}`, p));
    expect(await s.peekIds('posts')).toEqual([]);
  });
});
