// Turns a chosen file into an attachment that fits what is left of the budget, or a plain refusal
// (ported from Orenda's files.ts). The types come from the function's own list (src/feedback/core),
// and the bytes are checked the same way the function checks them.

import { ALLOWED_TYPES, MAGIC_BYTES, MAX_FILES, MAX_TOTAL_BYTES, isAllowedType, verifiedType } from './core';
import { MAX_SIDE, browserImage, shrinkToBudget, type Encode } from './shrink';
import { stripPng, stripWebp } from './strip';

export { MAX_FILES, MAX_TOTAL_BYTES };

/** Photos the phone turns into JPEG before sending; they never reach the server as they are. */
export const CONVERTED_TYPES = ['image/heic', 'image/heif'] as const;
/** Photos that always go through the canvas, even when small, so EXIF data such as GPS never leaves the phone. */
const ALWAYS_REENCODE = new Set<string>(['image/jpeg', ...CONVERTED_TYPES]);

/** What the file picker offers. image/* keeps the phone's own photo picker (iOS hands over JPEG copies). */
export const ACCEPT = ['image/*', ...ALLOWED_TYPES.filter((t) => !t.startsWith('image/')), '.txt'].join(',');

export interface Attachment {
  /** This pick's own id: a file picked again is a new pick, even with the same name and size. */
  id: string;
  name: string;
  type: string;
  bytes: number;
  /** Base64, no data: prefix. */
  data: string;
}

export type Prepared = { ok: true; attachment: Attachment } | { ok: false; reason: string };

export interface ImageReader {
  (file: Blob): Promise<{ width: number; height: number; encode: Encode; close: () => void }>;
}

export const LIMIT_LINE = 'Files can add up to 3 MB in all.';
export const TYPES_LINE = 'Photos, PDF and text files only.';

export function sizeLabel(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function typeOf(file: File): string {
  const t = file.type.toLowerCase();
  if (t) return t === 'image/jpg' ? 'image/jpeg' : t;
  if (/\.txt$/i.test(file.name)) return 'text/plain';
  if (/\.hei[cf]$/i.test(file.name)) return 'image/heic';
  return '';
}

export async function toBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(bin);
}

/** True when the file's bytes are what its type says, as the function will check. */
async function bytesMatch(file: Blob, type: string): Promise<boolean> {
  const part = type === 'text/plain' ? file : file.slice(0, MAGIC_BYTES);
  return verifiedType(type, new Uint8Array(await part.arrayBuffer())) !== null;
}

let seq = 0;

const cannotOpen = (name: string) => `"${name}" could not be opened on this phone. Send a screenshot or a JPEG instead.`;

export async function prepareFile(file: File, remaining: number, readImage: ImageReader = browserImage): Promise<Prepared> {
  const type = typeOf(file);
  const isConverted = (CONVERTED_TYPES as readonly string[]).includes(type);
  if (!isAllowedType(type) && !isConverted) {
    return { ok: false, reason: `"${file.name}" can't be sent. ${TYPES_LINE} ${LIMIT_LINE}` };
  }
  const id = `f${++seq}`;

  if (type.startsWith('image/')) {
    let img: Awaited<ReturnType<ImageReader>>;
    try {
      img = await readImage(file);
    } catch {
      return { ok: false, reason: cannotOpen(file.name) };
    }
    try {
      // PNG, GIF and WebP that are small and are what they say go as they are.
      const keep = !ALWAYS_REENCODE.has(type) && file.size <= remaining && Math.max(img.width, img.height) <= MAX_SIDE && (await bytesMatch(file, type));
      if (keep) {
        // PNG and WebP go less their metadata chunks (EXIF, XMP, text): no location data.
        const raw = new Uint8Array(await file.arrayBuffer());
        const clean = type === 'image/png' ? stripPng(raw) : type === 'image/webp' ? stripWebp(raw) : raw;
        return { ok: true, attachment: { id, name: file.name, type, bytes: clean.length, data: await toBase64(new Blob([clean as BlobPart])) } };
      }
      // Everything else is drawn again as a JPEG: smaller, and without the photo's location data.
      const blob = await shrinkToBudget(img.width, img.height, remaining, img.encode);
      if (!blob) return { ok: false, reason: `"${file.name}" could not be made small enough. ${LIMIT_LINE}` };
      const name = file.name.replace(/\.[^./\\]+$/, '') + '.jpg';
      return { ok: true, attachment: { id, name, type: 'image/jpeg', bytes: blob.size, data: await toBase64(blob) } };
    } catch {
      // The canvas step failed (iOS out of canvas memory, toBlob gave nothing): refuse the photo plainly.
      return { ok: false, reason: cannotOpen(file.name) };
    } finally {
      img.close();
    }
  }

  if (file.size > remaining) {
    return { ok: false, reason: `"${file.name}" is ${sizeLabel(file.size)}. ${LIMIT_LINE}` };
  }
  if (!(await bytesMatch(file, type))) {
    return {
      ok: false,
      reason: type === 'text/plain' ? `"${file.name}" is not plain text. ${TYPES_LINE}` : `"${file.name}" is not a real PDF. ${TYPES_LINE}`,
    };
  }
  return { ok: true, attachment: { id, name: file.name, type, bytes: file.size, data: await toBase64(file) } };
}
