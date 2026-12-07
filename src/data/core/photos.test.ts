import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../config/app';
import type { Photo, Profile } from '../../domain/types';
import { setPlanPhoto } from '../../plan/actions';
import { photoErrorText } from '../../ui/format';
import { createLocalStore } from './localStore';
import {
  createPhotos,
  PhotoOldGone,
  replacePhoto,
  makeThumb,
  planResize,
  PhotoCapReached,
  PhotoTooLarge,
  PhotoUnreadable,
  shrink,
  type Decoded,
  type PhotoCodec,
} from './photos';

/** A fake image: the blob's text is "WxH"; "broken" fails to decode. */
const image = (w: number, h: number) => new Blob([`${w}x${h}`], { type: 'image/jpeg' });

/** A fake codec whose JPEG size is pixels x quality x bytesPerPixel. Records every encode. */
function fakeCodec(bytesPerPixel = 0.5) {
  const calls: { w: number; h: number; q: number }[] = [];
  const codec: PhotoCodec = {
    async decode(blob) {
      const text = await blob.text();
      const m = /^(\d+)x(\d+)$/.exec(text);
      if (!m) throw new Error('cannot decode');
      return { width: Number(m[1]), height: Number(m[2]), source: text } satisfies Decoded;
    },
    async encode(_src, w, h, q) {
      calls.push({ w, h, q });
      return new Blob([new Uint8Array(Math.round(w * h * q * bytesPerPixel))], { type: 'image/jpeg' });
    },
  };
  return { codec, calls };
}

describe('planResize', () => {
  it('turns 3000x4000 into 960x1280 and never enlarges', () => {
    expect(planResize(3000, 4000, 1280)).toEqual({ w: 960, h: 1280 });
    expect(planResize(4000, 3000, 1280)).toEqual({ w: 1280, h: 960 });
    expect(planResize(800, 600, 1280)).toEqual({ w: 800, h: 600 });
  });
});

describe('shrink', () => {
  it('lowers the quality until the output is at or under 300,000 bytes', async () => {
    const { codec, calls } = fakeCodec();
    const out = await shrink(image(3000, 4000), { maxEdge: LIMITS.photoMaxEdge, maxBytes: LIMITS.photoMaxBytes }, codec);
    expect(out.w).toBe(960);
    expect(out.h).toBe(1280);
    expect(out.bytes.length).toBeLessThanOrEqual(300_000);
    expect(calls.length).toBeGreaterThan(1);
    expect(calls.every((c) => c.w === 960 && c.h === 1280)).toBe(true);
    for (let i = 1; i < calls.length; i++) expect(calls[i]!.q).toBeLessThan(calls[i - 1]!.q);
    expect(out.quality).toBe(calls[calls.length - 1]!.q);
    // the quality before the last one did not fit
    const before = calls[calls.length - 2]!;
    expect(Math.round(before.w * before.h * before.q * 0.5)).toBeGreaterThan(300_000);
  });

  it('throws PhotoTooLarge when the lowest quality still does not fit', async () => {
    const { codec } = fakeCodec(10);
    await expect(shrink(image(3000, 4000), { maxEdge: 1280, maxBytes: 300_000 }, codec)).rejects.toBeInstanceOf(PhotoTooLarge);
  });

  it('throws PhotoUnreadable when the decoder fails', async () => {
    const { codec } = fakeCodec();
    const err = await shrink(new Blob(['broken']), { maxEdge: 1280, maxBytes: 300_000 }, codec).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PhotoUnreadable);
    expect((err as Error).name).toBe('PhotoUnreadable');
  });
});

describe('makeThumb', () => {
  it('is a JPEG data URL of at most 12 KB with a 160 px long edge', async () => {
    const { codec, calls } = fakeCodec();
    const src = await codec.decode(image(3000, 4000));
    const thumb = await makeThumb(src, codec);
    expect(thumb.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(thumb.length).toBeLessThanOrEqual(12_000);
    expect(calls[0]).toMatchObject({ w: 120, h: 160 });
  });

  it('steps down quality and size until it fits', async () => {
    const { codec } = fakeCodec(3);
    const thumb = await makeThumb(await codec.decode(image(3000, 4000)), codec);
    expect(thumb.length).toBeLessThanOrEqual(LIMITS.thumbMaxBytes);
  });
});

describe('Photos over a store', () => {
  const uid = 'u-asha';
  const setup = (refuse?: (op: 'read' | 'write', path: string) => boolean) => {
    const store = createLocalStore({ refuse });
    const { codec } = fakeCodec();
    const photos = createPhotos({ store, uid: () => uid, now: () => 1_000, codec });
    return { store, photos };
  };
  const fill = async (store: ReturnType<typeof createLocalStore>, ns: number[]) => {
    for (const n of ns) {
      const p: Photo = { id: `${uid}_${n}`, owner: uid, kind: 'plant', visibility: 'private', bytes: new Uint8Array([1]), w: 1, h: 1, createdAt: 1 };
      await store.put('photos', p);
    }
  };

  it('saves the shrunk photo in the lowest free slot and returns a thumbnail', async () => {
    const { store, photos } = setup();
    await fill(store, [0, 1, 3]);
    // another person's photos do not count
    await store.put('photos', { id: 'u-ravi_2', owner: 'u-ravi', kind: 'plant', visibility: 'private', bytes: new Uint8Array([1]), w: 1, h: 1, createdAt: 1 });
    const { photoId, thumb } = await photos.save(image(3000, 4000), 'plant', 'private');
    expect(photoId).toBe(`${uid}_2`);
    expect(thumb.length).toBeLessThanOrEqual(12_000);
    const doc = await store.get<Photo>(`photos/${photoId}`);
    expect(doc).toMatchObject({ id: photoId, owner: uid, kind: 'plant', visibility: 'private', w: 960, h: 1280, createdAt: 1_000 });
    expect(doc!.bytes.length).toBeLessThanOrEqual(300_000);
    expect(doc!.bytes).toBeInstanceOf(Uint8Array);
  });

  it('starts at slot 0', async () => {
    const { photos } = setup();
    expect((await photos.save(image(400, 300), 'space', 'private')).photoId).toBe(`${uid}_0`);
  });

  it('tries the next slot when a write is refused (another phone took it first)', async () => {
    const tried: string[] = [];
    const { photos } = setup((op, path) => {
      if (op === 'write') tried.push(path);
      return op === 'write' && path === `photos/${uid}_0`;
    });
    const { photoId } = await photos.save(image(1000, 1000), 'plant', 'private');
    expect(photoId).toBe(`${uid}_1`);
    expect(tried).toEqual([`photos/${uid}_0`, `photos/${uid}_1`]);
  });

  it('gives up after three refused slots with permission-denied', async () => {
    const { photos } = setup((op) => op === 'write');
    await expect(photos.save(image(1000, 1000), 'plant', 'private')).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('throws PhotoCapReached before any write when all 60 slots are taken', async () => {
    const { store, photos } = setup();
    await fill(store, Array.from({ length: LIMITS.photosPerUser }, (_, n) => n));
    const before = await store.count('photos');
    const watched: string[] = [];
    const strict = createPhotos({
      store: {
        ...store,
        put: async (col, doc) => {
          watched.push(`${col}/${doc.id}`);
          return store.put(col, doc);
        },
      },
      uid: () => uid,
      now: () => 1,
      codec: fakeCodec().codec,
    });
    const err = await strict.save(image(1000, 1000), 'plant', 'private').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PhotoCapReached);
    // s36 (data-6): the old text sent people to a removal the app did not have; this one names the places.
    expect((err as Error).message).toBe(
      "You have reached 60 photos. To free one, remove a plant's photo, a light photo, a saved photo check or a plant request.",
    );
    expect(watched).toEqual([]);
    expect(await store.count('photos')).toBe(before);
    await expect(photos.save(image(10, 10), 'plant', 'private')).rejects.toBeInstanceOf(PhotoCapReached);
  });

  it('url gives an address for the bytes; remove deletes the slot', async () => {
    const { store, photos } = setup();
    const { photoId } = await photos.save(image(500, 500), 'plant', 'private');
    const url = await photos.url(photoId);
    expect(url.startsWith('data:image/jpeg;base64,') || url.startsWith('blob:')).toBe(true);
    await photos.remove(photoId);
    expect(await store.get(`photos/${photoId}`)).toBeNull();
    await expect(photos.url(photoId)).rejects.toMatchObject({ code: 'not-found' });
  });

  it('forVision resizes to 1568 px and returns base64 without storing anything', async () => {
    const { codec, calls } = fakeCodec(0.2);
    const store = createLocalStore();
    const photos = createPhotos({ store, uid: () => uid, now: () => 1, codec });
    const out = await photos.forVision(image(3000, 4000));
    expect(out.mediaType).toBe('image/jpeg');
    expect(out.data.length).toBeLessThanOrEqual(LIMITS.visionMaxBase64);
    expect(calls[0]).toMatchObject({ w: 1176, h: 1568 });
    expect(await store.size()).toBe(0);
    await expect(photos.forVision(new Blob(['broken']))).rejects.toBeInstanceOf(PhotoUnreadable);
  });
});

describe('Photos.replace (s36, data-6)', () => {
  const uid = 'u-kabir';
  const CAP = LIMITS.photosPerUser;
  const doc = (n: number, kind: Photo['kind'] = 'plant'): Photo => ({ id: `${uid}_${n}`, owner: uid, kind, visibility: 'private', bytes: new Uint8Array([7]), w: 1, h: 1, createdAt: 1 });

  /** A local store holding `n` photos (slot 0 the floor plan), with every put and remove recorded in order. */
  async function setup(n: number, refuse?: (op: 'read' | 'write', path: string) => boolean) {
    const store = createLocalStore({ refuse });
    for (let i = 0; i < n; i++) await store.put('photos', doc(i, i === 0 ? 'plan' : 'plant'));
    await store.set(`users/${uid}`, { uid, displayName: 'Kabir Test', city: null, consentAt: 1, analyticsOn: false, isSeller: false, planPhotoId: `${uid}_0`, createdAt: 1 } satisfies Profile);
    const log: string[] = [];
    const spy = {
      ...store,
      put: async <T extends { id: string }>(col: string, d: T, o?: { confirm?: 'server' }) => {
        log.push(`put ${col}/${d.id}`);
        return store.put(col, d, o);
      },
      remove: async (path: string, o?: { confirm?: 'server' }) => {
        log.push(`remove ${path}`);
        return store.remove(path, o);
      },
    };
    const photos = createPhotos({ store: spy, uid: () => uid, now: () => 2_000, codec: fakeCodec().codec });
    return { store, spy, photos, log };
  }

  it('at 60 photos, replacing a plant photo succeeds: the old slot is freed, then the new photo takes it', async () => {
    const { store, photos, log } = await setup(CAP);
    const { photoId, thumb } = await photos.replace(`${uid}_5`, { file: image(800, 600), kind: 'plant', visibility: 'private' });
    expect(photoId).toBe(`${uid}_5`);
    expect(thumb.startsWith('data:image/jpeg;base64,')).toBe(true);
    expect(log).toEqual([`remove photos/${uid}_5`, `put photos/${uid}_5`]);
    expect(await store.get<Photo>(`photos/${uid}_5`)).toMatchObject({ createdAt: 2_000, w: 800, h: 600 });
    expect(await store.count('photos', { where: [['owner', '==', uid]] })).toBe(CAP);
  });

  it('at 60 photos, replacing the floor plan succeeds and the profile points at the new picture', async () => {
    const { store, spy, photos, log } = await setup(CAP);
    const id = await setPlanPhoto({ store: spy, uid, clock: { now: () => 2_000 }, photos }, image(1200, 900));
    expect(id).toBe(`${uid}_0`);
    expect(log).toEqual([`remove photos/${uid}_0`, `put photos/${uid}_0`]);
    expect(await store.get<Photo>(`photos/${uid}_0`)).toMatchObject({ kind: 'plan', createdAt: 2_000 });
    expect(await store.get<Profile>(`users/${uid}`)).toMatchObject({ planPhotoId: `${uid}_0` });
  });

  it('below the cap the new photo is saved before the old one is removed', async () => {
    const { store, photos, log } = await setup(10);
    const { photoId } = await photos.replace(`${uid}_4`, { file: image(800, 600), kind: 'plant', visibility: 'private' });
    expect(photoId).toBe(`${uid}_10`);
    expect(log).toEqual([`put photos/${uid}_10`, `remove photos/${uid}_4`]);
    expect(await store.get(`photos/${uid}_4`)).toBeNull();
  });

  it('with no old photo, replace is a plain save', async () => {
    const { photos, log } = await setup(2);
    expect((await photos.replace(undefined, { file: image(80, 60), kind: 'plant', visibility: 'private' })).photoId).toBe(`${uid}_2`);
    expect(log).toEqual([`put photos/${uid}_2`]);
  });

  it('at the cap an unreadable file costs nothing: the old photo stays', async () => {
    const { store, photos, log } = await setup(CAP);
    await expect(photos.replace(`${uid}_5`, { file: new Blob(['broken']), kind: 'plant', visibility: 'private' })).rejects.toBeInstanceOf(PhotoUnreadable);
    expect(log).toEqual([]);
    expect(await store.get(`photos/${uid}_5`)).not.toBeNull();
  });

  it('at the cap, a save that fails after the old photo went says so, and the floor plan stops pointing at it', async () => {
    const { store, spy } = await setup(CAP);
    let removed = false;
    const failing = {
      ...spy,
      remove: async (path: string, o?: { confirm?: 'server' }) => {
        await spy.remove(path, o);
        removed = true;
      },
      // Every photo write after the removal fails (the connection drops at the worst moment).
      put: async <T extends { id: string }>(col: string, d: T, o?: { confirm?: 'server' }) =>
        removed ? Promise.reject(Object.assign(new Error('lost'), { code: 'deadline-exceeded' })) : spy.put(col, d, o),
    };
    const photos = createPhotos({ store: failing, uid: () => uid, now: () => 3_000, codec: fakeCodec().codec });
    const err = await setPlanPhoto({ store, uid, clock: { now: () => 3_000 }, photos }, image(1200, 900)).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PhotoOldGone);
    expect(photoErrorText(err)).toBe('The old photo was removed to make room, and the new one did not save. Try adding it again.');
    expect(await store.get(`photos/${uid}_0`)).toBeNull();
    expect((await store.get<Profile>(`users/${uid}`))?.planPhotoId).toBeUndefined();
  });

  it('replacePhoto falls back to save then remove for Photos without replace', async () => {
    const order: string[] = [];
    const bare = {
      save: async () => (order.push('save'), { photoId: 'new', thumb: 't' }),
      remove: async (id: string) => void order.push(`remove ${id}`),
    };
    expect(await replacePhoto(bare, 'old', { file: image(1, 1), kind: 'plant', visibility: 'private' })).toEqual({ photoId: 'new', thumb: 't' });
    expect(order).toEqual(['save', 'remove old']);
  });

  it('the cap message names where a photo can be removed', () => {
    expect(photoErrorText(new PhotoCapReached())).toBe(
      "You have reached 60 photos. To free one, remove a plant's photo, a light photo, a saved photo check or a plant request.",
    );
  });
});
