// Check 3: joining needs an active invite; invites stay with the admin; admins/{uid} is get-own only;
// a signed-in non-member reads and writes nothing but the one join attempt; an admin without a members
// document is let in.
import { describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  comment,
  count,
  del,
  enquiry,
  fs,
  get,
  group,
  like,
  list,
  listing,
  photo,
  plant,
  post,
  profile,
  seller,
  set,
  stats,
  tap,
  today,
  T,
  useRulesSuite,
} from './helpers';

const DAY = today();

const s = useRulesSuite(() => ({
  'users/asha': profile('asha'),
  // meher once had a profile (for example from before an invite was withdrawn): she still cannot read it.
  'users/meher': profile('meher'),
  'users/meher/plants/p1': plant('p1'),
  'stats/meher': stats(),
  'photos/meher_0': photo('meher_0', 'meher'),
  'photos/asha_1': photo('asha_1', 'asha', { visibility: 'members' }),
  [`meters/asha/days/${DAY}`]: { count: 1 },
  [`meters/_all/days/${DAY}`]: { count: 1 },
  'plantRequests/r1': { id: 'r1', by: 'asha', name: 'Kadi patta', status: 'new', createdAt: T, updatedAt: T },
  'catalogExtra/x1': { id: 'x1', names: { en: 'Kadi patta' } },
  'reports/rp1': { id: 'rp1', by: 'asha', targetType: 'guide', targetId: 'tulsi', reason: 'Water: too often', status: 'open', createdAt: T },
  'posts/p1': post('p1', 'asha'),
  'posts/p1/likes/asha': like('asha'),
  'posts/p1/comments/c1': comment('c1', 'asha'),
  'sellers/asha': seller('asha'),
  'listings/l1': listing('l1', 'asha'),
  'enquiries/e1': enquiry('e1', 'kabir', 'asha'),
  [`taps/p1_kabir_${DAY}`]: tap('p1', 'kabir', 'asha'),
  'appState/vision': { paused: 'credits', at: T },
}));

describe('members/{uid}: joining', () => {
  it('a signed-in person joins with an active invite code', async () => {
    await assertSucceeds(set(s.db('meher'), 'members/meher', { code: 'GREEN1', joinedAt: T }));
  });

  it('an inactive code, a missing code, an empty code or extra fields are refused', async () => {
    const db = s.db('meher');
    await assertFails(set(db, 'members/meher', { code: 'OLD1', joinedAt: T }));
    await assertFails(set(db, 'members/meher', { code: 'NOPE42', joinedAt: T }));
    await assertFails(set(db, 'members/meher', { code: '', joinedAt: T }));
    await assertFails(set(db, 'members/meher', { joinedAt: T }));
    await assertFails(set(db, 'members/meher', { code: 'GREEN1', joinedAt: T, role: 'admin' }));
  });

  it('only that uid may create the document; signed out may not', async () => {
    await assertFails(set(s.db('meher'), 'members/ghost', { code: 'GREEN1', joinedAt: T }));
    await assertFails(set(s.db('asha'), 'members/meher', { code: 'GREEN1', joinedAt: T }));
    await assertFails(set(s.anon(), 'members/meher', { code: 'GREEN1', joinedAt: T }));
  });

  it('no update: a member cannot rewrite their own members document', async () => {
    await assertFails(set(s.db('asha'), 'members/asha', { code: 'GREEN1', joinedAt: T + 1 }));
  });

  it('the owner reads and deletes their own; another member does neither', async () => {
    await assertSucceeds(get(s.db('asha'), 'members/asha'));
    await assertFails(get(s.db('kabir'), 'members/asha'));
    await assertFails(list(s.db('kabir'), 'members'));
    await assertFails(del(s.db('kabir'), 'members/asha'));
    await assertSucceeds(del(s.db('asha'), 'members/asha'));
  });

  it('the admin counts members', async () => {
    const snap = await assertSucceeds(count(s.db('zoya'), 'members'));
    expect(snap.data().count).toBe(4);
  });
});

describe('invites/{code}: the admin only', () => {
  for (const who of ['asha', 'meher'] as const) {
    it(`${who} can never read, list or write an invite`, async () => {
      const db = s.db(who);
      await assertFails(get(db, 'invites/GREEN1'));
      await assertFails(get(db, 'invites/NOPE42'));
      await assertFails(list(db, 'invites'));
      await assertFails(set(db, 'invites/MINE1', { active: true }));
      await assertFails(set(db, 'invites/OLD1', { active: true }));
      await assertFails(del(db, 'invites/GREEN1'));
    });
  }

  it('signed out can never read an invite', async () => {
    await assertFails(get(s.anon(), 'invites/GREEN1'));
    await assertFails(list(s.anon(), 'invites'));
  });

  it('the admin reads, creates and switches invites off', async () => {
    const db = s.db('zoya');
    await assertSucceeds(get(db, 'invites/GREEN1'));
    await assertSucceeds(list(db, 'invites'));
    await assertSucceeds(set(db, 'invites/MONSOON7', { active: true }));
    await assertSucceeds(set(db, 'invites/GREEN1', { active: false }));
    await assertFails(set(db, 'invites/BAD1', { active: 'yes' }));
  });
});

describe('admins/{uid}: get your own, nothing else', () => {
  it('a caller gets only their own admins document', async () => {
    const asha = await assertSucceeds(get(s.db('asha'), 'admins/asha'));
    expect(asha.exists()).toBe(false);
    const zoya = await assertSucceeds(get(s.db('zoya'), 'admins/zoya'));
    expect(zoya.exists()).toBe(true);
    await assertFails(get(s.db('asha'), 'admins/zoya'));
    await assertFails(get(s.anon(), 'admins/zoya'));
  });

  it('no client lists or writes admins, the admin included', async () => {
    for (const who of ['asha', 'meher', 'zoya'] as const) {
      await assertFails(list(s.db(who), 'admins'));
      await assertFails(set(s.db(who), `admins/${who}`, {}));
    }
    await assertFails(del(s.db('zoya'), 'admins/zoya'));
    await assertFails(set(s.db('zoya'), 'admins/asha', {}));
  });
});

describe('a signed-in caller with no members document', () => {
  it('reads nothing, on every path (only the two look-ups of their own empty documents answer)', async () => {
    const db = s.db('meher');
    const reads: [string, () => Promise<unknown>][] = [
      ['users/meher', () => get(db, 'users/meher')],
      ['users/meher/plants/p1', () => get(db, 'users/meher/plants/p1')],
      ['users/meher/plants', () => list(db, 'users/meher/plants')],
      ['users/asha', () => get(db, 'users/asha')],
      ['stats/meher', () => get(db, 'stats/meher')],
      ['photos/meher_0', () => get(db, 'photos/meher_0')],
      ['photos/asha_1', () => get(db, 'photos/asha_1')],
      ['photos by owner', () => list(db, 'photos', fs.where('owner', '==', 'meher'))],
      ['photos count', () => count(db, 'photos', fs.where('owner', '==', 'meher'))],
      ['own meter', () => get(db, `meters/meher/days/${DAY}`)],
      ['_all meter', () => get(db, `meters/_all/days/${DAY}`)],
      ['plantRequests', () => get(db, 'plantRequests/r1')],
      ['catalogExtra', () => get(db, 'catalogExtra/x1')],
      ['catalogExtra list', () => list(db, 'catalogExtra')],
      ['reports', () => get(db, 'reports/rp1')],
      ['posts', () => get(db, 'posts/p1')],
      ['feed', () => list(db, 'posts', fs.where('hidden', '==', false), fs.orderBy('createdAt', 'desc'))],
      ['likes', () => list(db, 'posts/p1/likes')],
      ['comments', () => list(db, 'posts/p1/comments', fs.where('hidden', '==', false))],
      ['likes group', () => group(db, 'likes', fs.where('by', '==', 'meher'))],
      ['comments group', () => group(db, 'comments', fs.where('by', '==', 'meher'))],
      ['sellers', () => get(db, 'sellers/asha')],
      ['listings', () => get(db, 'listings/l1')],
      ['enquiries', () => list(db, 'enquiries', fs.where('buyer', '==', 'meher'))],
      ['taps', () => list(db, 'taps', fs.where('by', '==', 'meher'))],
      ['appState', () => get(db, 'appState/vision')],
      ['invites', () => get(db, 'invites/GREEN1')],
      ['members of others', () => get(db, 'members/asha')],
      ['admins of others', () => get(db, 'admins/zoya')],
    ];
    for (const [what, read] of reads) {
      await assertFails(read()).catch((e: unknown) => {
        throw new Error(`meher could read ${what}: ${String(e)}`);
      });
    }

    // The gate's two look-ups answer "no document" and reveal nothing else.
    expect((await assertSucceeds(get(db, 'members/meher'))).exists()).toBe(false);
    expect((await assertSucceeds(get(db, 'admins/meher'))).exists()).toBe(false);
  });

  it('writes nothing, on every path, but the invite attempt', async () => {
    const db = s.db('meher');
    const writes: (() => Promise<unknown>)[] = [
      () => set(db, 'users/meher', profile('meher')),
      () => set(db, 'users/meher/plants/p2', plant('p2')),
      () => del(db, 'users/meher/plants/p1'),
      () => del(db, 'users/meher'),
      () => set(db, 'stats/meher', stats()),
      () => set(db, 'photos/meher_1', photo('meher_1', 'meher')),
      () => del(db, 'photos/meher_0'),
      () => set(db, `meters/meher/days/${DAY}`, { count: 1 }),
      () => set(db, 'plantRequests/r2', { id: 'r2', by: 'meher', name: 'Mogra', status: 'new', createdAt: T, updatedAt: T }),
      () => set(db, 'reports/rp2', { id: 'rp2', by: 'meher', targetType: 'guide', targetId: 'tulsi', reason: 'Wrong', status: 'open', createdAt: T }),
      () => set(db, 'catalogExtra/x2', { id: 'x2' }),
      () => set(db, 'posts/p2', post('p2', 'meher')),
      () => set(db, 'posts/p1/likes/meher', like('meher')),
      () => set(db, 'posts/p1/comments/c2', { ...comment('c2', 'asha'), by: 'meher', byName: 'Meher Das' }),
      () => set(db, 'sellers/meher', { ...seller('asha'), uid: 'meher' }),
      () => set(db, 'enquiries/e2', { ...enquiry('e2', 'kabir', 'asha'), buyer: 'meher', buyerName: 'Meher Das' }),
      () => set(db, `taps/p1_meher_${DAY}`, { ...tap('p1', 'kabir', 'asha'), id: `p1_meher_${DAY}`, by: 'meher' }),
      () => set(db, 'appState/vision', { paused: 'key', at: Date.now() }),
      () => set(db, 'invites/MEHER1', { active: true }),
      () => del(db, 'members/meher'),
    ];
    for (const [i, write] of writes.entries()) {
      await assertFails(write()).catch((e: unknown) => {
        throw new Error(`meher's write ${i} was let through: ${String(e)}`);
      });
    }
    // The batch the server function commits is refused too.
    const batch = fs.writeBatch(db);
    batch.set(fs.doc(db, `meters/meher/days/${DAY}`), { count: 1 });
    batch.set(fs.doc(db, `meters/_all/days/${DAY}`), { count: 2 });
    await assertFails(batch.commit());

    await assertSucceeds(set(db, 'members/meher', { code: 'GREEN1', joinedAt: T }));
  });

  it('after joining, the same person is let in', async () => {
    const db = s.db('meher');
    await assertSucceeds(set(db, 'members/meher', { code: 'GREEN1', joinedAt: T }));
    await assertSucceeds(get(db, 'users/meher'));
    await assertSucceeds(set(db, 'users/meher/plants/p2', plant('p2')));
  });
});

describe('an admin with no members document is let in', () => {
  it('reads and writes their own records and posts like a member', async () => {
    const db = s.db('zoya');
    await assertSucceeds(set(db, 'users/zoya', profile('zoya')));
    await assertSucceeds(get(db, 'users/zoya'));
    await assertSucceeds(set(db, 'users/zoya/plants/p1', plant('p1')));
    await assertSucceeds(set(db, 'photos/zoya_0', photo('zoya_0', 'zoya')));
    await assertSucceeds(set(db, 'posts/pz', post('pz', 'zoya')));
    await assertSucceeds(list(db, 'posts', fs.where('hidden', '==', false), fs.orderBy('createdAt', 'desc')));
  });
});
