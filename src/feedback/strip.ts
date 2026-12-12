// PNG and WebP photos that go as they are lose their metadata chunks first (EXIF and XMP can hold the
// place a photo was taken). The pixels and any transparency are untouched: whole chunks are left out,
// so every other chunk keeps its own checksum. GIF carries no EXIF and goes as it is. (Orenda's strip.ts.)

const PNG_DROP = new Set(['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME']);
const WEBP_DROP = new Set(['EXIF', 'XMP ']);
const PNG_SIGNATURE = 8;

const fourcc = (b: Uint8Array, at: number) => String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!);

/** The PNG without its text, time and EXIF chunks; the bytes as they were when the file is not well formed. */
export function stripPng(bytes: Uint8Array): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const keep: Uint8Array[] = [bytes.subarray(0, PNG_SIGNATURE)];
  let at = PNG_SIGNATURE;
  while (at + 12 <= bytes.length) {
    const end = at + 12 + view.getUint32(at);
    if (end > bytes.length) return bytes;
    if (!PNG_DROP.has(fourcc(bytes, at + 4))) keep.push(bytes.subarray(at, end));
    at = end;
  }
  return at === bytes.length ? concat(keep) : bytes;
}

/** The WebP without its EXIF and XMP chunks, with the extended header's flags and the RIFF size put right. */
export function stripWebp(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 12) return bytes;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const keep: Uint8Array[] = [];
  let at = 12;
  while (at + 8 <= bytes.length) {
    const size = view.getUint32(at + 4, true);
    const end = at + 8 + size + (size % 2);
    if (end > bytes.length) return bytes;
    if (!WEBP_DROP.has(fourcc(bytes, at))) keep.push(bytes.subarray(at, end));
    at = end;
  }
  if (at !== bytes.length) return bytes;
  const out = concat([bytes.subarray(0, 12), ...keep]);
  const outView = new DataView(out.buffer);
  outView.setUint32(4, out.length - 8, true);
  // VP8X: flag 0x08 says EXIF follows, 0x04 says XMP follows; both are gone now.
  if (out.length >= 21 && fourcc(out, 12) === 'VP8X') out[20] = out[20]! & ~0x0c;
  return out;
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
