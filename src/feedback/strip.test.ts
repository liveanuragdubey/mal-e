// Ported from Orenda's strip.test.ts: PNG and WebP photos lose their metadata chunks before they are sent.
import { describe, expect, it } from 'vitest';
import { prepareFile, type ImageReader } from './files';
import { stripPng, stripWebp } from './strip';

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
const be32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255];
const pngChunk = (type: string, data: number[]) => [...be32(data.length), ...ascii(type), ...data, 1, 2, 3, 4];
const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const GPS = ascii('GPSLatitude 28.4595 N');

function png(withMeta: boolean): Uint8Array {
  const parts = [
    SIG,
    pngChunk('IHDR', new Array(13).fill(1)),
    ...(withMeta ? [pngChunk('eXIf', GPS), pngChunk('iTXt', ascii('XML:com.adobe.xmp ')), pngChunk('tEXt', ascii('Comment x'))] : []),
    pngChunk('tRNS', [0, 0]),
    pngChunk('IDAT', [9, 9, 9, 9, 9]),
    pngChunk('IEND', []),
  ];
  return new Uint8Array(parts.flat());
}

const webpChunk = (type: string, data: number[]) => [...ascii(type), ...le32(data.length), ...data, ...(data.length % 2 ? [0] : [])];
function webp(withMeta: boolean): Uint8Array {
  const flags = 0x10 | (withMeta ? 0x0c : 0); // alpha, plus EXIF and XMP
  const body = [
    ...ascii('WEBP'),
    ...webpChunk('VP8X', [flags, 0, 0, 0, 9, 0, 0, 9, 0, 0]),
    ...webpChunk('ALPH', [1, 2, 3]),
    ...webpChunk('VP8 ', [7, 7, 7, 7]),
    ...(withMeta ? [...webpChunk('EXIF', GPS), ...webpChunk('XMP ', ascii('<x:xmpmeta/>'))] : []),
  ];
  return new Uint8Array([...ascii('RIFF'), ...le32(body.length), ...body]);
}

const has = (b: Uint8Array, needle: number[]) => {
  outer: for (let i = 0; i + needle.length <= b.length; i++) {
    for (let j = 0; j < needle.length; j++) if (b[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
};

describe('stripPng', () => {
  it('drops eXIf, iTXt and tEXt and keeps every other chunk byte for byte (transparency too)', () => {
    const out = stripPng(png(true));
    expect(Array.from(out)).toEqual(Array.from(png(false)));
    expect(has(out, GPS)).toBe(false);
  });
  it('leaves a file that is not well formed as it is', () => {
    const cut = png(true).subarray(0, 40);
    expect(stripPng(cut)).toBe(cut);
  });
});

describe('stripWebp', () => {
  it('drops EXIF and XMP, clears their flags, keeps alpha, and puts the RIFF size right', () => {
    const out = stripWebp(webp(true));
    expect(Array.from(out)).toEqual(Array.from(webp(false)));
    expect(has(out, GPS)).toBe(false);
    expect(out[20]! & 0x10).toBe(0x10);
  });
  it('leaves a file that is not well formed as it is', () => {
    const short = new Uint8Array([1, 2, 3]);
    expect(stripWebp(short)).toBe(short);
    const cut = webp(true).subarray(0, 25); // ends inside the VP8X chunk
    expect(stripWebp(cut)).toBe(cut);
  });
});

describe('prepareFile sends PNG and WebP without their metadata', () => {
  const small: ImageReader = async () => ({ width: 10, height: 10, encode: async () => new Blob(['x']), close: () => {} });
  for (const [type, make] of [
    ['image/png', png],
    ['image/webp', webp],
  ] as const) {
    it(type, async () => {
      const r = await prepareFile(new File([make(true) as BlobPart], 'photo', { type }), 3_000_000, small);
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      const sent = Uint8Array.from(atob(r.attachment.data), (c) => c.charCodeAt(0));
      expect(Array.from(sent)).toEqual(Array.from(make(false)));
      expect(r.attachment.bytes).toBe(make(false).length);
      expect(r.attachment.type).toBe(type);
    });
  }
});
