// The admin's desk and the shared collections around it: plant requests, reports, catalogExtra,
// appState/vision, and the counts (stats, members) only the admin reads.
import { describe, expect, it } from 'vitest';
import { assertFails, assertSucceeds, count, del, fs, get, list, patch, set, stats, T, useRulesSuite } from './helpers';

const request = (id: string, by: string, over: Record<string, unknown> = {}) => ({
  id,
  by,
  name: 'Kadi patta',
  status: 'new',
  createdAt: T,
  updatedAt: T,
  ...over,
});
const report = (id: string, by: string, over: Record<string, unknown> = {}) => ({
  id,
  by,
  targetType: 'guide',
  targetId: 'tulsi',
  reason: 'Watering: says daily, mine rots',
  status: 'open',
  createdAt: T,
  ...over,
});

const s = useRulesSuite(() => ({
  'plantRequests/r1': request('r1', 'asha'),
  'reports/rp1': report('rp1', 'asha'),
  'catalogExtra/x1': { id: 'x1', names: { en: 'Kadi patta' } },
  'stats/asha': stats(),
  'stats/kabir': stats(),
}));

describe('plantRequests', () => {
  it('a member asks as themselves, with status new', async () => {
    await assertSucceeds(set(s.db('kabir'), 'plantRequests/r2', request('r2', 'kabir', { note: 'Seen in Pune', photoId: 'kabir_0' })));
    await assertFails(set(s.db('kabir'), 'plantRequests/r3', request('r3', 'asha')));
    await assertFails(set(s.db('kabir'), 'plantRequests/r3', request('r3', 'kabir', { status: 'accepted' })));
    await assertFails(set(s.db('kabir'), 'plantRequests/r3', request('r3', 'kabir', { adminNote: 'Yes' })));
    await assertFails(set(s.db('kabir'), 'plantRequests/r3', request('r3', 'kabir', { name: '' })));
    await assertFails(set(s.db('meher'), 'plantRequests/r3', request('r3', 'meher')));
  });

  it('read by its author and the admin; the admin lists by status', async () => {
    await assertSucceeds(get(s.db('asha'), 'plantRequests/r1'));
    await assertSucceeds(list(s.db('asha'), 'plantRequests', fs.where('by', '==', 'asha')));
    await assertFails(get(s.db('kabir'), 'plantRequests/r1'));
    await assertFails(list(s.db('kabir'), 'plantRequests'));
    await assertSucceeds(get(s.db('zoya'), 'plantRequests/r1'));
    await assertSucceeds(list(s.db('zoya'), 'plantRequests', fs.where('status', '==', 'new'), fs.orderBy('createdAt', 'desc')));
  });

  it('the admin answers; the author and other members do not; nobody changes who asked', async () => {
    await assertSucceeds(patch(s.db('zoya'), 'plantRequests/r1', { status: 'accepted', adminNote: 'Adding it soon', updatedAt: 2 }));
    await assertFails(patch(s.db('zoya'), 'plantRequests/r1', { by: 'kabir' }));
    await assertFails(patch(s.db('zoya'), 'plantRequests/r1', { status: 'maybe' }));
    await assertFails(patch(s.db('asha'), 'plantRequests/r1', { status: 'accepted' }));
    await assertFails(patch(s.db('kabir'), 'plantRequests/r1', { status: 'declined' }));
  });

  it('the author deletes; nobody else', async () => {
    await assertFails(del(s.db('kabir'), 'plantRequests/r1'));
    await assertSucceeds(del(s.db('asha'), 'plantRequests/r1'));
  });
});

describe('reports', () => {
  it('a member reports as themselves, status open', async () => {
    await assertSucceeds(set(s.db('kabir'), 'reports/rp2', report('rp2', 'kabir', { targetType: 'post', targetId: 'p1' })));
    await assertFails(set(s.db('kabir'), 'reports/rp3', report('rp3', 'asha')));
    await assertFails(set(s.db('kabir'), 'reports/rp3', report('rp3', 'kabir', { status: 'closed' })));
    await assertFails(set(s.db('kabir'), 'reports/rp3', report('rp3', 'kabir', { targetType: 'person' })));
    await assertFails(set(s.db('meher'), 'reports/rp3', report('rp3', 'meher')));
  });

  it('read by its author and the admin; the admin closes it', async () => {
    await assertSucceeds(get(s.db('asha'), 'reports/rp1'));
    await assertFails(get(s.db('kabir'), 'reports/rp1'));
    await assertSucceeds(list(s.db('zoya'), 'reports', fs.where('status', '==', 'open'), fs.orderBy('createdAt', 'desc')));
    await assertSucceeds(patch(s.db('zoya'), 'reports/rp1', { status: 'closed' }));
    await assertFails(patch(s.db('zoya'), 'reports/rp1', { reason: 'edited' }));
    await assertFails(patch(s.db('asha'), 'reports/rp1', { status: 'closed' }));
  });

  it('the author deletes; nobody else', async () => {
    await assertFails(del(s.db('kabir'), 'reports/rp1'));
    await assertSucceeds(del(s.db('asha'), 'reports/rp1'));
  });
});

describe('catalogExtra', () => {
  it('members read; only the admin writes', async () => {
    await assertSucceeds(get(s.db('kabir'), 'catalogExtra/x1'));
    await assertSucceeds(list(s.db('kabir'), 'catalogExtra'));
    await assertFails(get(s.db('meher'), 'catalogExtra/x1'));
    await assertFails(get(s.anon(), 'catalogExtra/x1'));
    await assertFails(set(s.db('kabir'), 'catalogExtra/x2', { id: 'x2' }));
    await assertSucceeds(set(s.db('zoya'), 'catalogExtra/x2', { id: 'x2' }));
    await assertSucceeds(del(s.db('zoya'), 'catalogExtra/x2'));
  });
});

describe('appState/vision', () => {
  it('a member records a pause with a reason and the time', async () => {
    await assertSucceeds(set(s.db('kabir'), 'appState/vision', { paused: 'credits', at: Date.now() }));
    await assertSucceeds(set(s.db('asha'), 'appState/vision', { paused: 'key', at: Date.now() }));
    await assertSucceeds(get(s.db('asha'), 'appState/vision'));
  });

  it('a member cannot clear it, invent a reason, or set a time far from now', async () => {
    await assertFails(set(s.db('kabir'), 'appState/vision', { paused: null, at: Date.now() }));
    await assertFails(set(s.db('kabir'), 'appState/vision', { paused: 'bored', at: Date.now() }));
    await assertFails(set(s.db('kabir'), 'appState/vision', { paused: 'key', at: T }));
    await assertFails(set(s.db('kabir'), 'appState/vision', { paused: 'key', at: Date.now() + 86_400_000 }));
    await assertFails(set(s.db('kabir'), 'appState/vision', { paused: 'key', at: Date.now(), by: 'kabir' }));
    await assertFails(set(s.db('kabir'), 'appState/other', { paused: 'key', at: Date.now() }));
  });

  it('the admin clears it; nobody deletes it; a non-member neither reads nor writes', async () => {
    await s.seed({ 'appState/vision': { paused: 'credits', at: T } });
    await assertSucceeds(set(s.db('zoya'), 'appState/vision', { paused: null, at: Date.now() }));
    await assertFails(del(s.db('zoya'), 'appState/vision'));
    await assertFails(del(s.db('kabir'), 'appState/vision'));
    await assertFails(get(s.db('meher'), 'appState/vision'));
    await assertFails(set(s.db('meher'), 'appState/vision', { paused: 'key', at: Date.now() }));
    await assertFails(get(s.anon(), 'appState/vision'));
  });
});

describe('the counts the admin reads', () => {
  it('stats and the members count are the admin’s; members see their own stats only', async () => {
    const rows = await assertSucceeds(list(s.db('zoya'), 'stats'));
    expect(rows.size).toBe(2);
    await assertSucceeds(count(s.db('zoya'), 'members'));
    await assertFails(list(s.db('asha'), 'stats'));
    await assertFails(count(s.db('asha'), 'members'));
    await assertSucceeds(get(s.db('asha'), 'stats/asha'));
    await assertFails(get(s.db('asha'), 'stats/kabir'));
  });
});
