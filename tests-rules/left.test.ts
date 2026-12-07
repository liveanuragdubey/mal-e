// s44 (harm-r2-1): left/{uid}, the marker Delete my account leaves for the day's photo count.
// Create only by the owner while a member, with keys exactly uid and day, uid equal to the document id
// and day equal to today's meter day id; read, list and delete only by an admin; no update. The admin's
// cleanup then deletes a past marker's meter day and the marker.
import { describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, del, fs, get, list, set, today, useRulesSuite } from './helpers';

const DAY = today();
const day = (d = DAY) => String(d);
const mark = (uid: string, d: unknown = day()) => ({ uid, day: d });

const s = useRulesSuite();

describe('left: create', () => {
  it('a member writes their own marker for today', async () => {
    await assertSucceeds(set(s.db('asha'), 'left/asha', mark('asha')));
    expect(await s.peek('left/asha')).toEqual({ uid: 'asha', day: day() });
  });

  it('another day, a number for the day, extra or missing keys, or another uid are refused', async () => {
    const db = s.db('asha');
    await assertFails(set(db, 'left/asha', mark('asha', day(DAY - 1))));
    await assertFails(set(db, 'left/asha', mark('asha', day(DAY + 1))));
    await assertFails(set(db, 'left/asha', mark('asha', DAY)));
    await assertFails(set(db, 'left/asha', { ...mark('asha'), at: 1 }));
    await assertFails(set(db, 'left/asha', { uid: 'asha' }));
    await assertFails(set(db, 'left/asha', { day: day() }));
    await assertFails(set(db, 'left/asha', mark('kabir')));
    await assertFails(set(db, 'left/kabir', mark('kabir')));
    expect(await s.peek('left/asha')).toBeNull();
  });

  it('a non-member and a signed-out caller write no marker', async () => {
    await assertFails(set(s.db('meher'), 'left/meher', mark('meher')));
    await assertFails(set(s.anon(), 'left/asha', mark('asha')));
  });

  it('no update: a marker cannot be moved or rewritten, by its owner or the admin', async () => {
    await s.seed({ 'left/asha': mark('asha', day(DAY - 1)) });
    await assertFails(set(s.db('asha'), 'left/asha', mark('asha')));
    await assertFails(set(s.db('zoya'), 'left/asha', mark('asha')));
    expect(await s.peek('left/asha')).toEqual({ uid: 'asha', day: day(DAY - 1) });
  });

  it('the Delete order: marker while a member, then the membership; after that no marker is written', async () => {
    const db = s.db('asha');
    await assertSucceeds(set(db, 'left/asha', mark('asha')));
    await assertSucceeds(del(db, 'members/asha'));
    await assertFails(set(db, 'left/asha', mark('asha')));
    expect(await s.peek('left/asha')).toEqual({ uid: 'asha', day: day() });
  });
});

describe('left: reads and deletes', () => {
  it('only the admin gets, lists and deletes a marker; the owner and other members do none of it', async () => {
    await s.seed({ 'left/asha': mark('asha'), 'left/ravi': mark('ravi', day(DAY - 2)) });
    for (const who of ['asha', 'kabir', 'meher'] as const) {
      await assertFails(get(s.db(who), 'left/asha'));
      await assertFails(list(s.db(who), 'left'));
      await assertFails(del(s.db(who), 'left/asha'));
    }
    await assertFails(get(s.anon(), 'left/asha'));
    await assertFails(list(s.anon(), 'left'));
    const zoya = s.db('zoya');
    await assertSucceeds(get(zoya, 'left/asha'));
    expect((await assertSucceeds(list(zoya, 'left'))).docs.map((d) => d.data())).toHaveLength(2);
    await assertSucceeds(del(zoya, 'left/ravi'));
    expect(await s.peek('left/ravi')).toBeNull();
  });
});

describe('left: the admin cleanup', () => {
  it('after the cleanup a past marker’s day and the marker are gone; today’s marker and day wait', async () => {
    const past = DAY - 2;
    await s.seed({
      'left/ravi': mark('ravi', day(past)),
      [`meters/ravi/days/${past}`]: { count: 5 },
      'left/asha': mark('asha'),
      [`meters/asha/days/${DAY}`]: { count: 3 },
    });
    await s.env().withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc('members/ravi').delete();
      await ctx.firestore().doc('members/asha').delete();
    });
    // The person who left cannot clear the day.
    await assertFails(del(s.db('ravi'), `meters/ravi/days/${past}`));
    // The admin's cleanup: list the markers, delete each past one's day, then the marker.
    const zoya = s.db('zoya');
    const marks = (await assertSucceeds(list(zoya, 'left'))).docs.map((d) => d.data() as { uid: string; day: string });
    for (const m of marks) {
      if (Number(m.day) >= DAY) continue;
      await assertSucceeds(fs.deleteDoc(fs.doc(zoya, `meters/${m.uid}/days/${m.day}`)));
      await assertSucceeds(del(zoya, `left/${m.uid}`));
    }
    expect(await s.peek(`meters/ravi/days/${past}`)).toBeNull();
    expect(await s.peek('left/ravi')).toBeNull();
    expect(await s.peek('left/asha')).toEqual({ uid: 'asha', day: day() });
    expect(await s.peek(`meters/asha/days/${DAY}`)).toEqual({ count: 3 });
  });
});
