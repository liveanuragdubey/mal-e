// Photos: shrink on the phone to JPEG (long edge 1280 px, at most 300,000 bytes), a 160 px thumbnail
// as a data URL of at most 12 KB, and storage in `photos/` under slot ids `${uid}_${n}` (n 0 to 59).
// The image decoder and the JPEG encoder are injected (PhotoCodec) so the loop is testable in jsdom.

import { LIMITS } from '../../config/app';
import type { Ms, Photo } from '../../domain/types';
import { paths } from './paths';
import { hasCode, StoreError, type Photos, type Store } from './store';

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
  constructor(message = 'You have reached 60 photos. Remove a few to add more.') {
    super(message);
    this.name = 'PhotoCapReached';
  }
}

// ---- The codec.

/** A decoded image: its size and whatever the encoder needs to draw it. */
export type Decoded = { width: number; height: number; source: unknown; close?: () => void };

export interface PhotoCodec {
  /** Rejects when the image cannot be read (some HEIC files, very large images). */
  decode(blob: Blob): Promise<Decoded>;
  /** Draws the image at w x h and encodes it as JPEG at the given quality (0 to 1). */
  encode(src: Decoded, w: number, h: number, quality: number): Promise<Blob>;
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

async function encodeOrThrow(codec: PhotoCodec, src: Decoded, w: number, h: number, q: number): Promise<Blob> {
  try {
    return await codec.encode(src, w, h, q);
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

/** A JPEG data URL of the image, long edge thumbEdge, at most thumbMaxBytes characters. */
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

async function encodeInBrowser(src: Decoded, w: number, h: number, quality: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new PhotoUnreadable();
  ctx.fillStyle = 'white'; // transparent PNG areas would turn black in a JPEG
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src.source as CanvasImageSource, 0, 0, w, h);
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
  const countIds = (ns: number[]) =>
    store.count(paths.photos, { where: [owner, ['id', 'in', ns.map((n) => paths.photoSlot(uid, n))]] });

  // Round 1: how many photos the person holds.
  const held = await store.count(paths.photos, { where: [owner] });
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

export function createPhotos(opts: PhotosOptions): Photos {
  const { store } = opts;
  const codec = opts.codec ?? browserCodec;
  const urls = new Map<string, string>();

  function needUid(): string {
    const uid = opts.uid();
    if (!uid) throw new StoreError('permission-denied', 'Sign in to keep photos');
    return uid;
  }

  return {
    async save(file, kind, visibility) {
      const uid = needUid();
      // Counts only: listing the person's photos would download every one of them (up to 60 x 300 KB).
      const plan = await findFreeSlots(store, uid);
      if (plan.held >= LIMITS.photosPerUser) throw new PhotoCapReached();
      if (plan.free.length === 0) {
        // Only when the photos changed between the counts (another phone saving or removing).
        throw new StoreError('permission-denied', 'Your photos changed while saving. Try again.');
      }
      const free = plan.free.map((n) => paths.photoSlot(uid, n));
      const freeTotal = LIMITS.photosPerUser - plan.held;

      const src = await decodeOrThrow(file, codec);
      let shrunk: Shrunk;
      let thumb: string;
      try {
        shrunk = await shrinkDecoded(src, { maxEdge: LIMITS.photoMaxEdge, maxBytes: LIMITS.photoMaxBytes }, codec);
        thumb = await makeThumb(src, codec);
      } finally {
        src.close?.();
      }

      let lastError: unknown = null;
      for (const id of free.slice(0, SLOT_TRIES)) {
        const doc: Photo = { id, owner: uid, kind, visibility, bytes: shrunk.bytes, w: shrunk.w, h: shrunk.h, createdAt: opts.now() };
        try {
          await store.put(paths.photos, doc);
          return { photoId: id, thumb };
        } catch (e) {
          if (!hasCode(e, 'permission-denied')) throw e;
          lastError = e; // another phone took this slot first: try the next one
        }
      }
      if (freeTotal <= free.length) throw new PhotoCapReached();
      throw lastError;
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
      const url = urls.get(photoId);
      urls.delete(photoId);
      if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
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
