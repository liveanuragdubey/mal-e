// s61 (R-33): Delete my account removes the messages a person sent as feedback. For each message (a
// server read) every chunk its files list names goes first, then the message; then the run tries the
// day's count, and a refused count (younger than a day) does not fail the run. The admin's cleanup of
// leavers removes that count later (src/admin/admin.test.tsx covers clearLeftDays).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createLocalAuth } from '../data/core/localAuth';
import { createLocalStore, type LocalStore } from '../data/core/localStore';
import { paths } from '../data/core/paths';
import { StoreError, type Store } from '../data/core/store';
import { __resetDeleteForTest, DELETE_STEPS, deleteEverything, feedbackChunkPaths, type DeleteProgress } from './deleteAll';

const NOW = Date.UTC(2026, 11, 12, 6, 0, 0);
const ME = { uid: 'u-asha-test', displayName: 'Asha Test' };
const OTHER = 'u-ravi-test';
const clock = { now: () => NOW };
const M1 = 'AAAAAAAAAAAAAAAAAAA1';
const M2 = 'AAAAAAAAAAAAAAAAAAA2';
const M3 = 'AAAAAAAAAAAAAAAAAAA3';
const MO = 'BBBBBBBBBBBBBBBBBBB1';

type Refuse = (op: 'read' | 'write', path: string, doc?: object) => boolean;

/** Records the path of every remove, and lets a test make one call fail as the adapter would. */
function spyStore(inner: Store, fail?: { fn: ((op: string, path: string) => unknown) | null }) {
  const removes: string[] = [];
  const handler: ProxyHandler<Store> = {
    get(t, k, r) {
      const v = Reflect.get(t, k, r) as unknown;
      if (typeof v !== 'function') return v;
      return (...a: unknown[]) => {
        const err = fail?.fn?.(String(k), String(a[0]));
        if (err) return Promise.reject(err);
        if (k === 'remove') removes.push(String(a[0]));
        return (v as (...x: unknown[]) => unknown).apply(t, a);
      };
    },
  };
  return { store: new Proxy(inner, handler), removes };
}

const chunk = (file: number, c: number, n: number) => ({ file, chunk: c, data: new Uint8Array(n) });
const msg = (id: string, senderUid: string, files: { name: string; type: string; bytes: number; chunks: number }[]) => ({
  id,
  senderUid,
  senderName: senderUid === ME.uid ? ME.displayName : 'Ravi Test',
  senderEmail: 'someone@example.com',
  senderEmailVerified: true,
  sentAt: NOW - 5000,
  subject: 'Hello',
  text: 'A note',
  docJson: '',
  appVersion: '0.9.1',
  userAgent: 'TestPhone/1.0',
  files,
  schema: 1,
});

async function seed(store: LocalStore) {
  await store.set(paths.user(ME.uid), { uid: ME.uid, displayName: ME.displayName, city: null, consentAt: NOW, analyticsOn: false, isSeller: false, createdAt: NOW });
  await store.set(paths.member(ME.uid), { code: 'MINT42', joinedAt: NOW - 5000, uid: ME.uid });
  // M1: two files, the first in two chunks.
  await store.put(paths.feedback, msg(M1, ME.uid, [{ name: 'leaf.jpg', type: 'image/jpeg', bytes: 716_900, chunks: 2 }, { name: 'n.txt', type: 'text/plain', bytes: 4, chunks: 1 }]));
  await store.set(`${paths.feedbackFiles(M1)}/0-0`, chunk(0, 0, 716_800));
  await store.set(`${paths.feedbackFiles(M1)}/0-1`, chunk(0, 1, 100));
  await store.set(`${paths.feedbackFiles(M1)}/1-0`, chunk(1, 0, 4));
  // M2: no files.
  await store.put(paths.feedback, msg(M2, ME.uid, []));
  // M3: an earlier run removed its first chunk before it was cut off.
  await store.put(paths.feedback, msg(M3, ME.uid, [{ name: 'a.pdf', type: 'application/pdf', bytes: 716_801, chunks: 2 }]));
  await store.set(`${paths.feedbackFiles(M3)}/0-1`, chunk(0, 1, 1));
  // The day's count, written a minute ago.
  await store.set(paths.feedbackRate(ME.uid), { last: NOW - 60_000, day: NOW - 6 * 3600_000, n: 3, id: M3 });
  // Someone else's message and count stay.
  await store.put(paths.feedback, msg(MO, OTHER, [{ name: 'b.png', type: 'image/png', bytes: 3, chunks: 1 }]));
  await store.set(`${paths.feedbackFiles(MO)}/0-0`, chunk(0, 0, 3));
  await store.set(paths.feedbackRate(OTHER), { last: NOW - 60_000, day: NOW - 6 * 3600_000, n: 1, id: MO });
}

function setup(gate: { fn: Refuse | null } = { fn: null }, fail?: { fn: ((op: string, path: string) => unknown) | null }) {
  const inner = createLocalStore({ persist: false, refuse: (op, path, doc) => gate.fn?.(op, path, doc) ?? false });
  const { store, removes } = spyStore(inner, fail);
  const auth = Object.assign(createLocalAuth({ user: ME, persistKey: null }), { signedInAt: async () => NOW - 1000 });
  return { inner, store, removes, services: { store, auth, clock, uid: ME.uid } };
}

/** What the rules allow: the owner may delete their count only once it is a day old (a remove carries no document). */
const youngCountRefused: Refuse = (op, path, doc) => op === 'write' && doc === undefined && path === paths.feedbackRate(ME.uid);

beforeEach(() => __resetDeleteForTest());
afterEach(() => __resetDeleteForTest());

describe('Delete my account: feedback (s61)', () => {
  it('the step sits just before profile, with its label', () => {
    const keys = DELETE_STEPS.map((s) => s.key);
    expect(keys.indexOf('feedback')).toBe(keys.indexOf('profile') - 1);
    expect(DELETE_STEPS.find((s) => s.key === 'feedback')?.label).toBe('Messages you sent as feedback, with their files');
  });

  it('feedbackChunkPaths names every chunk of the files list, and believes no more than 3 files of 5 chunks', () => {
    expect(feedbackChunkPaths(M1, [{ chunks: 2 }, { chunks: 1 }])).toEqual([`feedback/${M1}/files/0-0`, `feedback/${M1}/files/0-1`, `feedback/${M1}/files/1-0`]);
    expect(feedbackChunkPaths(M1, 'junk')).toEqual([]);
    expect(feedbackChunkPaths(M1, [{ chunks: -1 }, null, { chunks: 1.5 }])).toEqual([]);
    expect(feedbackChunkPaths(M1, [{ chunks: 1e9 }, { chunks: 1 }, { chunks: 1 }, { chunks: 1 }])).toHaveLength(7);
  });

  it('removes chunks, then each message, then tries the count; a refused count does not fail the run', async () => {
    const { inner, removes, services } = setup({ fn: youngCountRefused });
    await seed(inner);
    const seen: DeleteProgress[] = [];
    expect(await deleteEverything(services, (p) => seen.push(p))).toEqual({ ok: true });
    expect(seen.some((p) => p.kind === 'step' && p.key === 'feedback')).toBe(true);

    // Nothing of hers is left but the count younger than a day.
    for (const id of [M1, M2, M3]) {
      expect(await inner.get(paths.feedbackMessage(id))).toBeNull();
      expect(await inner.list(paths.feedbackFiles(id))).toEqual([]);
    }
    expect(await inner.get(paths.feedbackRate(ME.uid))).not.toBeNull();
    // Ravi's message, chunk and count stay.
    expect(await inner.get(paths.feedbackMessage(MO))).not.toBeNull();
    expect(await inner.get(`${paths.feedbackFiles(MO)}/0-0`)).not.toBeNull();
    expect(await inner.get(paths.feedbackRate(OTHER))).not.toBeNull();

    // The order: a message's chunks before the message; every message before the count; the count before the profile.
    const fb = removes.filter((p) => p.startsWith('feedback'));
    for (const id of [M1, M2, M3]) {
      const at = fb.indexOf(paths.feedbackMessage(id));
      expect(at).toBeGreaterThanOrEqual(0);
      for (const c of fb.filter((p) => p.startsWith(`${paths.feedbackFiles(id)}/`))) expect(fb.indexOf(c)).toBeLessThan(at);
    }
    expect(fb.filter((p) => p.includes('/files/'))).toEqual([
      `feedback/${M1}/files/0-0`,
      `feedback/${M1}/files/0-1`,
      `feedback/${M1}/files/1-0`,
      `feedback/${M3}/files/0-0`,
      `feedback/${M3}/files/0-1`,
    ]);
    const messagesDone = Math.max(...[M1, M2, M3].map((id) => removes.indexOf(paths.feedbackMessage(id))));
    // The refused try is not recorded as a remove by the local store's gate, so check the profile follows the messages.
    expect(removes.indexOf(paths.user(ME.uid))).toBeGreaterThan(messagesDone);
    expect(await inner.get(paths.member(ME.uid))).toBeNull();
  });

  it('a count a day old is removed with the rest', async () => {
    const { inner, removes, services } = setup();
    await seed(inner);
    expect(await deleteEverything(services)).toEqual({ ok: true });
    expect(await inner.get(paths.feedbackRate(ME.uid))).toBeNull();
    const rateAt = removes.indexOf(paths.feedbackRate(ME.uid));
    expect(rateAt).toBeGreaterThan(Math.max(...[M1, M2, M3].map((id) => removes.indexOf(paths.feedbackMessage(id)))));
    expect(rateAt).toBeLessThan(removes.indexOf(paths.user(ME.uid)));
  });

  it('a count already gone (not-found) is fine too', async () => {
    const fail = { fn: (op: string, path: string) => (op === 'remove' && path === paths.feedbackRate(ME.uid) ? new StoreError('not-found') : null) };
    const { inner, services } = setup({ fn: null }, fail);
    await seed(inner);
    expect(await deleteEverything(services)).toEqual({ ok: true });
  });

  it('any other refusal of the count stops the run at feedback, before the membership goes', async () => {
    const fail = { fn: (op: string, path: string) => (op === 'remove' && path === paths.feedbackRate(ME.uid) ? new StoreError('invalid-argument') : null) };
    const { inner, services } = setup({ fn: null }, fail);
    await seed(inner);
    const out = await deleteEverything(services);
    expect(out).toMatchObject({ ok: false, failedAt: 'feedback' });
    expect(await inner.get(paths.member(ME.uid))).not.toBeNull();
  });

  it('a server read that cannot be made stops the run with the connection outcome, and a second run finishes', async () => {
    const fail = { fn: null as ((op: string, path: string) => unknown) | null };
    fail.fn = (op, path) => (op === 'list' && path === paths.feedback ? new StoreError('unavailable') : null);
    const { inner, services } = setup({ fn: youngCountRefused }, fail);
    await seed(inner);
    const first = await deleteEverything(services);
    expect(first).toMatchObject({ ok: false, failedAt: 'feedback', reason: 'connection' });
    if (first.ok) return;
    const at = DELETE_STEPS.findIndex((s) => s.key === 'feedback');
    expect(first.left).toEqual(DELETE_STEPS.slice(at).map((s) => s.label));
    expect(await inner.get(paths.feedbackMessage(M1))).not.toBeNull();
    expect(await inner.get(paths.member(ME.uid))).not.toBeNull();

    fail.fn = null;
    expect(await deleteEverything(services)).toEqual({ ok: true });
    expect(await inner.list(paths.feedback, { where: [['senderUid', '==', ME.uid]] })).toEqual([]);
  });

  it('every read asks the server and every remove waits for it', async () => {
    const inner = createLocalStore({ persist: false, refuse: youngCountRefused });
    await seed(inner);
    const seen: { op: string; path: string; opts: unknown }[] = [];
    const store = new Proxy(inner as Store, {
      get(t, k, r) {
        const v = Reflect.get(t, k, r) as unknown;
        if (typeof v !== 'function') return v;
        return (...a: unknown[]) => {
          const path = String(a[0]);
          if (path.startsWith('feedback')) seen.push({ op: String(k), path, opts: k === 'list' ? a[2] : a[1] });
          return (v as (...x: unknown[]) => unknown).apply(t, a);
        };
      },
    });
    const auth = Object.assign(createLocalAuth({ user: ME, persistKey: null }), { signedInAt: async () => NOW - 1000 });
    expect(await deleteEverything({ store, auth, clock, uid: ME.uid })).toEqual({ ok: true });
    expect(seen.length).toBeGreaterThan(0);
    for (const c of seen) {
      if (c.op === 'list' || c.op === 'get') expect(c.opts).toEqual({ source: 'server' });
      if (c.op === 'remove') expect(c.opts).toEqual({ confirm: 'server' });
    }
    expect(seen.filter((c) => c.op === 'list').map((c) => c.path)).toEqual(['feedback']);
  });
});
