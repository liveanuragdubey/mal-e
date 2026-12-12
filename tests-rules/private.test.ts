// Check 2: everything under users/{uid}, stats/{uid} and every private photo is the owner's alone.
// Four callers each time: the owner (asha), another member (kabir), a signed-in non-member (meher), signed out.
import { describe, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  careEvent,
  del,
  get,
  healthRecord,
  list,
  observation,
  patch,
  photo,
  plant,
  profile,
  set,
  space,
  stats,
  useRulesSuite,
  fs,
  type Who,
} from './helpers';

const OWNED: [string, object][] = [
  ['users/asha', profile('asha')],
  ['users/asha/spaces/s1', space('s1')],
  ['users/asha/plants/p1', plant('p1')],
  ['users/asha/events/e1', careEvent('e1')],
  ['users/asha/observations/o1', observation('o1')],
  ['users/asha/health/h1', healthRecord('h1')],
  ['stats/asha', stats()],
];

const s = useRulesSuite(() => ({
  ...Object.fromEntries(OWNED),
  'photos/asha_0': photo('asha_0', 'asha'),
}));

const others: (Who | 'anon')[] = ['kabir', 'meher', 'anon'];
const dbOf = (who: Who | 'anon') => (who === 'anon' ? s.anon() : s.db(who));

describe('users/{uid}, everything under it, and stats/{uid}', () => {
  for (const [path, doc] of OWNED) {
    it(`${path}: the owner reads, writes and deletes`, async () => {
      const db = s.db('asha');
      await assertSucceeds(get(db, path));
      await assertSucceeds(set(db, path, doc));
      await assertSucceeds(del(db, path));
      await assertSucceeds(set(db, path, doc));
    });

    for (const who of others) {
      it(`${path}: ${who} can neither read, write nor delete`, async () => {
        const db = dbOf(who);
        await assertFails(get(db, path));
        await assertFails(set(db, path, doc));
        await assertFails(del(db, path));
      });
    }
  }

  it('another member cannot list or query a person’s records', async () => {
    for (const col of ['spaces', 'plants', 'events', 'observations', 'health']) {
      await assertFails(list(s.db('kabir'), `users/asha/${col}`));
    }
    await assertFails(list(s.db('kabir'), 'users/asha/events', fs.where('plantId', '==', 'p1'), fs.orderBy('at', 'desc')));
    await assertSucceeds(list(s.db('asha'), 'users/asha/events', fs.where('plantId', '==', 'p1'), fs.orderBy('at', 'desc')));
  });

  it('no one writes another person’s records, even shaped as their own', async () => {
    await assertFails(set(s.db('kabir'), 'users/asha/plants/p9', plant('p9')));
    await assertFails(set(s.db('kabir'), 'users/asha', { ...profile('asha'), uid: 'kabir' }));
  });

  it('the admin cannot read a person’s garden; the admin reads stats only', async () => {
    const zoya = s.db('zoya');
    for (const [path] of OWNED.filter(([p]) => p.startsWith('users/'))) await assertFails(get(zoya, path));
    await assertSucceeds(get(zoya, 'stats/asha'));
    await assertSucceeds(list(zoya, 'stats'));
    await assertFails(set(zoya, 'stats/asha', stats()));
    await assertFails(list(s.db('kabir'), 'stats'));
  });

  it('field checks: types, lengths, status and kind values', async () => {
    const db = s.db('asha');
    await assertFails(set(db, 'users/asha/plants/p2', { ...plant('p2'), status: 'dead' }));
    await assertFails(set(db, 'users/asha/plants/p2', { ...plant('p2'), id: 'p3' }));
    await assertFails(set(db, 'users/asha/plants/p2', { ...plant('p2'), waterAdjDays: 'two' }));
    await assertFails(set(db, 'users/asha/events/e2', { ...careEvent('e2'), kind: 'dance' }));
    // s46: a skip or a late watering records the change it made to the gap as a number.
    await assertFails(set(db, 'users/asha/events/e2', { ...careEvent('e2'), kind: 'skip-wet', adj: 'one' }));
    await assertSucceeds(set(db, 'users/asha/events/e3', { ...careEvent('e3'), kind: 'skip-wet', adj: 1 }));
    await assertFails(set(db, 'users/asha/spaces/s2', { ...space('s2'), name: 'x'.repeat(101) }));
    await assertFails(set(db, 'users/asha/spaces/s2', { ...space('s2'), facing: 'up' }));
    // A space's rectangle on the floor plan is four fractions of the picture.
    await assertSucceeds(set(db, 'users/asha/spaces/s3', { ...space('s3'), planArea: { x: 0.1, y: 0.2, w: 0.3, h: 0.25 } }));
    await assertFails(set(db, 'users/asha/spaces/s2', { ...space('s2'), planArea: { x: 0.1, y: 0.2, w: 3, h: 0.25 } }));
    await assertFails(set(db, 'users/asha/spaces/s2', { ...space('s2'), planArea: 'top left' }));
    // 12 Dec 2026: a plant outside the catalogue may carry the AI-written care guide Photo help gave it.
    const guide = { from: 'photo-ai', at: 5, botanical: 'Ocimum gratissimum', care: { hindi: '', group: 'edible', kind: 'herb', water: { text: 'w', why: 'y', everyDays: { summer: 1, monsoon: 3, autumn: 2, winter: 4 } } } };
    await assertSucceeds(set(db, 'users/asha/plants/p4', { ...plant('p4'), catalogId: null, customName: 'Van tulsi', guide }));
    await assertFails(set(db, 'users/asha/plants/p5', { ...plant('p5'), catalogId: null, customName: 'Van tulsi', guide: { ...guide, from: 'web' } }));
    await assertFails(set(db, 'users/asha/plants/p5', { ...plant('p5'), catalogId: null, customName: 'Van tulsi', guide: { ...guide, care: 'water daily' } }));
    await assertFails(set(db, 'users/asha/plants/p5', { ...plant('p5'), catalogId: null, customName: 'Van tulsi', guide: { ...guide, extra: 1 } }));
    await assertFails(set(s.db('kabir'), 'users/asha/plants/p6', { ...plant('p6'), catalogId: null, customName: 'Van tulsi', guide }));
    await assertFails(set(db, 'users/asha/observations/o2', { ...observation('o2'), mark: 'dark' }));
    await assertFails(set(db, 'users/asha/health/h2', { ...healthRecord('h2'), mode: 'guess' }));
    await assertFails(set(db, 'users/asha', { ...profile('asha'), uid: 'kabir' }));
    await assertFails(set(db, 'users/asha', { ...profile('asha'), city: { id: 'x', name: 'X', state: 'Y', lat: 1, lng: 2, zone: 'moon' } }));
    await assertFails(set(db, 'stats/asha', { ...stats(), have: -1 }));
    await assertFails(set(db, 'stats/asha', { ...stats(), plants: ['p1'] }));
    await assertSucceeds(patch(db, 'users/asha', { consentAt: null, analyticsOn: null, planPhotoId: 'asha_3' }));
    await assertSucceeds(patch(db, 'users/asha/plants/p1', { waterAdjDays: 2, updatedAt: 2 }));
  });

  it('a subcollection the contract does not name is refused, even for the owner', async () => {
    await assertFails(set(s.db('asha'), 'users/asha/secrets/x', { a: 1 }));
  });
});

describe('private photos', () => {
  it('the owner reads, writes a new slot and deletes', async () => {
    const db = s.db('asha');
    await assertSucceeds(get(db, 'photos/asha_0'));
    await assertSucceeds(set(db, 'photos/asha_1', photo('asha_1', 'asha')));
    await assertSucceeds(del(db, 'photos/asha_1'));
  });

  for (const who of others) {
    it(`${who} can neither read, write nor delete a private photo`, async () => {
      const db = dbOf(who);
      await assertFails(get(db, 'photos/asha_0'));
      await assertFails(set(db, 'photos/asha_2', photo('asha_2', 'asha')));
      await assertFails(del(db, 'photos/asha_0'));
      await assertFails(list(db, 'photos', fs.where('owner', '==', 'asha')));
    });
  }

  it('the admin cannot read a private photo that is not a request', async () => {
    await assertFails(get(s.db('zoya'), 'photos/asha_0'));
  });
});
