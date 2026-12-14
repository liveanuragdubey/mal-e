// Photos: shrink on the phone to JPEG (long edge 1280 px, at most 300,000 bytes), a 160 px square
// thumbnail cut at the chosen square (wave 26) as a data URL of at most 12 KB, and storage in `photos/` under slot ids `${uid}_${n}` (n 0 to 59).
// The image decoder and the JPEG encoder are injected (PhotoCodec) so the loop is testable in jsdom.

import { LIMITS } from '../../config/app';
import type { Ms, Photo, PhotoSquare } from '../../domain/types';
import { paths } from './paths';
import { hasCode, StoreError, type PhotoInput, type Photos, type ReadOptions, type Store } from './store';

// ---- Errors. `name` and `code` carry the error's name so photoErrorText (src/ui) can match either.

export class PhotoTooLarge extends Error {
  readonly code = 'PhotoTooLarge';
  constructor(message = 'The photo is too large even at the lowest quality') {
    super(message);
    this.name = 'PhotoTooLarge';
  }
}

export class PhotoUnreadable extends Error {
  readonly code = 'PhotoUnreadable';
  constructor(message = 'The phone could not read this image') {
    super(message);
    this.name = 'PhotoUnreadable';
  }
}

export class PhotoCapReached extends Error {
  readonly code = 'PhotoCapReached';
  constructor(message = CAP_MESSAGE) {
    super(message);
    this.name = 'PhotoCapReached';
  }
}

/** The cap message names the places in the app where a photo can be removed (s36, data-6). */
export const CAP_MESSAGE =
  "You have reached 60 photos. To free one, remove a plant's photo, a light photo, a saved photo check or a plant request.";

/** s36: photo slots come from the server only, so a save with no connection is refused before any write. */
export class PhotoNeedsConnection extends Error {
  readonly code = 'PhotoNeedsConnection';
  constructor(message = 'Photos need a connection. Try again when you are online.') {
    super(message);
    this.name = 'PhotoNeedsConnection';
  }
}

/** s36: a replace at the cap removed the old photo to free its slot, then the new one did not save. */
export class PhotoOldGone extends Error {
  readonly code = 'PhotoOldGone';
  constructor(
    readonly cause?: unknown,
    message = 'The old photo was removed to make room, and the new one did not save. Try adding it again.',
  ) {
    super(message);
    this.name = 'PhotoOldGone';
  }
}

// ---- The codec.

/** A decoded image: its size and whatever the encoder needs to draw it. */
export type Decoded = { width: number; height: number; source: unknown; close?: () => void };

/** A part of the source image in source pixels: top-left corner and size (wave 26). */
export type Crop = { sx: number; sy: number; sw: number; sh: number };

export interface PhotoCodec {
  /** Rejects when the image cannot be read (some HEIC files, very large images). */
  decode(blob: Blob): Promise<Decoded>;
  /**
   * Draws the image at w x h and encodes it as JPEG at the given quality (0 to 1). With `crop`, only
   * that part of the source is drawn, scaled to w x h (the square thumbnail).
   */
  encode(src: Decoded, w: number, h: number, quality: number, crop?: Crop): Promise<Blob>;
}

/** Qualities the shrink loop tries, highest first. */
export const QUALITIES = [0.85, 0.75, 0.65, 0.55, 0.45, 0.35, 0.25] as const;
const THUMB_QUALITIES = [0.7, 0.55, 0.4, 0.3, 0.2] as const;

/** The size to draw at: the long edge at most maxEdge, never enlarged, aspect kept. */
export function planResize(w: number, h: number, maxEdge: number): { w: number; h: number } {
  const long = Math.max(w, h);
  if (long <= maxEdge) return { w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)) };
  const k = maxEdge / long;
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

export async function blobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') return new Uint8Array(await blob.arrayBuffer());
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
    r.onerror = () => reject(r.error);
    r.readAsArrayBuffer(blob);
  });
}

export function toBase64(bytes: Uint8Array): string {
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(bin);
}

async function decodeOrThrow(blob: Blob, codec: PhotoCodec): Promise<Decoded> {
  try {
    const d = await codec.decode(blob);
    if (!d || !(d.width > 0) || !(d.height > 0)) throw new Error('empty image');
    return d;
  } catch (e) {
    if (e instanceof PhotoUnreadable) throw e;
    throw new PhotoUnreadable();
  }
}

async function encodeOrThrow(codec: PhotoCodec, src: Decoded, w: number, h: number, q: number, crop?: Crop): Promise<Blob> {
  try {
    return crop ? await codec.encode(src, w, h, q, crop) : await codec.encode(src, w, h, q);
  } catch {
    throw new PhotoUnreadable();
  }
}

export type Shrunk = { bytes: Uint8Array; w: number; h: number; quality: number };

/** The shrink loop on a decoded image: lower the quality until the JPEG fits maxBytes. */
export async function shrinkDecoded(src: Decoded, opts: { maxEdge: number; maxBytes: number }, codec: PhotoCodec): Promise<Shrunk> {
  const { w, h } = planResize(src.width, src.height, opts.maxEdge);
  for (const quality of QUALITIES) {
    const out = await encodeOrThrow(codec, src, w, h, quality);
    if (out.size <= opts.maxBytes) return { bytes: await blobBytes(out), w, h, quality };
  }
  throw new PhotoTooLarge();
}

/** Decode, resize to maxEdge and lower the quality until the JPEG is at most maxBytes. */
export async function shrink(blob: Blob, opts: { maxEdge: number; maxBytes: number }, codec: PhotoCodec = browserCodec): Promise<Shrunk> {
  const src = await decodeOrThrow(blob, codec);
  try {
    return await shrinkDecoded(src, opts, codec);
  } finally {
    src.close?.();
  }
}

/**
 * A JPEG data URL of the whole image, long edge thumbEdge, at most thumbMaxBytes characters. Since wave
 * 26 saved photos use makeSquareThumb; this stays for callers that want the whole picture small.
 */
export async function makeThumb(
  src: Decoded,
  codec: PhotoCodec = browserCodec,
  opts: { edge: number; maxBytes: number } = { edge: LIMITS.thumbEdge, maxBytes: LIMITS.thumbMaxBytes },
): Promise<string> {
  for (const edge of [opts.edge, Math.round(opts.edge * 0.75), Math.round(opts.edge * 0.5)]) {
    const { w, h } = planResize(src.width, src.height, edge);
    for (const q of THUMB_QUALITIES) {
      const out = await encodeOrThrow(codec, src, w, h, q);
      const url = 'data:image/jpeg;base64,' + toBase64(await blobBytes(out));
      if (url.length <= opts.maxBytes) return url;
    }
  }
  throw new PhotoTooLarge('The thumbnail does not fit');
}

// ---- Square thumbnails (wave 26).

/** The smallest square side the app cuts, as a fraction of the shorter edge (a size at or below 0 becomes this). */
export const MIN_SQUARE_SIZE = 0.05;

/** The largest centred square: the default when no square was chosen. */
export const CENTRED_SQUARE: PhotoSquare = { x: NaN, y: NaN, size: 1 };

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * A square that fits the photo: `size` held to (0, 1] (at or below 0 becomes MIN_SQUARE_SIZE, above 1
 * or not a number becomes 1), and a corner that would spill over an edge moved back inside. A corner
 * that is not a number centres the square on that axis. `w` and `h` are the photo's size in pixels.
 */
export function fitSquare(w: number, h: number, square?: PhotoSquare | null): PhotoSquare {
  const sq = square ?? CENTRED_SQUARE;
  const size = !Number.isFinite(sq.size) || sq.size > 1 ? 1 : sq.size <= 0 ? MIN_SQUARE_SIZE : Math.max(sq.size, MIN_SQUARE_SIZE);
  const short = Math.min(w, h);
  const sideX = w > 0 ? (size * short) / w : 1; // the side as a fraction of the width
  const sideY = h > 0 ? (size * short) / h : 1; // and of the height
  const x = Number.isFinite(sq.x) ? clamp(sq.x, 0, 1 - sideX) : (1 - sideX) / 2;
  const y = Number.isFinite(sq.y) ? clamp(sq.y, 0, 1 - sideY) : (1 - sideY) / 2;
  return { x, y, size };
}

/** The square in source pixels, kept inside the image. */
export function squareCrop(w: number, h: number, square?: PhotoSquare | null): Crop {
  const fit = fitSquare(w, h, square);
  const side = Math.max(1, Math.min(w, h, Math.round(fit.size * Math.min(w, h))));
  const sx = clamp(Math.round(fit.x * w), 0, w - side);
  const sy = clamp(Math.round(fit.y * h), 0, h - side);
  return { sx, sy, sw: side, sh: side };
}

/**
 * A square JPEG data URL of the image cut at `square` (the largest centred square without one): side
 * thumbEdge px (never enlarged past the square's own pixels), at most thumbMaxBytes characters. The
 * quality ladder steps down first, then the side (3/4, then 1/2).
 */
export async function makeSquareThumb(
  src: Decoded,
  codec: PhotoCodec = browserCodec,
  square?: PhotoSquare | null,
  opts: { edge: number; maxBytes: number } = { edge: LIMITS.thumbEdge, maxBytes: LIMITS.thumbMaxBytes },
): Promise<string> {
  const crop = squareCrop(src.width, src.height, square);
  for (const edge of [opts.edge, Math.round(opts.edge * 0.75), Math.round(opts.edge * 0.5)]) {
    const side = Math.max(1, Math.min(edge, crop.sw));
    for (const q of THUMB_QUALITIES) {
      const out = await encodeOrThrow(codec, src, side, side, q, crop);
      const url = 'data:image/jpeg;base64,' + toBase64(await blobBytes(out));
      if (url.length <= opts.maxBytes) return url;
    }
  }
  throw new PhotoTooLarge('The thumbnail does not fit');
}

// ---- The browser codec (canvas). Not used under vitest: tests pass a fake codec.

async function decodeInBrowser(blob: Blob): Promise<Decoded> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' });
      return { width: bmp.width, height: bmp.height, source: bmp, close: () => bmp.close() };
    } catch {
      // fall through to an <img>, which reads a few formats createImageBitmap refuses on some phones
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return { width: img.naturalWidth, height: img.naturalHeight, source: img };
  } catch {
    throw new PhotoUnreadable();
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function encodeInBrowser(src: Decoded, w: number, h: number, quality: number, crop?: Crop): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new PhotoUnreadable();
  ctx.fillStyle = 'white'; // transparent PNG areas would turn black in a JPEG
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  if (crop) ctx.drawImage(src.source as CanvasImageSource, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, w, h);
  else ctx.drawImage(src.source as CanvasImageSource, 0, 0, w, h);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  canvas.width = 0;
  canvas.height = 0;
  if (!blob) throw new PhotoUnreadable();
  return blob;
}

export const browserCodec: PhotoCodec = { decode: decodeInBrowser, encode: encodeInBrowser };

// ---- Photos over a Store.

export type PhotosOptions = {
  store: Store;
  /** The signed-in person's uid, read at call time. */
  uid: () => string | null;
  now: () => Ms;
  codec?: PhotoCodec;
};

/** How many refused writes save tolerates before giving up (a slot another phone took first). */
const SLOT_TRIES = 3;

/**
 * Slots per block in the gap search. With held at most 59 that is at most 8 block counts, and the
 * first block with room needs at most 7 single counts (its last slot follows from the block count),
 * so a save makes at most 1 + 8 + 7 = 16 count calls. Firestore's `in` takes at most 30 values.
 */
const SLOT_BLOCK = 8;

/** The result of the slot search: free slot numbers, lowest first, and how many slots the person holds. */
export type SlotPlan = { free: number[]; held: number };

/**
 * Finds the lowest free photo slots with `count` queries only: no photo document is read.
 * Every query has ['owner', '==', uid] first, so the rules can prove it reads only the caller's photos.
 * Returns up to `want` slots known to be free, lowest first, stopping at the first slot it cannot vouch for.
 */
export async function findFreeSlots(store: Store, uid: string, want = SLOT_TRIES): Promise<SlotPlan> {
  const cap = LIMITS.photosPerUser;
  const owner: [string, '==', string] = ['owner', '==', uid];
  // s36: the server's counts only. This phone's cache rarely holds every photo, so a count from it
  // would offer a slot another photo already holds.
  const server: ReadOptions = { source: 'server' };
  const countIds = (ns: number[]) =>
    store.count(paths.photos, { where: [owner, ['id', 'in', ns.map((n) => paths.photoSlot(uid, n))]] }, server);

  // Round 1: how many photos the person holds.
  const held = await store.count(paths.photos, { where: [owner] }, server);
  if (held >= cap) return { free: [], held };

  // Round 2: blocks over slots 0 to held-1. When all `held` photos sit there, there is no gap below held.
  const blocks: number[][] = [];
  for (let start = 0; start < held; start += SLOT_BLOCK) {
    blocks.push(range(start, Math.min(start + SLOT_BLOCK, held)));
  }
  const blockCounts = await Promise.all(blocks.map(countIds));
  const below = blockCounts.reduce((a, b) => a + b, 0);
  if (below >= held) {
    return { free: range(held, Math.min(held + want, cap)), held };
  }

  // Round 3: single slots in the first block with room (all but its last slot, which the block count gives).
  const first = blocks.findIndex((b, i) => blockCounts[i]! < b.length);
  const free: number[] = [];
  if (first >= 0) {
    const block = blocks[first]!;
    const singles = await Promise.all(block.slice(0, -1).map((n) => countIds([n])));
    const lastTaken = blockCounts[first]! - singles.reduce((a, b) => a + b, 0) > 0;
    block.forEach((n, i) => {
      const taken = i < singles.length ? singles[i]! > 0 : lastTaken;
      if (!taken) free.push(n);
    });
    // Later blocks: an empty block is free throughout, a full one is skipped, a mixed one ends what we know.
    for (let i = first + 1; i < blocks.length && free.length < want; i++) {
      const c = blockCounts[i]!;
      if (c === 0) free.push(...blocks[i]!);
      else if (c < blocks[i]!.length) break;
    }
  }
  // Slots from `held` up are not vouched for here: held - below of them are taken.
  return { free: free.slice(0, want), held };
}

function range(from: number, to: number): number[] {
  const out: number[] = [];
  for (let n = from; n < to; n++) out.push(n);
  return out;
}

/**
 * The step that moves a record's pointer (s45), passed as `input.repoint`: `saved` points the record at the new photo, `null`
 * clears it. `replace` calls it at the one moment that keeps every pointer true: below the cap after
 * the new photo is on the server and before the old one is removed; at the cap before the old one is
 * removed (null), and again once the new photo is saved.
 */
export type Repoint = (saved: { photoId: string; thumb: string } | null) => Promise<void>;

/**
 * The input `createPhotos().replace` takes: a PhotoInput that may carry the re-point step. It rides in
 * the input so `Photos.replace` in the spine keeps its two arguments.
 */
export type ReplaceInput = PhotoInput & { repoint?: Repoint };

/** `Photos.replace` as `createPhotos` implements it. */
export type ReplaceWithRepoint = (oldId: string | null | undefined, input: ReplaceInput) => Promise<{ photoId: string; thumb: string }>;

/** A shrunk photo and its thumbnail, ready to store. */
type Prepared = { shrunk: Shrunk; thumb: string };

/** True for the errors that mean the server could not be reached. */
function offline(e: unknown): boolean {
  return hasCode(e, 'unavailable') || (typeof e === 'object' && e !== null && (e as { code?: unknown }).code === 'unavailable');
}

export function createPhotos(opts: PhotosOptions): Photos & { replace: ReplaceWithRepoint } {
  const { store } = opts;
  const codec = opts.codec ?? browserCodec;
  const urls = new Map<string, string>();

  function needUid(): string {
    const uid = opts.uid();
    if (!uid) throw new StoreError('permission-denied', 'Sign in to keep photos');
    return uid;
  }

  /** The slot search on the server; no connection becomes PhotoNeedsConnection. */
  async function plan(uid: string): Promise<SlotPlan> {
    try {
      return await findFreeSlots(store, uid);
    } catch (e) {
      if (offline(e)) throw new PhotoNeedsConnection();
      throw e;
    }
  }

  async function prepare(file: Blob, square?: PhotoSquare): Promise<Prepared> {
    const src = await decodeOrThrow(file, codec);
    try {
      const shrunk = await shrinkDecoded(src, { maxEdge: LIMITS.photoMaxEdge, maxBytes: LIMITS.photoMaxBytes }, codec);
      // The square is cut from the full decoded image; the stored photo stays whole.
      const thumb = await makeSquareThumb(src, codec, square);
      return { shrunk, thumb };
    } finally {
      src.close?.();
    }
  }

  /** Writes the photo into the first free slot the server accepts. Resolves once the server holds it. */
  async function store1(uid: string, p: SlotPlan, ready: Prepared, kind: Photo['kind'], visibility: Photo['visibility']) {
    if (p.held >= LIMITS.photosPerUser) throw new PhotoCapReached();
    if (p.free.length === 0) {
      // Only when the photos changed between the counts (another phone saving or removing).
      throw new StoreError('permission-denied', 'Your photos changed while saving. Try again.');
    }
    const free = p.free.map((n) => paths.photoSlot(uid, n));
    const freeTotal = LIMITS.photosPerUser - p.held;
    let lastError: unknown = null;
    for (const id of free.slice(0, SLOT_TRIES)) {
      const doc: Photo = { id, owner: uid, kind, visibility, bytes: ready.shrunk.bytes, w: ready.shrunk.w, h: ready.shrunk.h, createdAt: opts.now() };
      try {
        // Confirmed by the server: a queued create could land in a slot another photo holds.
        await store.put(paths.photos, doc, { confirm: 'server' });
        return { photoId: id, thumb: ready.thumb };
      } catch (e) {
        if (offline(e)) throw new PhotoNeedsConnection();
        if (!hasCode(e, 'permission-denied')) throw e;
        lastError = e; // another phone took this slot first: try the next one
      }
    }
    if (freeTotal <= free.length) throw new PhotoCapReached();
    throw lastError;
  }

  function forget(photoId: string): void {
    const url = urls.get(photoId);
    urls.delete(photoId);
    if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
  }

  /**
   * Points the record at a photo that is already on the server. When that write fails the new photo
   * is removed again (nothing names it), and the error goes on to the caller.
   */
  async function pointOrDrop(saved: { photoId: string; thumb: string }, repoint: Repoint): Promise<void> {
    try {
      await repoint(saved);
    } catch (e) {
      await store.remove(paths.photo(saved.photoId)).catch(() => undefined);
      forget(saved.photoId);
      throw e;
    }
  }

  async function save(file: Blob, kind: Photo['kind'], visibility: Photo['visibility'], square?: PhotoSquare) {
    const uid = needUid();
    // Counts only: listing the person's photos would download every one of them (up to 60 x 300 KB).
    const p = await plan(uid);
    if (p.held >= LIMITS.photosPerUser) throw new PhotoCapReached();
    const ready = await prepare(file, square);
    return store1(uid, p, ready, kind, visibility);
  }

  return {
    save,

    async replace(oldId, input: ReplaceInput) {
      const { repoint } = input;
      const uid = needUid();
      if (!oldId) {
        const saved = await save(input.file, input.kind, input.visibility, input.square);
        if (repoint) await pointOrDrop(saved, repoint);
        return saved;
      }
      const first = await plan(uid);
      // Read the image before anything is removed, so an unreadable file never costs the old photo.
      const ready = await prepare(input.file, input.square);
      if (first.held < LIMITS.photosPerUser) {
        // Below the cap: the new photo is on the server, then the record points at it, then the old one goes.
        const saved = await store1(uid, first, ready, input.kind, input.visibility);
        if (repoint) await pointOrDrop(saved, repoint);
        if (saved.photoId !== oldId) {
          // Nothing points at the old photo now; a failed removal leaves an orphan and no wrong picture.
          await store.remove(paths.photo(oldId)).catch(() => undefined);
          forget(oldId);
        }
        return saved;
      }
      // At the cap (s45): the record lets go of the old photo first, so a record never names a slot
      // that is free or that another photo took. Then the old slot is freed on the server and the new
      // photo saved into it. If anything after the clear fails, the record stays cleared.
      if (repoint) await repoint(null);
      try {
        await store.remove(paths.photo(oldId), { confirm: 'server' });
      } catch (e) {
        if (offline(e)) throw new PhotoNeedsConnection();
        throw e;
      }
      forget(oldId);
      let saved: { photoId: string; thumb: string };
      try {
        saved = await store1(uid, await plan(uid), ready, input.kind, input.visibility);
      } catch (e) {
        throw new PhotoOldGone(e);
      }
      if (repoint) {
        try {
          await pointOrDrop(saved, repoint);
        } catch (e) {
          throw new PhotoOldGone(e);
        }
      }
      return saved;
    },

    async url(photoId) {
      const cached = urls.get(photoId);
      if (cached) return cached;
      const photo = await store.get<Photo>(paths.photo(photoId));
      if (!photo) throw new StoreError('not-found', `No photo ${photoId}`);
      let url: string;
      if (typeof URL.createObjectURL === 'function') {
        const bytes = new Uint8Array(photo.bytes);
        url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
      } else {
        url = 'data:image/jpeg;base64,' + toBase64(photo.bytes);
      }
      urls.set(photoId, url);
      return url;
    },

    async remove(photoId) {
      await store.remove(paths.photo(photoId));
      forget(photoId);
    },

    // Wave 26: a new square thumbnail from the stored photo. Reads the photo, writes nothing.
    async rethumb(photoId, square) {
      const photo = await store.get<Photo>(paths.photo(photoId));
      if (!photo) throw new StoreError('not-found', `No photo ${photoId}`);
      const src = await decodeOrThrow(new Blob([new Uint8Array(photo.bytes)], { type: 'image/jpeg' }), codec);
      try {
        return await makeSquareThumb(src, codec, square);
      } finally {
        src.close?.();
      }
    },

    async forVision(file) {
      const src = await decodeOrThrow(file, codec);
      try {
        const { w, h } = planResize(src.width, src.height, LIMITS.visionMaxEdge);
        for (const q of QUALITIES) {
          const out = await encodeOrThrow(codec, src, w, h, q);
          const data = toBase64(await blobBytes(out));
          if (data.length <= LIMITS.visionMaxBase64) return { mediaType: 'image/jpeg' as const, data };
        }
        throw new PhotoTooLarge();
      } finally {
        src.close?.();
      }
    },
  };
}

/**
 * Swaps a photo through `Photos.replace` (s36) and moves the record's pointer with `repoint` (s45), so
 * the record never names a photo that is about to go. Photos without `replace` (test stand-ins) save the
 * new photo, re-point, then remove the old one, the order replace uses below the cap. A `replace` that
 * ignores `repoint` gets it called once it returns.
 */
export async function replacePhoto(
  photos: Pick<Photos, 'save' | 'remove' | 'replace'>,
  oldId: string | null | undefined,
  input: PhotoInput,
  repoint?: Repoint,
): Promise<{ photoId: string; thumb: string }> {
  if (photos.replace) {
    const replace = photos.replace as ReplaceWithRepoint;
    if (!repoint) return replace.call(photos, oldId, input);
    let called = false;
    const step: Repoint = (saved) => ((called = true), repoint(saved));
    const withStep: ReplaceInput = { ...input, repoint: step };
    const saved = await replace.call(photos, oldId, withStep);
    if (!called) await repoint(saved);
    return saved;
  }
  const saved = input.square ? await photos.save(input.file, input.kind, input.visibility, input.square) : await photos.save(input.file, input.kind, input.visibility);
  if (repoint) {
    try {
      await repoint(saved);
    } catch (e) {
      if (saved.photoId !== oldId) await photos.remove(saved.photoId).catch(() => undefined);
      throw e;
    }
  }
  if (oldId && oldId !== saved.photoId) await photos.remove(oldId).catch(() => undefined);
  return saved;
}

/** True when a replace lost the old photo and the caller should stop pointing at it. */
export function oldPhotoGone(e: unknown): boolean {
  return typeof e === 'object' && e !== null && ((e as { name?: unknown }).name === 'PhotoOldGone' || (e as { code?: unknown }).code === 'PhotoOldGone');
}
