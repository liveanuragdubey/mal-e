// Check 6 (Delete my account): with only the rules' help, a person finds and deletes every document they
// own, own taps included, and the comments and likes others left under their posts, takes their name off
// enquiries they referred, and deletes members/{uid} last. Today's meter stays (the admin's cleanup).
// The queries are the ones in tests-rules/QUERIES.md that s21's deleteEverything makes.
// s61: the feedback step (src/settings/deleteAll.ts): her messages and their chunks go, chunks first;
// her count stays while it is younger than a day, for the admin's cleanup of leavers.
import { describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  bytes,
  careEvent,
  comment,
  del,
  enquiry,
  fs,
  get,
  group,
  healthRecord,
  like,
  list,
  listing,
  NAMES,
  observation,
  patch,
  photo,
  plant,
  post,
  profile,
  seller,
  set,
  space,
  stats,
  T,
  tap,
  today,
  useRulesSuite,
} from './helpers';

const DAY = today();

// s61: feedback documents, built here (not from tests-rules/feedback.test.ts) as the function stores them.
const FA = 'AAAAAAAAAAAAAAAAAAA1';
const FB = 'AAAAAAAAAAAAAAAAAAA2';
const FK = 'KKKKKKKKKKKKKKKKKKK1';
const CHUNK = 716_800;
const feedbackMsg = (id: string, sender: 'asha' | 'kabir', files: { name: string; type: string; bytes: number; chunks: number }[]) => ({
  id,
  senderUid: sender,
  senderName: NAMES[sender],
  senderEmail: `${sender}@example.com`,
  senderEmailVerified: true,
  sentAt: fs.Timestamp.fromMillis(T),
  subject: 'Leaves going yellow',
  text: 'Some text',
  docJson: '',
  appVersion: '0.9.1',
  userAgent: 'TestPhone/1.0',
  files,
  schema: 1,
});
const feedbackChunk = (file: number, chunk: number, n: number) => ({ file, chunk, data: bytes(n) });
/** The count as the function writes it; `lastMs` decides whether a day has passed. */
const feedbackRate = (id: string, lastMs: number) => ({
  last: fs.Timestamp.fromMillis(lastMs),
  day: fs.Timestamp.fromMillis(Math.floor(lastMs / 86_400_000) * 86_400_000),
  n: 1,
  id,
});

const s = useRulesSuite(() => ({
  // Asha's own records.
  'users/asha': profile('asha'),
  'users/asha/spaces/s1': space('s1'),
  'users/asha/plants/p1': plant('p1'),
  'users/asha/plants/p2': plant('p2'),
  'users/asha/events/e1': careEvent('e1'),
  'users/asha/observations/o1': observation('o1'),
  'users/asha/health/h1': healthRecord('h1'),
  'stats/asha': stats(),
  'photos/asha_0': photo('asha_0', 'asha'),
  'photos/asha_1': photo('asha_1', 'asha', { kind: 'post', visibility: 'members' }),
  'photos/asha_2': photo('asha_2', 'asha', { kind: 'request' }),
  [`meters/asha/days/${DAY - 2}`]: { count: 3 },
  [`meters/asha/days/${DAY}`]: { count: 1 },
  'plantRequests/r1': { id: 'r1', by: 'asha', name: 'Kadi patta', photoId: 'asha_2', status: 'new', createdAt: T, updatedAt: T },
  'reports/rp1': { id: 'rp1', by: 'asha', targetType: 'guide', targetId: 'about', reason: 'General', status: 'open', createdAt: T },
  // Her posts, with what others left under them (one hidden comment too).
  'posts/pa': post('pa', 'asha', { photoId: 'asha_1' }),
  'posts/pb': post('pb', 'asha', { hidden: true }),
  'posts/pa/likes/kabir': like('kabir'),
  'posts/pa/likes/asha': like('asha'),
  'posts/pa/comments/c1': comment('c1', 'kabir'),
  'posts/pa/comments/c2': comment('c2', 'ravi', { hidden: true }),
  'posts/pb/comments/c3': comment('c3', 'asha'),
  // What she left under someone else's post.
  'posts/pk': post('pk', 'kabir'),
  'posts/pk/likes/asha': like('asha'),
  'posts/pk/comments/c4': comment('c4', 'asha'),
  'posts/pk/comments/c5': comment('c5', 'kabir'),
  [`taps/pk_asha_${DAY}`]: tap('pk', 'asha', 'kabir'),
  [`taps/pa_kabir_${DAY}`]: tap('pa', 'kabir', 'asha'),
  // Her shop, and enquiries as seller, as buyer and as referrer.
  'sellers/asha': seller('asha'),
  'listings/la': listing('la', 'asha'),
  'sellers/kabir': seller('kabir', 'Kabir Pots'),
  'listings/lk': listing('lk', 'kabir', 'Kabir Pots'),
  'enquiries/q1': enquiry('q1', 'kabir', 'asha', { listingId: 'la' }),
  'enquiries/q2': enquiry('q2', 'asha', 'kabir', { listingId: 'lk' }),
  'enquiries/q3': enquiry('q3', 'ravi', 'kabir', { listingId: 'lk', ref: { postId: 'pa', by: 'asha' } }),
  // s61: two messages of hers, one with two files (the first in two chunks), and one of Kabir's.
  [`feedback/${FA}`]: feedbackMsg(FA, 'asha', [
    { name: 'leaf.jpg', type: 'image/jpeg', bytes: CHUNK + 10, chunks: 2 },
    { name: 'notes.txt', type: 'text/plain', bytes: 4, chunks: 1 },
  ]),
  [`feedback/${FA}/files/0-0`]: feedbackChunk(0, 0, CHUNK),
  [`feedback/${FA}/files/0-1`]: feedbackChunk(0, 1, 10),
  [`feedback/${FA}/files/1-0`]: feedbackChunk(1, 0, 4),
  [`feedback/${FB}`]: feedbackMsg(FB, 'asha', []),
  [`feedback/${FK}`]: feedbackMsg(FK, 'kabir', [{ name: 'pot.png', type: 'image/png', bytes: 3, chunks: 1 }]),
  [`feedback/${FK}/files/0-0`]: feedbackChunk(0, 0, 3),
  // Her count from a minute ago; Kabir's from a week ago.
  'feedbackRate/asha': feedbackRate(FB, Date.now() - 60_000),
  'feedbackRate/kabir': feedbackRate(FK, Date.now() - 7 * 86_400_000),
}));

const ids = (snap: fs.QuerySnapshot) => snap.docs.map((d) => d.ref.path);

/** What s21's deleteEverything does, as asha, through the rules. */
async function deleteEverything() {
  const db = s.db('asha');
  const gone = async (paths: string[]) => {
    for (const p of paths) await assertSucceeds(del(db, p));
  };

  // 1. Her own records, children first.
  for (const c of ['spaces', 'plants', 'events', 'observations', 'health']) {
    await gone(ids(await assertSucceeds(list(db, `users/asha/${c}`))));
  }
  // 2. Her posts: everything under each, then the post.
  for (const p of (await assertSucceeds(list(db, 'posts', fs.where('by', '==', 'asha')))).docs) {
    await gone(ids(await assertSucceeds(list(db, `posts/${p.id}/comments`))));
    await gone(ids(await assertSucceeds(list(db, `posts/${p.id}/likes`))));
    await gone([p.ref.path]);
  }
  // 3. Her comments and likes elsewhere (collection groups).
  await gone(ids(await assertSucceeds(group(db, 'comments', fs.where('by', '==', 'asha')))));
  await gone(ids(await assertSucceeds(group(db, 'likes', fs.where('by', '==', 'asha')))));
  // 4. Her taps; past meter days (today's stays).
  await gone(ids(await assertSucceeds(list(db, 'taps', fs.where('by', '==', 'asha')))));
  const days = (await assertSucceeds(list(db, 'meters/asha/days'))).docs;
  await gone(days.filter((d) => Number(d.id) < DAY).map((d) => d.ref.path));
  // 5. Shop: listings, seller profile, enquiries as buyer or seller, her name off referrals.
  await gone(ids(await assertSucceeds(list(db, 'listings', fs.where('seller', '==', 'asha')))));
  await gone(['sellers/asha']);
  await gone(ids(await assertSucceeds(list(db, 'enquiries', fs.where('buyer', '==', 'asha')))));
  await gone(ids(await assertSucceeds(list(db, 'enquiries', fs.where('seller', '==', 'asha')))));
  for (const e of (await assertSucceeds(list(db, 'enquiries', fs.where('ref.by', '==', 'asha')))).docs) {
    await assertSucceeds(patch(db, e.ref.path, { ref: fs.deleteField() }));
  }
  // 6. Requests, reports, photos, stats, profile.
  await gone(ids(await assertSucceeds(list(db, 'plantRequests', fs.where('by', '==', 'asha')))));
  await gone(ids(await assertSucceeds(list(db, 'reports', fs.where('by', '==', 'asha')))));
  await gone(ids(await assertSucceeds(list(db, 'photos', fs.where('owner', '==', 'asha')))));
  await gone(['stats/asha', 'users/asha']);
  // 7. Last: the marker for today's count (s44), while she is still a member, then the membership.
  await assertSucceeds(set(db, 'left/asha', { uid: 'asha', day: String(DAY) }));
  await gone(['members/asha']);
}

describe('Delete my account through the rules', () => {
  it('removes every document she owns and leaves only today’s meter', async () => {
    await deleteEverything();

    const left = async (col: string) => s.peekIds(col);
    for (const c of ['spaces', 'plants', 'events', 'observations', 'health']) expect(await left(`users/asha/${c}`)).toEqual([]);
    expect(await s.peek('users/asha')).toBeNull();
    expect(await s.peek('stats/asha')).toBeNull();
    expect(await s.peek('members/asha')).toBeNull();
    expect(await s.peek('sellers/asha')).toBeNull();
    expect(await left('photos')).toEqual([]);
    expect(await left('posts')).toEqual(['pk']);
    expect(await left('posts/pa/comments')).toEqual([]);
    expect(await left('posts/pa/likes')).toEqual([]);
    expect(await left('posts/pb/comments')).toEqual([]);
    expect(await left('posts/pk/comments')).toEqual(['c5']);
    expect(await left('posts/pk/likes')).toEqual([]);
    // Kabir's tap on her post stays with Kabir; her own tap is gone.
    expect(await left('taps')).toEqual([`pa_kabir_${DAY}`]);
    expect(await left('listings')).toEqual(['lk']);
    expect(await left('enquiries')).toEqual(['q3']);
    expect(await s.peek('enquiries/q3')).not.toHaveProperty('ref');
    expect(await left('plantRequests')).toEqual([]);
    expect(await left('reports')).toEqual([]);
    expect(await left('meters/asha/days')).toEqual([String(DAY)]);
    expect(await s.peek('left/asha')).toEqual({ uid: 'asha', day: String(DAY) });
  });

  it('members/{uid} must go last: without it nothing else can be deleted', async () => {
    const db = s.db('asha');
    await assertSucceeds(del(db, 'members/asha'));
    await assertFails(del(db, 'users/asha/plants/p1'));
    await assertFails(del(db, 'photos/asha_0'));
    await assertFails(del(db, 'posts/pa'));
    await assertFails(list(db, 'posts', fs.where('by', '==', 'asha')));
    await assertFails(get(db, 'users/asha'));
  });

  it('someone else cannot run it on her behalf', async () => {
    const db = s.db('kabir');
    await assertFails(list(db, 'users/asha/plants'));
    await assertFails(del(db, 'users/asha'));
    await assertFails(del(db, 'photos/asha_1'));
    await assertFails(del(db, 'posts/pa'));
    await assertFails(group(db, 'comments', fs.where('by', '==', 'asha')));
    await assertFails(del(db, `taps/pk_asha_${DAY}`));
    await assertFails(patch(db, 'enquiries/q3', { ref: fs.deleteField() }));
    await assertFails(del(db, 'members/asha'));
  });
});

describe('Delete my account through the rules: feedback (s61)', () => {
  /** The feedback step of deleteEverything, as asha: chunks named by each message, then the message, then the count. */
  async function deleteFeedback() {
    const db = s.db('asha');
    const mine = (await assertSucceeds(list(db, 'feedback', fs.where('senderUid', '==', 'asha')))).docs;
    expect(mine.map((d) => d.id).sort()).toEqual([FA, FB]);
    for (const m of mine) {
      const files = (m.data().files ?? []) as { chunks: number }[];
      for (let k = 0; k < files.length; k++) {
        for (let c = 0; c < files[k]!.chunks; c++) await assertSucceeds(del(db, `feedback/${m.id}/files/${k}-${c}`));
      }
      await assertSucceeds(del(db, m.ref.path));
    }
    // A count younger than a day is refused: leaving and coming back must not reset the day's five.
    await assertFails(del(db, 'feedbackRate/asha'));
  }

  it('a member with two messages and files runs Delete: nothing of hers is left but a count younger than a day', async () => {
    await deleteFeedback();
    expect(await s.peekIds('feedback')).toEqual([FK]);
    expect(await s.peekIds(`feedback/${FA}/files`)).toEqual([]);
    expect(await s.peekIds(`feedback/${FK}/files`)).toEqual(['0-0']);
    expect(await s.peek('feedbackRate/asha')).not.toBeNull();
    expect(await s.peek('feedbackRate/kabir')).not.toBeNull();
    // The rest of the run still goes through, the membership last.
    await deleteEverything();
    expect(await s.peek('members/asha')).toBeNull();
    // The admin's cleanup of leavers removes the count (clearLeftDays).
    await assertSucceeds(del(s.db('zoya'), 'feedbackRate/asha'));
    expect(await s.peek('feedbackRate/asha')).toBeNull();
  });

  it('a count a day old is hers to delete; a chunk already gone is fine while its message is there', async () => {
    await s.seed({ 'feedbackRate/asha': feedbackRate(FB, Date.now() - 25 * 3_600_000) });
    const db = s.db('asha');
    await assertSucceeds(del(db, `feedback/${FA}/files/0-0`));
    await assertSucceeds(del(db, `feedback/${FA}/files/0-0`));
    await assertSucceeds(del(db, 'feedbackRate/asha'));
  });

  it('chunks go before their message: once the message is gone its chunks cannot be removed by her', async () => {
    const db = s.db('asha');
    await assertSucceeds(del(db, `feedback/${FA}`));
    await assertFails(del(db, `feedback/${FA}/files/0-1`));
  });

  it('someone else cannot list, read or remove her messages, chunks or count', async () => {
    const db = s.db('kabir');
    await assertFails(list(db, 'feedback', fs.where('senderUid', '==', 'asha')));
    await assertFails(list(db, 'feedback'));
    await assertFails(get(db, `feedback/${FA}`));
    await assertFails(del(db, `feedback/${FA}`));
    await assertFails(get(db, `feedback/${FA}/files/0-0`));
    await assertFails(del(db, `feedback/${FA}/files/0-0`));
    await assertFails(del(db, 'feedbackRate/asha'));
    // Her own query without the senderUid filter is refused too: the rules cannot prove every row is hers.
    await assertFails(list(s.db('asha'), 'feedback'));
  });
});
