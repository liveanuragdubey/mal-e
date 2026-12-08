// s23: the documents the feed writes, built by the same exported functions the screen calls
// (src/social/feed/docs.ts), checked against firestore.rules. No hand-written copy of a document here.
//   - a Like (buildLike) is accepted for a member and refused for a signed-in non-member
//   - a Comment (buildComment) likewise
//   - a post Report and a comment Report (buildPostReport, buildCommentReport) likewise
//   - the author deletes their own post along postDeletePaths (comments, likes, then the post);
//     a signed-in non-member deleting along the same paths is refused
import { describe, expect, it } from 'vitest';
import { buildComment, buildCommentReport, buildLike, buildPostReport, postDeletePaths } from '../src/social/feed/docs';
import { assertFails, assertSucceeds, comment, del, like, NAMES, post, set, useRulesSuite, type Who } from './helpers';

const s = useRulesSuite(() => ({
  'posts/p1': post('p1', 'asha'),
  'posts/p1/comments/c1': comment('c1', 'kabir'),
  'posts/p1/comments/c2': comment('c2', 'ravi', { hidden: true }),
  'posts/p1/likes/kabir': like('kabir'),
}));

const now = () => Date.now();
const commentBy = (who: Who, id: string) => buildComment({ id, by: who, byName: NAMES[who], text: '  What soil did you use?  ', now: now() })!;

describe('r2 feed: likes from buildLike', () => {
  it('a member likes a post; a signed-in non-member is refused', async () => {
    await assertSucceeds(set(s.db('nina'), 'posts/p1/likes/nina', buildLike('nina', now())));
    await assertFails(set(s.db('meher'), 'posts/p1/likes/meher', buildLike('meher', now())));
  });

  it('the liker removes their like; a non-member cannot', async () => {
    await assertSucceeds(del(s.db('kabir'), 'posts/p1/likes/kabir'));
    await assertFails(del(s.db('meher'), 'posts/p1/likes/kabir'));
  });
});

describe('r2 feed: comments from buildComment', () => {
  it('a member comments with their token name; a signed-in non-member is refused', async () => {
    const c = commentBy('nina', 'cn1');
    expect(c.text).toBe('What soil did you use?');
    await assertSucceeds(set(s.db('nina'), `posts/p1/comments/${c.id}`, c));
    const m = commentBy('meher', 'cm1');
    await assertFails(set(s.db('meher'), `posts/p1/comments/${m.id}`, m));
  });

  it('300 characters are accepted, and buildComment refuses 301 before any write', async () => {
    const c = buildComment({ id: 'cn2', by: 'nina', byName: NAMES.nina, text: 'x'.repeat(300), now: now() })!;
    await assertSucceeds(set(s.db('nina'), `posts/p1/comments/${c.id}`, c));
    expect(buildComment({ id: 'cn3', by: 'nina', byName: NAMES.nina, text: 'x'.repeat(301), now: now() })).toBeNull();
  });
});

describe('r2 feed: reports from buildPostReport and buildCommentReport', () => {
  it('a member reports a post and a comment; a signed-in non-member is refused', async () => {
    const r = buildPostReport({ id: 'rp1', by: 'nina', postId: 'p1', reason: 'Not about plants', now: now() })!;
    await assertSucceeds(set(s.db('nina'), `reports/${r.id}`, r));
    const rc = buildCommentReport({ id: 'rc1', by: 'nina', postId: 'p1', commentId: 'c1', reason: 'Spam', now: now() })!;
    expect(rc.targetId).toBe('p1/c1');
    await assertSucceeds(set(s.db('nina'), `reports/${rc.id}`, rc));

    const m = buildPostReport({ id: 'rp2', by: 'meher', postId: 'p1', reason: 'Not about plants', now: now() })!;
    await assertFails(set(s.db('meher'), `reports/${m.id}`, m));
    const mc = buildCommentReport({ id: 'rc2', by: 'meher', postId: 'p1', commentId: 'c1', reason: 'Spam', now: now() })!;
    await assertFails(set(s.db('meher'), `reports/${mc.id}`, mc));
  });
});

describe('r2 feed: the author deletes their own post along postDeletePaths', () => {
  const steps = postDeletePaths('p1', ['c1', 'c2'], ['kabir']);

  it('lists comments, likes, then the post', () => {
    expect(steps).toEqual(['posts/p1/comments/c1', 'posts/p1/comments/c2', 'posts/p1/likes/kabir', 'posts/p1']);
  });

  it('a signed-in non-member is refused at every step', async () => {
    for (const path of steps) await assertFails(del(s.db('meher'), path));
  });

  it('the author removes each in order, hidden comments included', async () => {
    for (const path of steps) await assertSucceeds(del(s.db('asha'), path));
    expect(await s.peek('posts/p1')).toBeNull();
    expect(await s.peekIds('posts/p1/comments')).toEqual([]);
    expect(await s.peekIds('posts/p1/likes')).toEqual([]);
  });
});
