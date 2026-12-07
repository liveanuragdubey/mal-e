// s32: Photos.save finds the lowest free slot with count queries only, never reading a photo.

import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../config/app';
import type { Photo } from '../../domain/types';
import { createLocalStore } from './localStore';
import { createPhotos, PhotoCapReached, type Decoded, type PhotoCodec } from './photos';
import type { Query, Store } from './store';

const uid = 'u-meera';
const image = (w: number, h: number) => new Blob([`${w}x${h}`], { type: 'image/jpeg' });

const codec: PhotoCodec = {
  async decode(blob) {
    const m = /^(\d+)x(\d+)$/.exec(await blob.text());
    if (!m) throw new Error('cannot decode');
    return { width: Number(m[1]), height: Number(m[2]), source: null } satisfies Decoded;
  },
  async encode(_src, w, h, q) {
    return new Blob([new Uint8Array(Math.round(w * h * q * 0.1))], { type: 'image/jpeg' });
  },
};

const photo = (id: string, owner: string): Photo => ({
  id, owner, kind: 'plant', visibility: 'private', bytes: new Uint8Array([1]), w: 1, h: 1, createdAt: 1,
});

type Call = { op: string; path: string; q?: Query };

/** A local store wrapped so every call is recorded. */
async function spyStore(taken: number[], others: Photo[] = []) {
  const base = createLocalStore();
  for (const n of taken) await base.put('photos', photo(`${uid}_${n}`, uid));
  for (const p of others) await base.put('photos', p);
  const calls: Call[] = [];
  const store: Store = {
    get: (path) => (calls.push({ op: 'get', path }), base.get(path)),
    list: (path, q) => (calls.push({ op: 'list', path, q }), base.list(path, q)),
    watch: (path, q, cb) => (calls.push({ op: 'watch', path, q }), base.watch(path, q, cb)),
    put: (path, doc) => (calls.push({ op: 'put', path: `${path}/${doc.id}` }), base.put(path, doc)),
    set: (path, doc) => (calls.push({ op: 'set', path }), base.set(path, doc)),
    patch: (path, f) => (calls.push({ op: 'patch', path }), base.patch(path, f)),
    remove: (path) => (calls.push({ op: 'remove', path }), base.remove(path)),
    count: (path, q) => (calls.push({ op: 'count', path, q }), base.count(path, q)),
    listGroup: (g, q) => (calls.push({ op: 'listGroup', path: g, q }), base.listGroup(g, q)),
  };
  return { store, calls, base };
}

const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const without = (ns: number[], drop: number[]) => ns.filter((n) => !drop.includes(n));

const patterns: { name: string; taken: number[]; expect: number }[] = [
  { name: 'no photos', taken: [], expect: 0 },
  { name: 'slots 0 to 9 taken', taken: range(0, 9), expect: 10 },
  { name: 'slots 0 to 9 taken with 3, 4 and 7 removed', taken: without(range(0, 9), [3, 4, 7]), expect: 3 },
  { name: 'slots 0 to 58 taken', taken: range(0, 58), expect: 59 },
  { name: 'slots 0 to 59 taken except 41', taken: without(range(0, 59), [41]), expect: 41 },
];

function checkCalls(calls: Call[]) {
  const reads = calls.filter((c) => c.op !== 'put');
  // only counts, never list, get or watch
  expect(reads.every((c) => c.op === 'count')).toBe(true);
  expect(calls.some((c) => ['list', 'get', 'watch'].includes(c.op))).toBe(false);
  const counts = calls.filter((c) => c.op === 'count');
  expect(counts.length).toBeGreaterThan(0);
  expect(counts.length).toBeLessThanOrEqual(16);
  for (const c of counts) {
    expect(c.path).toBe('photos');
    expect(c.q?.where?.[0]).toEqual(['owner', '==', uid]);
    for (const [, op, value] of c.q?.where ?? []) {
      if (op === 'in') {
        expect(Array.isArray(value)).toBe(true);
        expect((value as unknown[]).length).toBeGreaterThan(0);
        expect((value as unknown[]).length).toBeLessThanOrEqual(30);
      }
    }
  }
  return counts.length;
}

describe('Photos.save slot search (count only)', () => {
  for (const p of patterns) {
    it(`${p.name}: picks slot ${p.expect} with at most 16 counts and no reads of photos`, async () => {
      const { store, calls, base } = await spyStore(p.taken);
      const photos = createPhotos({ store, uid: () => uid, now: () => 5, codec });
      const { photoId } = await photos.save(image(800, 600), 'plant', 'private');
      expect(photoId).toBe(`${uid}_${p.expect}`);
      checkCalls(calls);
      expect(calls.filter((c) => c.op === 'put').map((c) => c.path)).toEqual([`photos/${uid}_${p.expect}`]);
      expect(await base.get(`photos/${uid}_${p.expect}`)).toMatchObject({ id: photoId, owner: uid });
    });
  }

  it('all 60 taken throws PhotoCapReached with no put', async () => {
    const { store, calls } = await spyStore(range(0, LIMITS.photosPerUser - 1));
    const photos = createPhotos({ store, uid: () => uid, now: () => 5, codec });
    await expect(photos.save(image(800, 600), 'plant', 'private')).rejects.toBeInstanceOf(PhotoCapReached);
    expect(calls.some((c) => c.op === 'put')).toBe(false);
    checkCalls(calls);
  });

  it("another person's photos never change the slot chosen", async () => {
    const { store, calls } = await spyStore([0, 1, 3], [photo('u-other_2', 'u-other'), photo('u-other_0', 'u-other')]);
    const photos = createPhotos({ store, uid: () => uid, now: () => 5, codec });
    const { photoId } = await photos.save(image(800, 600), 'plant', 'private');
    expect(photoId).toBe(`${uid}_2`);
    checkCalls(calls);
  });

  it("another person's photos alone leave slot 0 free", async () => {
    const { store, calls } = await spyStore([], [photo('u-other_0', 'u-other'), photo('u-other_2', 'u-other')]);
    const photos = createPhotos({ store, uid: () => uid, now: () => 5, codec });
    expect((await photos.save(image(800, 600), 'plant', 'private')).photoId).toBe(`${uid}_0`);
    checkCalls(calls);
  });

  it('every gap pattern of up to 59 photos stays within 16 counts and finds the lowest free slot', async () => {
    // a seeded spread of patterns: one gap anywhere, two gaps, sparse sets
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    for (let t = 0; t < 40; t++) {
      const taken = range(0, 59).filter(() => rand() < 0.5 + (t % 5) * 0.1);
      if (taken.length >= 60) continue;
      const { store, calls } = await spyStore(taken);
      const photos = createPhotos({ store, uid: () => uid, now: () => 5, codec });
      const lowest = range(0, 59).find((n) => !taken.includes(n))!;
      expect((await photos.save(image(10, 10), 'plant', 'private')).photoId).toBe(`${uid}_${lowest}`);
      checkCalls(calls);
    }
  });
});
