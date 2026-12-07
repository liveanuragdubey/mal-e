// Check 4: the meters accept only a +1 step on today's epoch day by a member; the 9th step of a person's
// day and the 61st of _all are refused; no resets, no other days; the owner deletes past days only;
// the admin reads, counts and deletes any day; once members/{uid} is gone the person deletes their own
// days, today's too (s39).
import { describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, del, fs, get, list, set, today, useRulesSuite, type Who } from './helpers';

const DAY = today();
const mine = (uid: string, day = DAY) => `meters/${uid}/days/${day}`;
const all = (day = DAY) => `meters/_all/days/${day}`;

const s = useRulesSuite();

/** The server function's commit: both meters in one write. */
function step(who: Who, userCount: number, allCount: number, day = DAY) {
  const db = s.db(who);
  const b = fs.writeBatch(db);
  b.set(fs.doc(db, mine(who, day)), { count: userCount });
  b.set(fs.doc(db, all(day)), { count: allCount });
  return b.commit();
}

describe('meters: +1 steps on today', () => {
  it('the first photo of the day creates both meters at 1', async () => {
    await assertSucceeds(step('asha', 1, 1));
    expect(await s.peek(mine('asha'))).toEqual({ count: 1 });
    expect(await s.peek(all())).toEqual({ count: 1 });
  });

  it('later photos step both meters by one', async () => {
    await s.seed({ [mine('asha')]: { count: 3 }, [all()]: { count: 10 } });
    await assertSucceeds(step('asha', 4, 11));
    await assertSucceeds(step('kabir', 1, 12));
  });

  it('a step of 2, a reset to 0 or 1, or a step that leaves a meter alone is refused', async () => {
    await s.seed({ [mine('asha')]: { count: 3 }, [all()]: { count: 10 } });
    await assertFails(step('asha', 5, 11));
    await assertFails(step('asha', 4, 12));
    await assertFails(step('asha', 0, 11));
    await assertFails(step('asha', 1, 11));
    await assertFails(step('asha', 4, 1));
    await assertFails(set(s.db('asha'), mine('asha'), { count: 3 }));
  });

  it('a new day starts at 1, never higher', async () => {
    await assertFails(step('asha', 2, 1));
    await assertFails(step('asha', 1, 5));
  });

  it('_all moves only next to a step of the caller’s own meter', async () => {
    await s.seed({ [mine('asha')]: { count: 3 }, [all()]: { count: 10 } });
    await assertFails(set(s.db('asha'), all(), { count: 11 }));
    await assertFails(set(s.db('kabir'), all(), { count: 11 }));
    // The own meter alone may step (it only spends the caller's own photos).
    await assertSucceeds(set(s.db('asha'), mine('asha'), { count: 4 }));
  });

  it('the 8th step of a person’s day passes; the 9th is refused', async () => {
    await s.seed({ [mine('asha')]: { count: 7 }, [all()]: { count: 20 } });
    await assertSucceeds(step('asha', 8, 21));
    await assertFails(step('asha', 9, 22));
    expect(await s.peek(mine('asha'))).toEqual({ count: 8 });
  });

  it('the 60th step of _all passes; the 61st is refused', async () => {
    await s.seed({ [all()]: { count: 59 } });
    await assertSucceeds(step('asha', 1, 60));
    await assertFails(step('kabir', 1, 61));
    expect(await s.peek(mine('kabir'))).toBeNull();
    expect(await s.peek(all())).toEqual({ count: 60 });
  });

  it('other days are refused, yesterday and tomorrow', async () => {
    await assertFails(step('asha', 1, 1, DAY - 1));
    await assertFails(step('asha', 1, 1, DAY + 1));
    await s.seed({ [mine('asha', DAY - 1)]: { count: 2 }, [all(DAY - 1)]: { count: 2 } });
    await assertFails(step('asha', 3, 3, DAY - 1));
  });

  it('extra fields are refused', async () => {
    const db = s.db('asha');
    const b = fs.writeBatch(db);
    b.set(fs.doc(db, mine('asha')), { count: 1, note: 'x' });
    b.set(fs.doc(db, all()), { count: 1 });
    await assertFails(b.commit());
  });

  it('no one steps another person’s meter; a non-member and signed out step nothing', async () => {
    await assertFails(set(s.db('kabir'), mine('asha'), { count: 1 }));
    await assertFails(step('meher', 1, 1));
    await assertFails(set(s.db('meher'), mine('meher'), { count: 1 }));
    await assertFails(set(s.anon(), all(), { count: 1 }));
  });
});

describe('meters: reads', () => {
  it('the owner reads their own; members read _all; nobody else reads a person’s meter', async () => {
    await s.seed({ [mine('asha')]: { count: 2 }, [all()]: { count: 9 } });
    await assertSucceeds(get(s.db('asha'), mine('asha')));
    await assertSucceeds(list(s.db('asha'), 'meters/asha/days'));
    await assertSucceeds(get(s.db('kabir'), all()));
    await assertFails(get(s.db('kabir'), mine('asha')));
    await assertFails(list(s.db('kabir'), 'meters/asha/days'));
    await assertFails(get(s.db('meher'), all()));
    await assertFails(get(s.anon(), all()));
  });
});

describe('meters: deletes', () => {
  it('the owner deletes past days but never today’s', async () => {
    await s.seed({ [mine('asha', DAY - 3)]: { count: 4 }, [mine('asha')]: { count: 2 } });
    await assertSucceeds(del(s.db('asha'), mine('asha', DAY - 3)));
    await assertFails(del(s.db('asha'), mine('asha')));
    expect(await s.peek(mine('asha'))).toEqual({ count: 2 });
  });

  it('no member deletes _all or another person’s days', async () => {
    await s.seed({ [mine('asha', DAY - 3)]: { count: 4 }, [all(DAY - 3)]: { count: 9 } });
    await assertFails(del(s.db('kabir'), mine('asha', DAY - 3)));
    await assertFails(del(s.db('asha'), all(DAY - 3)));
    // s39 (brief note after wave 13): a signed-in person with no members document may delete their
    // own days, so this line, which asserted a refusal, now asserts success. See the next describe.
    await assertSucceeds(del(s.db('meher'), mine('meher', DAY - 3)));
    await assertFails(del(s.db('meher'), mine('asha', DAY - 3)));
  });

  it('the admin reads and deletes any day (the 60-day cleanup)', async () => {
    await s.seed({ [mine('asha', DAY - 70)]: { count: 4 }, [mine('asha')]: { count: 2 }, [all(DAY - 70)]: { count: 9 } });
    const zoya = s.db('zoya');
    await assertSucceeds(get(zoya, mine('asha')));
    await assertSucceeds(list(zoya, 'meters/asha/days'));
    await assertSucceeds(list(zoya, 'meters/_all/days'));
    await assertSucceeds(del(zoya, mine('asha', DAY - 70)));
    await assertSucceeds(del(zoya, all(DAY - 70)));
    await assertSucceeds(del(zoya, mine('asha')));
    // ...and writes no count.
    await assertFails(set(zoya, mine('asha'), { count: 1 }));
  });

  it('s39: the admin counts a person’s days after a day id (how the cleanup finds days older than 60)', async () => {
    await s.seed({ [mine('asha', DAY - 90)]: { count: 4 }, [mine('asha', DAY - 61)]: { count: 1 }, [mine('asha')]: { count: 2 } });
    const zoya = s.db('zoya');
    const days = (db: fs.Firestore, ...c: fs.QueryConstraint[]) => fs.getCountFromServer(fs.query(fs.collection(db, 'meters/asha/days'), ...c));
    const after = (d: number) => [fs.orderBy(fs.documentId()), fs.startAfter(String(d))];
    expect((await assertSucceeds(days(zoya))).data().count).toBe(3);
    expect((await assertSucceeds(days(zoya, ...after(DAY - 91)))).data().count).toBe(3);
    expect((await assertSucceeds(days(zoya, ...after(DAY - 61)))).data().count).toBe(1);
    await assertFails(days(s.db('kabir')));
  });
});

describe('meters: a person whose membership is gone (s39, Delete my account)', () => {
  it('a member still cannot delete today’s day; once members/{uid} is gone the same person can', async () => {
    await s.seed({ [mine('asha')]: { count: 2 }, [mine('asha', DAY - 3)]: { count: 1 }, [all()]: { count: 9 }, [mine('kabir')]: { count: 1 } });
    await assertFails(del(s.db('asha'), mine('asha')));
    await s.env().withSecurityRulesDisabled(async (ctx) => {
      await ctx.firestore().doc('members/asha').delete();
    });
    expect(await s.peek('members/asha')).toBeNull();
    await assertSucceeds(del(s.db('asha'), mine('asha')));
    await assertSucceeds(del(s.db('asha'), mine('asha', DAY - 3)));
    expect(await s.peek(mine('asha'))).toBeNull();
  });

  it('...never _all or another person’s day, and no new step: the ceiling cannot be reset', async () => {
    await s.seed({ [all()]: { count: 9 }, [mine('kabir')]: { count: 1 } });
    await assertFails(del(s.db('meher'), all()));
    await assertFails(del(s.db('meher'), mine('kabir')));
    await assertFails(step('meher', 1, 10));
    await assertFails(set(s.db('meher'), mine('meher'), { count: 1 }));
    await assertFails(del(s.anon(), mine('kabir')));
    expect(await s.peek(mine('kabir'))).toEqual({ count: 1 });
    expect(await s.peek(all())).toEqual({ count: 9 });
  });
});
