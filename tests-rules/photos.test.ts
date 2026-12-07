// Check 6 (photos) and s32's slot counts: create-only slots `${uid}_0` to `${uid}_59`, owner checked,
// size and kind checked; members see "members" photos; the admin sees "request" photos.
import { describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, bytes, count, del, fs, get, list, patch, photo, set, useRulesSuite } from './helpers';

const s = useRulesSuite(() => ({
  'photos/asha_0': photo('asha_0', 'asha'),
  'photos/asha_1': photo('asha_1', 'asha', { visibility: 'members', kind: 'post' }),
  'photos/asha_2': photo('asha_2', 'asha', { kind: 'request' }),
  'photos/kabir_0': photo('kabir_0', 'kabir'),
}));

describe('photos: create', () => {
  it('the owner creates a free slot, up to 320,000 bytes', async () => {
    const db = s.db('asha');
    await assertSucceeds(set(db, 'photos/asha_3', photo('asha_3', 'asha')));
    await assertSucceeds(set(db, 'photos/asha_4', photo('asha_4', 'asha', { bytes: bytes(320_000) })));
    await assertSucceeds(set(db, 'photos/asha_59', photo('asha_59', 'asha', { kind: 'listing', visibility: 'members' })));
  });

  it('a photo over 320,000 bytes is refused', async () => {
    await assertFails(set(s.db('asha'), 'photos/asha_3', photo('asha_3', 'asha', { bytes: bytes(320_001) })));
  });

  it('bytes that are not bytes are refused', async () => {
    await assertFails(set(s.db('asha'), 'photos/asha_3', photo('asha_3', 'asha', { bytes: 'aGVsbG8=' })));
  });

  it('a wrong owner is refused, in either direction', async () => {
    await assertFails(set(s.db('asha'), 'photos/asha_3', photo('asha_3', 'kabir')));
    await assertFails(set(s.db('asha'), 'photos/kabir_3', photo('kabir_3', 'asha')));
    await assertFails(set(s.db('asha'), 'photos/kabir_3', photo('kabir_3', 'kabir')));
  });

  it('an unknown kind or visibility is refused', async () => {
    await assertFails(set(s.db('asha'), 'photos/asha_3', photo('asha_3', 'asha', { kind: 'selfie' })));
    await assertFails(set(s.db('asha'), 'photos/asha_3', photo('asha_3', 'asha', { visibility: 'public' })));
  });

  it('an id outside asha_0 to asha_59 is refused', async () => {
    for (const id of ['asha_60', 'asha_99', 'asha_100', 'asha_00', 'asha_-1', 'asha_x', 'asha', 'asha_3_1', 'ashax_3', 'xasha_3']) {
      await assertFails(set(s.db('asha'), `photos/${id}`, photo(id, 'asha')));
    }
  });

  it('an id field that is not the document id is refused', async () => {
    await assertFails(set(s.db('asha'), 'photos/asha_3', photo('asha_4', 'asha')));
  });

  it('extra fields are refused', async () => {
    await assertFails(set(s.db('asha'), 'photos/asha_3', photo('asha_3', 'asha', { gps: '18.5,73.8' })));
  });

  it('an overwrite is refused: a taken slot stays as it was', async () => {
    const db = s.db('asha');
    await assertFails(set(db, 'photos/asha_0', photo('asha_0', 'asha')));
    await assertFails(patch(db, 'photos/asha_0', { visibility: 'members' }));
    expect((await s.peek('photos/asha_0'))?.visibility).toBe('private');
  });

  it('a non-member and signed out create nothing', async () => {
    await assertFails(set(s.db('meher'), 'photos/meher_0', photo('meher_0', 'meher')));
    await assertFails(set(s.anon(), 'photos/asha_3', photo('asha_3', 'asha')));
  });
});

describe('photos: read', () => {
  it('members read "members" photos; a non-member and signed out do not', async () => {
    await assertSucceeds(get(s.db('kabir'), 'photos/asha_1'));
    await assertFails(get(s.db('meher'), 'photos/asha_1'));
    await assertFails(get(s.anon(), 'photos/asha_1'));
  });

  it('the admin reads request photos, and no other private photo', async () => {
    await assertSucceeds(get(s.db('zoya'), 'photos/asha_2'));
    await assertFails(get(s.db('zoya'), 'photos/asha_0'));
    await assertFails(get(s.db('kabir'), 'photos/asha_2'));
  });
});

describe('photos: the slot counts (s32)', () => {
  const ids = Array.from({ length: 30 }, (_, n) => `asha_${n}`);

  it('the owner counts their photos, alone and with id in up to 30 slot ids', async () => {
    const db = s.db('asha');
    const all = await assertSucceeds(count(db, 'photos', fs.where('owner', '==', 'asha')));
    expect(all.data().count).toBe(3);
    const some = await assertSucceeds(count(db, 'photos', fs.where('owner', '==', 'asha'), fs.where('id', 'in', ids)));
    expect(some.data().count).toBe(3);
    await assertSucceeds(list(db, 'photos', fs.where('owner', '==', 'asha')));
  });

  it('the same counts with another person’s uid are refused', async () => {
    const db = s.db('kabir');
    await assertFails(count(db, 'photos', fs.where('owner', '==', 'asha')));
    await assertFails(count(db, 'photos', fs.where('owner', '==', 'asha'), fs.where('id', 'in', ids)));
    await assertFails(count(s.db('zoya'), 'photos', fs.where('owner', '==', 'asha')));
  });

  it('a count with no owner filter is refused', async () => {
    await assertFails(count(s.db('asha'), 'photos'));
    await assertFails(count(s.db('asha'), 'photos', fs.where('id', 'in', ids)));
  });
});

describe('photos: delete', () => {
  it('the owner and the admin delete; another member does not', async () => {
    await assertFails(del(s.db('kabir'), 'photos/asha_0'));
    await assertSucceeds(del(s.db('asha'), 'photos/asha_0'));
    await assertSucceeds(del(s.db('zoya'), 'photos/kabir_0'));
  });

  it('s39: the admin clears a request photo; another member, a non-member and signed out do not', async () => {
    await assertFails(del(s.db('kabir'), 'photos/asha_2'));
    await assertFails(del(s.db('meher'), 'photos/asha_2'));
    await assertFails(del(s.anon(), 'photos/asha_2'));
    await assertSucceeds(del(s.db('zoya'), 'photos/asha_2'));
    expect(await s.peek('photos/asha_2')).toBeNull();
  });
});
