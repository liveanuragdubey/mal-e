// Check 5 (posts, comments, likes): only the author creates, edits and deletes their own, with byName equal
// to the token's name; hidden changes only by an admin; a post's author may delete comments and likes on it;
// collection-group reads only of the caller's own.
import { describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, comment, count, del, fs, get, group, like, list, patch, post, set, useRulesSuite } from './helpers';

const s = useRulesSuite(() => ({
  'posts/p1': post('p1', 'asha'),
  'posts/p2': post('p2', 'asha', { hidden: true }),
  'posts/p3': post('p3', 'kabir'),
  'posts/p1/comments/c1': comment('c1', 'kabir'),
  'posts/p1/comments/c2': comment('c2', 'ravi', { hidden: true }),
  'posts/p3/comments/c3': comment('c3', 'kabir'),
  'posts/p3/comments/c4': comment('c4', 'asha'),
  'posts/p1/likes/kabir': like('kabir'),
  'posts/p3/likes/kabir': like('kabir'),
  'posts/p3/likes/asha': like('asha'),
}));

describe('posts: create', () => {
  it('a member posts as themselves, with their token name', async () => {
    await assertSucceeds(set(s.db('asha'), 'posts/n1', post('n1', 'asha')));
    await assertSucceeds(
      set(s.db('asha'), 'posts/n2', post('n2', 'asha', {
        text: 'x'.repeat(500),
        video: { provider: 'youtube', url: 'https://youtu.be/abc123', videoId: 'abc123' },
        attach: { type: 'link', url: 'https://example.com/neem' },
        plantIds: ['tulsi'],
      })),
    );
  });

  it('someone else’s name, someone else’s uid, a hidden post or 501 characters are refused', async () => {
    const db = s.db('asha');
    await assertFails(set(db, 'posts/n1', post('n1', 'asha', { byName: 'Kabir Sen' })));
    await assertFails(set(db, 'posts/n1', post('n1', 'kabir')));
    await assertFails(set(db, 'posts/n1', post('n1', 'asha', { hidden: true })));
    await assertFails(set(db, 'posts/n1', post('n1', 'asha', { text: 'x'.repeat(501) })));
    await assertFails(set(db, 'posts/n1', post('n1', 'asha', { video: { provider: 'vimeo', url: 'https://vimeo.com/1' } })));
    await assertFails(set(db, 'posts/n1', post('n1', 'asha', { likes: 99 })));
  });

  it('the profile name does not count: only the token name', async () => {
    await assertFails(set(s.db('asha', 'Someone Else'), 'posts/n1', post('n1', 'asha')));
    await assertFails(set(s.db('asha', null), 'posts/n1', post('n1', 'asha')));
  });

  it('a non-member and signed out post nothing', async () => {
    await assertFails(set(s.db('meher'), 'posts/n1', post('n1', 'meher')));
    await assertFails(set(s.anon(), 'posts/n1', post('n1', 'asha')));
  });
});

describe('posts: read', () => {
  it('members read visible posts; hidden posts only by their author or an admin', async () => {
    await assertSucceeds(get(s.db('kabir'), 'posts/p1'));
    await assertFails(get(s.db('kabir'), 'posts/p2'));
    await assertSucceeds(get(s.db('asha'), 'posts/p2'));
    await assertSucceeds(get(s.db('zoya'), 'posts/p2'));
    await assertFails(get(s.db('meher'), 'posts/p1'));
    await assertFails(get(s.anon(), 'posts/p1'));
  });

  it('the feed query must filter hidden == false', async () => {
    const db = s.db('kabir');
    const feed = await assertSucceeds(list(db, 'posts', fs.where('hidden', '==', false), fs.orderBy('createdAt', 'desc'), fs.limit(10)));
    expect(feed.docs.map((d) => d.id).sort()).toEqual(['p1', 'p3']);
    await assertFails(list(db, 'posts', fs.orderBy('createdAt', 'desc')));
    await assertSucceeds(list(s.db('asha'), 'posts', fs.where('by', '==', 'asha')));
    await assertFails(list(db, 'posts', fs.where('by', '==', 'asha')));
  });
});

describe('posts: edit and hide', () => {
  it('the author edits text; nobody else does', async () => {
    await assertSucceeds(patch(s.db('asha'), 'posts/p1', { text: 'Edited: it flowered twice.' }));
    await assertFails(patch(s.db('kabir'), 'posts/p1', { text: 'Kabir was here' }));
    await assertFails(patch(s.db('zoya'), 'posts/p1', { text: 'Admin edit' }));
  });

  it('the author cannot change by, hidden or createdAt, nor post under another name', async () => {
    const db = s.db('asha');
    await assertFails(patch(db, 'posts/p1', { by: 'kabir' }));
    await assertFails(patch(db, 'posts/p1', { hidden: true }));
    await assertFails(patch(db, 'posts/p2', { hidden: false }));
    await assertFails(patch(db, 'posts/p1', { createdAt: 1 }));
    await assertFails(patch(db, 'posts/p1', { byName: 'Kabir Sen' }));
  });

  it('only the admin changes hidden, and nothing else with it', async () => {
    await assertSucceeds(patch(s.db('zoya'), 'posts/p1', { hidden: true }));
    await assertSucceeds(patch(s.db('zoya'), 'posts/p2', { hidden: false }));
    await assertFails(patch(s.db('zoya'), 'posts/p3', { hidden: true, text: 'also this' }));
    await assertFails(patch(s.db('kabir'), 'posts/p3', { hidden: true }));
  });
});

describe('posts: delete', () => {
  it('the author or an admin deletes; another member does not', async () => {
    await assertFails(del(s.db('kabir'), 'posts/p1'));
    await assertSucceeds(del(s.db('asha'), 'posts/p1'));
    await assertSucceeds(del(s.db('zoya'), 'posts/p3'));
  });
});

describe('comments', () => {
  it('a member comments as themselves, at most 300 characters', async () => {
    await assertSucceeds(set(s.db('kabir'), 'posts/p1/comments/n1', comment('n1', 'kabir', { text: 'y'.repeat(300) })));
    await assertFails(set(s.db('kabir'), 'posts/p1/comments/n2', comment('n2', 'kabir', { text: 'y'.repeat(301) })));
    await assertFails(set(s.db('kabir'), 'posts/p1/comments/n2', comment('n2', 'kabir', { byName: 'Asha Rao' })));
    await assertFails(set(s.db('kabir'), 'posts/p1/comments/n2', comment('n2', 'asha')));
    await assertFails(set(s.db('kabir'), 'posts/p1/comments/n2', comment('n2', 'kabir', { hidden: true })));
    await assertFails(set(s.db('kabir'), 'posts/nope/comments/n2', comment('n2', 'kabir')));
    await assertFails(set(s.db('meher'), 'posts/p1/comments/n2', comment('n2', 'meher')));
  });

  it('members read visible comments with a hidden == false query', async () => {
    const rows = await assertSucceeds(list(s.db('kabir'), 'posts/p1/comments', fs.where('hidden', '==', false), fs.orderBy('createdAt', 'asc')));
    expect(rows.docs.map((d) => d.id)).toEqual(['c1']);
    await assertSucceeds(count(s.db('kabir'), 'posts/p1/comments', fs.where('hidden', '==', false)));
    await assertFails(get(s.db('kabir'), 'posts/p1/comments/c2'));
    await assertSucceeds(get(s.db('ravi'), 'posts/p1/comments/c2'));
    await assertFails(list(s.db('kabir'), 'posts/p1/comments'));
    await assertFails(list(s.db('meher'), 'posts/p1/comments', fs.where('hidden', '==', false)));
  });

  it('the post’s author lists every comment under the post, hidden ones included', async () => {
    const rows = await assertSucceeds(list(s.db('asha'), 'posts/p1/comments'));
    expect(rows.docs.map((d) => d.id).sort()).toEqual(['c1', 'c2']);
  });

  it('the author edits their comment; hidden changes only by an admin', async () => {
    await assertSucceeds(patch(s.db('kabir'), 'posts/p1/comments/c1', { text: 'Edited' }));
    await assertFails(patch(s.db('asha'), 'posts/p1/comments/c1', { text: 'Not mine' }));
    await assertFails(patch(s.db('kabir'), 'posts/p1/comments/c1', { hidden: true }));
    await assertFails(patch(s.db('kabir'), 'posts/p1/comments/c1', { by: 'ravi' }));
    await assertSucceeds(patch(s.db('zoya'), 'posts/p1/comments/c1', { hidden: true }));
    await assertFails(patch(s.db('zoya'), 'posts/p1/comments/c1', { text: 'Admin edit' }));
  });

  it('the commenter, the post’s author and an admin delete; nobody else', async () => {
    await assertFails(del(s.db('ravi'), 'posts/p1/comments/c1'));
    await assertFails(del(s.db('asha'), 'posts/p3/comments/c3'));
    await assertSucceeds(del(s.db('asha'), 'posts/p1/comments/c1'));
    await assertSucceeds(del(s.db('kabir'), 'posts/p3/comments/c3'));
    await assertSucceeds(del(s.db('zoya'), 'posts/p3/comments/c4'));
  });
});

describe('likes', () => {
  it('a member likes as themselves only', async () => {
    await assertSucceeds(set(s.db('ravi'), 'posts/p1/likes/ravi', like('ravi')));
    await assertFails(set(s.db('ravi'), 'posts/p1/likes/nina', like('nina')));
    await assertFails(set(s.db('ravi'), 'posts/p3/likes/ravi', like('nina')));
    await assertFails(set(s.db('ravi'), 'posts/p3/likes/ravi', { ...like('ravi'), weight: 5 }));
    await assertFails(set(s.db('ravi'), 'posts/nope/likes/ravi', like('ravi')));
    await assertFails(set(s.db('meher'), 'posts/p1/likes/meher', like('meher')));
  });

  it('a like is not rewritten in place', async () => {
    await assertFails(set(s.db('kabir'), 'posts/p1/likes/kabir', { by: 'kabir', at: 2 }));
  });

  it('members read and count likes; a non-member does not', async () => {
    const n = await assertSucceeds(count(s.db('ravi'), 'posts/p3/likes'));
    expect(n.data().count).toBe(2);
    await assertFails(list(s.db('meher'), 'posts/p3/likes'));
  });

  it('the liker and the post’s author delete a like; nobody else', async () => {
    await assertFails(del(s.db('ravi'), 'posts/p1/likes/kabir'));
    await assertFails(del(s.db('asha'), 'posts/p3/likes/kabir'));
    await assertSucceeds(del(s.db('asha'), 'posts/p1/likes/kabir'));
    await assertSucceeds(del(s.db('kabir'), 'posts/p3/likes/kabir'));
  });
});

describe('collection groups: only your own', () => {
  it('likes and comments by the caller, and nothing wider', async () => {
    const likes = await assertSucceeds(group(s.db('kabir'), 'likes', fs.where('by', '==', 'kabir')));
    expect(likes.size).toBe(2);
    const comments = await assertSucceeds(group(s.db('kabir'), 'comments', fs.where('by', '==', 'kabir')));
    expect(comments.size).toBe(2);
    await assertFails(group(s.db('kabir'), 'likes'));
    await assertFails(group(s.db('kabir'), 'comments'));
    await assertFails(group(s.db('kabir'), 'likes', fs.where('by', '==', 'asha')));
    await assertFails(group(s.db('kabir'), 'comments', fs.where('by', '==', 'asha')));
    await assertFails(group(s.db('meher'), 'likes', fs.where('by', '==', 'meher')));
  });
});
