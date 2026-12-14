// Wave 26 (s62): thumbnails are the chosen square of the photo, the stored photo stays whole, and
// rethumb cuts a new square from a stored photo without writing anything.
import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../config/app';
import type { Photo } from '../../domain/types';
import { createLocalStore } from './localStore';
import { paths } from './paths';
import { createPhotos, fitSquare, makeSquareThumb, replacePhoto, squareCrop, type Crop, type Decoded, type PhotoCodec } from './photos';
import type { Store } from './store';

/**
 * A test codec with real pixels. An image is a function from a point (0 to 1 on each axis) to a colour
 * letter. `encode` samples the drawn picture on an 8 x 8 grid (the centre of each cell) and writes
 * `{ w, h, grid }` as JSON, so a thumbnail's pixel colours can be read back, and `decode` reads that
 * JSON (or a test image's description) back into an image.
 */
type Pixels = (u: number, v: number) => string;
const GRID = 8;

/** Four coloured quarters: red top-left, green top-right, blue bottom-left, yellow bottom-right. */
const quarters: Pixels = (u, v) => (v < 0.5 ? (u < 0.5 ? 'R' : 'G') : u < 0.5 ? 'B' : 'Y');

/** A tall picture: white, with a coloured band (P) across its bottom quarter. */
const band: Pixels = (_u, v) => (v >= 0.75 ? 'P' : 'W');

const IMAGES: Record<string, Pixels> = { quarters, band };

function imageBlob(name: keyof typeof IMAGES, w: number, h: number): Blob {
  return new Blob([JSON.stringify({ image: name, w, h })], { type: 'image/jpeg' });
}

function gridPixels(grid: string[]): Pixels {
  return (u, v) => grid[Math.min(GRID - 1, Math.floor(v * GRID))]![Math.min(GRID - 1, Math.floor(u * GRID))]!;
}

function pixelCodec() {
  const encodes: { w: number; h: number; q: number; crop?: Crop }[] = [];
  const codec: PhotoCodec = {
    async decode(blob) {
      const d = JSON.parse(await blob.text()) as { image?: string; w: number; h: number; grid?: string[] };
      const px = d.grid ? gridPixels(d.grid) : IMAGES[d.image!];
      if (!px) throw new Error('cannot decode');
      return { width: d.w, height: d.h, source: px } satisfies Decoded;
    },
    async encode(src, w, h, q, crop) {
      encodes.push({ w, h, q, crop });
      const px = src.source as Pixels;
      const c = crop ?? { sx: 0, sy: 0, sw: src.width, sh: src.height };
      const grid: string[] = [];
      for (let r = 0; r < GRID; r++) {
        let row = '';
        for (let k = 0; k < GRID; k++) {
          // the centre of output cell (k, r), mapped back through the crop into the source
          const sx = c.sx + ((k + 0.5) / GRID) * c.sw;
          const sy = c.sy + ((r + 0.5) / GRID) * c.sh;
          row += px(sx / src.width, sy / src.height);
        }
        grid.push(row);
      }
      return new Blob([JSON.stringify({ w, h, grid })], { type: 'image/jpeg' });
    },
  };
  return { codec, encodes };
}

/** Reads a thumbnail data URL back into its size and 8 x 8 colour grid. */
function readThumb(url: string): { w: number; h: number; grid: string[] } {
  expect(url.startsWith('data:image/jpeg;base64,')).toBe(true);
  return JSON.parse(atob(url.slice('data:image/jpeg;base64,'.length))) as { w: number; h: number; grid: string[] };
}

const colours = (grid: string[]) => [...new Set(grid.join(''))].sort().join('');

/** A store that records every write, to show rethumb writes nothing. */
function spyStore(base: Store) {
  const writes: string[] = [];
  const store: Store = {
    ...base,
    get: base.get.bind(base),
    list: base.list.bind(base),
    watch: base.watch.bind(base),
    count: base.count.bind(base),
    listGroup: base.listGroup.bind(base),
    put: async (col, doc, opts) => (writes.push(`put ${col}/${doc.id}`), base.put(col, doc, opts)),
    set: async (p, d) => (writes.push(`set ${p}`), base.set(p, d)),
    patch: async (p, f) => (writes.push(`patch ${p}`), base.patch(p, f)),
    remove: async (p, opts) => (writes.push(`remove ${p}`), base.remove(p, opts)),
  };
  return { store, writes };
}

const UID = 'u-meera';

function setup() {
  const { store, writes } = spyStore(createLocalStore());
  const { codec, encodes } = pixelCodec();
  const photos = createPhotos({ store, uid: () => UID, now: () => 1_000, codec });
  return { store, writes, photos, encodes };
}

describe('fitSquare and squareCrop', () => {
  it('centres the largest square when none is given', () => {
    expect(squareCrop(400, 200)).toEqual({ sx: 100, sy: 0, sw: 200, sh: 200 });
    expect(squareCrop(240, 480)).toEqual({ sx: 0, sy: 120, sw: 240, sh: 240 });
    expect(squareCrop(300, 300)).toEqual({ sx: 0, sy: 0, sw: 300, sh: 300 });
  });

  it('moves a square that spills over an edge back inside', () => {
    // size 0.5 of a 400 x 200 photo is 100 px; x 0.9 would end at 460
    expect(squareCrop(400, 200, { x: 0.9, y: 0.8, size: 0.5 })).toEqual({ sx: 300, sy: 100, sw: 100, sh: 100 });
    expect(squareCrop(400, 200, { x: -0.3, y: -1, size: 0.5 })).toEqual({ sx: 0, sy: 0, sw: 100, sh: 100 });
    expect(fitSquare(400, 200, { x: 0.9, y: 0.8, size: 0.5 })).toEqual({ x: 0.75, y: 0.5, size: 0.5 });
  });

  it('clamps a size outside (0, 1]', () => {
    expect(fitSquare(400, 200, { x: 0, y: 0, size: 3 }).size).toBe(1);
    expect(fitSquare(400, 200, { x: 0, y: 0, size: Number.NaN }).size).toBe(1);
    expect(fitSquare(400, 200, { x: 0, y: 0, size: 0 }).size).toBeGreaterThan(0);
    expect(fitSquare(400, 200, { x: 0, y: 0, size: -2 }).size).toBeGreaterThan(0);
    const big = squareCrop(400, 200, { x: 0.2, y: 0.4, size: 9 });
    expect(big).toEqual({ sx: 80, sy: 0, sw: 200, sh: 200 });
  });
});

describe('square thumbnails', () => {
  it('the default thumbnail is the centred square, cut at 160 x 160', async () => {
    const { codec } = pixelCodec();
    const src = await codec.decode(imageBlob('quarters', 400, 400));
    const t = readThumb(await makeSquareThumb(src, codec));
    expect([t.w, t.h]).toEqual([LIMITS.thumbEdge, LIMITS.thumbEdge]);
    // the whole square photo: four quarters
    expect(t.grid[0]![0]).toBe('R');
    expect(t.grid[0]![7]).toBe('G');
    expect(t.grid[7]![0]).toBe('B');
    expect(t.grid[7]![7]).toBe('Y');
  });

  it('a wide photo without a square shows its centre', async () => {
    const { codec } = pixelCodec();
    // 800 x 400: the centred square spans x 200..600, which is half of each quarter column
    const src = await codec.decode(imageBlob('quarters', 800, 400));
    const t = readThumb(await makeSquareThumb(src, codec));
    expect(t.grid[0]).toBe('RRRRGGGG');
    expect(t.grid[7]).toBe('BBBBYYYY');
  });

  it('each chosen quarter gives a thumbnail of that one colour', async () => {
    const { codec } = pixelCodec();
    const src = await codec.decode(imageBlob('quarters', 400, 400));
    const pick = async (x: number, y: number) => colours(readThumb(await makeSquareThumb(src, codec, { x, y, size: 0.5 })).grid);
    expect(await pick(0, 0)).toBe('R');
    expect(await pick(0.5, 0)).toBe('G');
    expect(await pick(0, 0.5)).toBe('B');
    expect(await pick(0.5, 0.5)).toBe('Y');
  });

  it('save cuts the thumbnail at the square and keeps the stored photo whole', async () => {
    const { photos, store, encodes } = setup();
    const saved = await photos.save(imageBlob('quarters', 600, 400), 'plant', 'private', { x: 0.5, y: 0.5, size: 0.5 });
    // 0.5 of the 400 px short edge is 200 px from (300, 200): the yellow quarter
    expect(colours(readThumb(saved.thumb).grid)).toBe('Y');
    expect(readThumb(saved.thumb).w).toBe(160);
    const photo = await store.get<Photo>(paths.photo(saved.photoId));
    expect([photo!.w, photo!.h]).toEqual([600, 400]);
    // the stored photo was drawn without a crop, so it holds all four colours
    expect(encodes.find((e) => e.w === 600 && e.h === 400)?.crop).toBeUndefined();
    const whole = JSON.parse(new TextDecoder().decode(photo!.bytes)) as { grid: string[] };
    expect(colours(whole.grid)).toBe('BGRY');
  });

  it('a tall photo with the square moved down shows the band at its bottom', async () => {
    const { photos } = setup();
    const saved = await photos.save(imageBlob('band', 240, 480), 'plant', 'private', { x: 0, y: 1, size: 1 });
    const t = readThumb(saved.thumb);
    // the bottom square (y 240..480) holds the band in its lower half
    expect(t.grid[0]).toBe('WWWWWWWW');
    expect(t.grid[7]).toBe('PPPPPPPP');
    const centred = readThumb((await photos.save(imageBlob('band', 240, 480), 'plant', 'private')).thumb);
    expect(colours(centred.grid)).toBe('W');
  });

  it('keeps the size limit: a thumbnail never passes thumbMaxBytes', async () => {
    const { photos } = setup();
    const saved = await photos.save(imageBlob('quarters', 3000, 4000), 'plant', 'private');
    expect(saved.thumb.length).toBeLessThanOrEqual(LIMITS.thumbMaxBytes);
  });

  it('replacePhoto carries the square', async () => {
    const { photos } = setup();
    const first = await photos.save(imageBlob('quarters', 400, 400), 'listing', 'members');
    const next = await replacePhoto(photos, first.photoId, { file: imageBlob('quarters', 400, 400), kind: 'listing', visibility: 'members', square: { x: 0, y: 0.5, size: 0.5 } });
    expect(colours(readThumb(next.thumb).grid)).toBe('B');
  });

  it('replacePhoto without Photos.replace passes the square to save', async () => {
    const calls: unknown[][] = [];
    const stand = {
      save: async (...a: unknown[]) => (calls.push(a), { photoId: 'p1', thumb: 'data:image/jpeg;base64,AA' }),
      remove: async () => undefined,
    };
    const square = { x: 0.1, y: 0.2, size: 0.5 };
    const file = new Blob(['x']);
    await replacePhoto(stand, 'old', { file, kind: 'post', visibility: 'members', square });
    expect(calls[0]).toEqual([file, 'post', 'members', square]);
    await replacePhoto(stand, null, { file, kind: 'post', visibility: 'members' });
    expect(calls[1]).toEqual([file, 'post', 'members']);
  });
});

describe('rethumb', () => {
  it('returns a new square from the stored photo and writes nothing', async () => {
    const { photos, writes } = setup();
    const saved = await photos.save(imageBlob('quarters', 400, 400), 'listing', 'members');
    expect(colours(readThumb(saved.thumb).grid)).toBe('BGRY');
    writes.length = 0;
    const next = await photos.rethumb!(saved.photoId, { x: 0.5, y: 0, size: 0.5 });
    expect(next).not.toBe(saved.thumb);
    const t = readThumb(next);
    expect([t.w, t.h]).toEqual([160, 160]);
    expect(colours(t.grid)).toBe('G');
    expect(writes).toEqual([]);
  });

  it('rejects for a photo that is not there', async () => {
    const { photos } = setup();
    await expect(photos.rethumb!(`${UID}_9`, { x: 0, y: 0, size: 1 })).rejects.toMatchObject({ code: 'not-found' });
  });
});
