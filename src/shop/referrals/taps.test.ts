import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { paths } from '../../data/core/paths';
import { createLocalStore } from '../../data/core/localStore';
import { StoreError, type Store } from '../../data/core/store';
import { epochDay } from '../../domain/dates';
import type { Tap } from '../../domain/types';
import { tapDoc, tapIdFor } from './docs';
import { __resetTapsForTest, recordTap } from './taps';
import { recordEvents, resetEvents, type Sent } from './testkit';

const DAY_MS = 86_400_000;
const NOW = Date.UTC(2026, 11, 8, 9, 30);
const AUTHOR = 'u-author-tara';
const VIEWER = 'u-viewer-dev';

let sent: Sent[];
beforeEach(async () => {
  __resetTapsForTest();
  sent = await recordEvents();
});
afterEach(() => resetEvents());

const taps = (store: Store) => store.list<Tap>(paths.taps);
const services = (store: Store, uid: string | null, now = NOW) => ({ store, uid, clock: { now: () => now } });

describe('tapDoc (the one builder the screen and the rules suite share)', () => {
  it('builds the id from post, viewer and UTC day, with exactly the six keys the rules accept', () => {
    const t = tapDoc({ postId: 'p1', author: AUTHOR, by: VIEWER, target: 'link', at: NOW });
    expect(t.id).toBe(`p1_${VIEWER}_${epochDay(NOW)}`);
    expect(t.id).toBe(tapIdFor('p1', VIEWER, NOW));
    expect(Object.keys(t).sort()).toEqual(['at', 'author', 'by', 'id', 'postId', 'target']);
    expect(t).toEqual({ id: t.id, postId: 'p1', author: AUTHOR, by: VIEWER, target: 'link', at: NOW });
  });
});

describe('recordTap', () => {
  it('writes one Tap per viewer, post and day, and fires referral_tapped with the target once', async () => {
    const store = createLocalStore({ persist: false });
    expect(await recordTap(services(store, VIEWER), { postId: 'p1', author: AUTHOR, target: 'listing' })).toBe(true);
    expect(await recordTap(services(store, VIEWER, NOW + 60_000), { postId: 'p1', author: AUTHOR, target: 'listing' })).toBe(false);
    const rows = await taps(store);
    expect(rows).toEqual([{ id: `p1_${VIEWER}_${epochDay(NOW)}`, postId: 'p1', author: AUTHOR, by: VIEWER, target: 'listing', at: NOW }]);
    expect(sent.filter((e) => e.name === 'referral_tapped').map((e) => e.params.target)).toEqual(['listing']);
  });

  it('a new day or another post is a new Tap; the link target is reported as link', async () => {
    const store = createLocalStore({ persist: false });
    expect(await recordTap(services(store, VIEWER), { postId: 'p1', author: AUTHOR, target: 'link' })).toBe(true);
    expect(await recordTap(services(store, VIEWER, NOW + DAY_MS), { postId: 'p1', author: AUTHOR, target: 'link' })).toBe(true);
    expect(await recordTap(services(store, VIEWER), { postId: 'p2', author: AUTHOR, target: 'listing' })).toBe(true);
    expect((await taps(store)).map((t) => t.id).sort()).toEqual(
      [`p1_${VIEWER}_${epochDay(NOW)}`, `p1_${VIEWER}_${epochDay(NOW) + 1}`, `p2_${VIEWER}_${epochDay(NOW)}`].sort(),
    );
    expect(sent.filter((e) => e.name === 'referral_tapped').map((e) => e.params.target)).toEqual(['link', 'link', 'listing']);
  });

  it('writes nothing and fires nothing for the author tapping their own post, or when signed out', async () => {
    const store = createLocalStore({ persist: false });
    expect(await recordTap(services(store, AUTHOR), { postId: 'p1', author: AUTHOR, target: 'listing' })).toBe(false);
    expect(await recordTap(services(store, null), { postId: 'p1', author: AUTHOR, target: 'link' })).toBe(false);
    expect(await taps(store)).toEqual([]);
    expect(sent.filter((e) => e.name === 'referral_tapped')).toEqual([]);
  });

  it("treats the rules' refusal of a same-day repeat (another visit or phone) as already recorded", async () => {
    const store = createLocalStore({ persist: false, refuse: (op, path) => op === 'write' && path.startsWith('taps/') });
    expect(await recordTap(services(store, VIEWER), { postId: 'p1', author: AUTHOR, target: 'listing' })).toBe(false);
    expect(sent.filter((e) => e.name === 'referral_tapped')).toEqual([]);
    // Remembered as written: a second tap makes no write at all.
    let writes = 0;
    const counting: Store = { ...store, put: async () => void writes++ };
    expect(await recordTap(services(counting, VIEWER), { postId: 'p1', author: AUTHOR, target: 'listing' })).toBe(false);
    expect(writes).toBe(0);
  });

  it('never throws: a failed write resolves false, fires nothing, and a later tap may try again', async () => {
    const store = createLocalStore({ persist: false });
    let fail = true;
    const flaky: Store = {
      ...store,
      put: async (col, doc) => {
        if (fail) throw new StoreError('unavailable', 'offline');
        return store.put(col, doc);
      },
    };
    expect(await recordTap(services(flaky, VIEWER), { postId: 'p1', author: AUTHOR, target: 'link' })).toBe(false);
    expect(sent.filter((e) => e.name === 'referral_tapped')).toEqual([]);
    fail = false;
    expect(await recordTap(services(flaky, VIEWER), { postId: 'p1', author: AUTHOR, target: 'link' })).toBe(true);
    expect(sent.filter((e) => e.name === 'referral_tapped')).toHaveLength(1);
    const broken = { store, uid: VIEWER, clock: { now: () => { throw new Error('no clock'); } } };
    await expect(recordTap(broken, { postId: 'p9', author: AUTHOR, target: 'link' })).resolves.toBe(false);
  });
});
