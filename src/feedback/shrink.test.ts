// Ported from Orenda's shrink.test.ts: photos are shrunk to fit, HEIC becomes JPEG, every JPEG is drawn
// again so its EXIF data stays on the phone, and types are checked by their bytes.
import { describe, expect, it } from 'vitest';
import { MAX_SIDE, MIN_SIDE, QUALITIES, fitSize, shrinkSteps, shrinkToBudget, type Encode } from './shrink';
import { prepareFile, MAX_TOTAL_BYTES, type ImageReader } from './files';

// A fake JPEG encoder: bytes grow with the pixel count and the quality.
const fakeEncode =
  (width: number, height: number, bytesPerPixelAtFull = 1.2): Encode =>
  async (maxSide, quality) => {
    const { width: w, height: h } = fitSize(width, height, maxSide);
    return new Blob([new Uint8Array(Math.round(w * h * bytesPerPixelAtFull * quality))]);
  };

describe('picture shrinking', () => {
  it('scales the longest side to 1600 px first', () => {
    expect(fitSize(4032, 3024, MAX_SIDE)).toEqual({ width: 1600, height: 1200 });
    expect(fitSize(1170, 2532, MAX_SIDE)).toEqual({ width: 739, height: 1600 });
    expect(fitSize(800, 600, MAX_SIDE)).toEqual({ width: 800, height: 600 });
    const steps = shrinkSteps(4032, 3024);
    expect(steps[0]).toEqual({ side: 1600, quality: QUALITIES[0] });
    expect(steps.at(-1)!.side).toBe(MIN_SIDE);
  });

  it('lowers the quality step by step before making it smaller', async () => {
    const tried: [number, number][] = [];
    const enc = fakeEncode(4032, 3024);
    const blob = await shrinkToBudget(4032, 3024, 1_200_000, async (s, q) => {
      tried.push([s, q]);
      return enc(s, q);
    });
    // 1600x1200 = 1.92 MP; at 1.2 bytes/px, quality 0.5 or lower fits 1.2 MB
    expect(blob!.size).toBeLessThanOrEqual(1_200_000);
    expect(tried.every(([s]) => s === 1600)).toBe(true);
    expect(tried.at(-1)![1]).toBe(0.45);
  });

  it('picks a size under a small budget', async () => {
    const blob = await shrinkToBudget(4032, 3024, 150_000, fakeEncode(4032, 3024));
    expect(blob).not.toBeNull();
    expect(blob!.size).toBeLessThanOrEqual(150_000);
  });

  it('gives up when even the smallest step is over the budget', async () => {
    expect(await shrinkToBudget(4032, 3024, 1000, fakeEncode(4032, 3024))).toBeNull();
    expect(await shrinkToBudget(100, 100, 0, fakeEncode(100, 100))).toBeNull();
  });
});

describe('prepareFile', () => {
  const reader =
    (width: number, height: number): ImageReader =>
    async () => ({ width, height, encode: fakeEncode(width, height), close: () => {} });

  it('sends a 6 MB screenshot as a smaller JPEG copy', async () => {
    const file = new File([new Uint8Array(6 * 1024 * 1024)], 'Screenshot.PNG', { type: 'image/png' });
    const r = await prepareFile(file, MAX_TOTAL_BYTES, reader(1290, 2796));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.attachment.name).toBe('Screenshot.jpg');
    expect(r.attachment.type).toBe('image/jpeg');
    expect(r.attachment.bytes).toBeLessThanOrEqual(MAX_TOTAL_BYTES);
    expect(atob(r.attachment.data).length).toBe(r.attachment.bytes);
  });

  const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  const withHead = (head: number[], size: number) => {
    const b = new Uint8Array(size);
    b.set(head);
    return b;
  };

  it('keeps a small picture as it is', async () => {
    const file = new File([withHead(PNG, 2000)], 'tiny.png', { type: 'image/png' });
    const r = await prepareFile(file, MAX_TOTAL_BYTES, reader(300, 200));
    expect(r.ok && r.attachment).toMatchObject({ name: 'tiny.png', type: 'image/png', bytes: 2000 });
  });

  it('refuses a video with a message that names the limit', async () => {
    const file = new File([new Uint8Array(10)], 'clip.mov', { type: 'video/quicktime' });
    const r = await prepareFile(file, MAX_TOTAL_BYTES, reader(1, 1));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/3 MB/);
  });

  it('refuses a PDF over what is left of the budget', async () => {
    const file = new File([new Uint8Array(2 * 1024 * 1024)], 'report.pdf', { type: 'application/pdf' });
    const r = await prepareFile(file, 1024 * 1024, reader(1, 1));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/report\.pdf.*2\.0 MB.*3 MB in all/);
  });

  // Photos lose their location data.
  const JPEG_WITH_GPS = [0xff, 0xd8, 0xff, 0xe1, 0x00, 0x20, 0x45, 0x78, 0x69, 0x66, 0x00, 0x00]; // FF D8 FF E1 .. "Exif"
  const marked =
    (mark: number): ImageReader =>
    async () => ({
      width: 800,
      height: 600,
      encode: async () => new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xdb, mark])]),
      close: () => {},
    });

  it('draws every JPEG again through the canvas, even a small one, so its EXIF data stays on the phone', async () => {
    const file = new File([withHead(JPEG_WITH_GPS, 5000)], 'IMG_0001.JPG', { type: 'image/jpeg' });
    const r = await prepareFile(file, MAX_TOTAL_BYTES, marked(7));
    expect(r.ok && r.attachment).toMatchObject({ name: 'IMG_0001.jpg', type: 'image/jpeg', bytes: 5 });
    if (r.ok) expect([...Uint8Array.from(atob(r.attachment.data), (c) => c.charCodeAt(0))]).toEqual([0xff, 0xd8, 0xff, 0xdb, 7]);
  });

  it('turns a HEIC photo into a JPEG, so HEIC never reaches the server', async () => {
    for (const [name, type] of [
      ['IMG_0002.HEIC', 'image/heic'],
      ['IMG_0003.heif', 'image/heif'],
      ['IMG_0004.heic', ''],
    ]) {
      const r = await prepareFile(new File([new Uint8Array(3000)], name!, { type }), MAX_TOTAL_BYTES, marked(9));
      expect(r.ok && r.attachment.type, name).toBe('image/jpeg');
      expect(r.ok && r.attachment.name).toMatch(/\.jpg$/);
    }
  });

  it('refuses a photo the browser cannot open, and suggests a screenshot or a JPEG', async () => {
    const cannot: ImageReader = async () => {
      throw new Error('decode failed');
    };
    const r = await prepareFile(new File([new Uint8Array(3000)], 'IMG_0005.HEIC', { type: 'image/heic' }), MAX_TOTAL_BYTES, cannot);
    expect(r).toEqual({ ok: false, reason: '"IMG_0005.HEIC" could not be opened on this phone. Send a screenshot or a JPEG instead.' });
  });

  it('draws a picture again when its bytes are not what its type says', async () => {
    const lying = new File([withHead(JPEG_WITH_GPS, 2000)], 'shot.png', { type: 'image/png' });
    const r = await prepareFile(lying, MAX_TOTAL_BYTES, marked(3));
    expect(r.ok && r.attachment).toMatchObject({ name: 'shot.jpg', type: 'image/jpeg' });
  });

  it('uses the function list: BMP, AVIF, SVG and HTML are refused on the phone, fake PDFs and binary text too', async () => {
    for (const [name, type] of [
      ['a.bmp', 'image/bmp'],
      ['a.avif', 'image/avif'],
      ['a.svg', 'image/svg+xml'],
      ['a.html', 'text/html'],
    ]) {
      const r = await prepareFile(new File([withHead(PNG, 100)], name!, { type }), MAX_TOTAL_BYTES, marked(1));
      expect(r.ok, name).toBe(false);
      if (!r.ok) expect(r.reason).toMatch(/Photos, PDF and text files only/);
    }
    const fakePdf = await prepareFile(new File(['<html>'], 'bill.pdf', { type: 'application/pdf' }), MAX_TOTAL_BYTES);
    expect(fakePdf).toEqual({ ok: false, reason: '"bill.pdf" is not a real PDF. Photos, PDF and text files only.' });
    const binary = await prepareFile(new File([new Uint8Array([104, 0, 105])], 'log.txt', { type: 'text/plain' }), MAX_TOTAL_BYTES);
    expect(binary.ok).toBe(false);
    const realPdf = await prepareFile(new File(['%PDF-1.7\n...'], 'bill.pdf', { type: 'application/pdf' }), MAX_TOTAL_BYTES);
    expect(realPdf.ok && realPdf.attachment.type).toBe('application/pdf');
  });

  it('gives each pick its own id, even for the same file picked twice', async () => {
    const file = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    const a = await prepareFile(file, MAX_TOTAL_BYTES);
    const b = await prepareFile(file, MAX_TOTAL_BYTES);
    expect(a.ok && b.ok && a.attachment.id !== b.attachment.id).toBe(true);
  });
});
