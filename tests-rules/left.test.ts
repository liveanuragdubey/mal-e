// s44 (harm-r2-1): left/{uid}, the marker Delete my account leaves for the day's photo count.
// s48: create or update only by the owner while a member, with keys exactly uid and day, uid equal to
// the document id and day a meter day id as text within one day of the server's (the phone's clock sets
// it); read, list and delete only by an admin. The admin's cleanup then deletes every meter day of a
// uid whose marker's day plus one is past, then the marker.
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

  it('yesterday or tomorrow is accepted (a phone clock near UTC midnight); two days off is refused', async () => {
    const db = s.db('asha');
    await assertSucceeds(set(db, 'left/asha', mark('asha', day(DAY - 1))));
    await assertSucceeds(set(db, 'left/asha', mark('asha', day(DAY + 1))));
    await assertFails(set(db, 'left/asha', mark('asha', day(DAY - 2))));
    await assertFails(set(db, 'left/asha', mark('asha', day(DAY + 2))));
    expect(await s.peek('left/asha')).toEqual({ uid: 'asha', day: day(DAY + 1) });
    await assertFails(set(s.db('kabir'), 'left/kabir', mark('kabir', day(DAY - 2))));
    await assertFails(set(s.db('kabir'), 'left/kabir', mark('kabir', day(DAY + 2))));
    expect(await s.peek('left/kabir')).toBeNull();
  });

  it('a number for the day, text that is no day, extra or missing keys, or another uid are refused', async () => {
    const db = s.db('asha');
    await assertFails(set(db, 'left/asha', mark('asha', DAY)));
    await assertFails(set(db, 'left/asha', mark('asha', 'today')));
    await assertFails(set(db, 'left/asha', mark('asha', `${DAY}.5`)));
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
});

describe('left: update (s48, a Delete retried on a later day)', () => {
  it('the owner moves their own marker to today while a member', async () => {
    await s.seed({ 'left/asha': mark('asha', day(DAY - 3)) });
    await assertSucceeds(set(s.db('asha'), 'left/asha', mark('asha')));
    expect(await s.peek('left/asha')).toEqual({ uid: 'asha', day: day() });
  });

  it('the update keeps the checks: a day two off, extra keys or another uid are refused', async () => {
    await s.seed({ 'left/asha': mark('asha', day(DAY - 3)) });
    const db = s.db('asha');
    await assertFails(set(db, 'left/asha', mark('asha', day(DAY - 2))));
    await assertFails(set(db, 'left/asha', mark('asha', day(DAY + 2))));
    await assertFails(set(db, 'left/asha', { ...mark('asha'), at: 1 }));
    await assertFails(set(db, 'left/asha', mark('kabir')));
    expect(await s.peek('left/asha')).toEqual({ uid: 'asha', day: day(DAY - 3) });
  });

  it('another member, a non-member, a signed-out caller and the admin cannot move it', async () => {
    await s.seed({ 'left/asha': mark('asha', day(DAY - 3)), 'left/meher': mark('meher', day(DAY - 3)) });
    await assertFails(set(s.db('kabir'), 'left/asha', mark('asha')));
    await assertFails(set(s.db('meher'), 'left/meher', mark('meher')));
    await assertFails(set(s.anon(), 'left/asha', mark('asha')));
    await assertFails(set(s.db('zoya'), 'left/asha', mark('asha')));
    expect(await s.peek('left/asha')).toEqual({ uid: 'asha', day: day(DAY - 3) });
    expect(await s.peek('left/meher')).toEqual({ uid: 'meher', day: day(DAY - 3) });
  });

  it('the Delete order: marker while a member, then the membership; after that no marker is written or moved', async () => {
    const db = s.db('asha');
    await assertSucceeds(set(db, 'left/asha', mark('asha')));
    await assertSucceeds(del(db, 'members/asha'));
    await assertFails(set(db, 'left/asha', mark('asha', day(DAY + 1))));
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
  it('after the cleanup every day of a uid whose marker day plus one is past is gone, then the marker; newer markers wait', async () => {
    const past = DAY - 2;
    await s.seed({
      // ravi's phone wrote the day before the server's: the server counted `past + 1` too.
      'left/ravi': mark('ravi', day(past)),
      [`meters/ravi/days/${past}`]: { count: 5 },
      [`meters/ravi/days/${past + 1}`]: { count: 1 },
      // asha's marker is from yesterday: it waits one more day.
      'left/asha': mark('asha', day(DAY - 1)),
      [`meters/asha/days/${DAY}`]: { count: 3 },
      [`meters/kabir/days/${past}`]: { count: 2 },
    });
    await s.env().withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc('members/ravi').delete();
      await ctx.firestore().doc('members/asha').delete();
    });
    // The person who left cannot clear a day.
    await assertFails(del(s.db('ravi'), `meters/ravi/days/${past}`));
    // The admin's cleanup: list the markers; for each whose day plus one is past, delete every meter day
    // of that uid (the app finds them with counts; here the days are known), then the marker.
    const zoya = s.db('zoya');
    const marks = (await assertSucceeds(list(zoya, 'left'))).docs.map((d) => d.data() as { uid: string; day: string });
    for (const m of marks) {
      if (Number(m.day) + 1 >= DAY) continue;
      for (const d of [past, past + 1]) await assertSucceeds(fs.deleteDoc(fs.doc(zoya, `meters/${m.uid}/days/${d}`)));
      await assertSucceeds(del(zoya, `left/${m.uid}`));
    }
    expect(await s.peek(`meters/ravi/days/${past}`)).toBeNull();
    expect(await s.peek(`meters/ravi/days/${past + 1}`)).toBeNull();
    expect(await s.peek('left/ravi')).toBeNull();
    expect(await s.peek('left/asha')).toEqual({ uid: 'asha', day: day(DAY - 1) });
    expect(await s.peek(`meters/asha/days/${DAY}`)).toEqual({ count: 3 });
    expect(await s.peek(`meters/kabir/days/${past}`)).toEqual({ count: 2 });
  });
});
