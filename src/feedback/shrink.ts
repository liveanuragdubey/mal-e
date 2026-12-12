// Photos and screenshots are made smaller on the phone before sending (ported from Orenda's shrink.ts):
// longest side 1600 px first, then lower JPEG quality step by step, then a smaller size,
// until the picture fits what is left of the 3 MB budget.

export const MAX_SIDE = 1600;
export const MIN_SIDE = 480;
export const QUALITIES: readonly number[] = [0.85, 0.75, 0.65, 0.55, 0.45, 0.35];
/** Each step down in size keeps this share of the longest side. */
export const SIDE_STEP = 0.75;

/** Encodes the picture with its longest side at most `maxSide` px, at a JPEG quality. */
export type Encode = (maxSide: number, quality: number) => Promise<Blob>;

/** Width and height scaled so the longest side is at most `maxSide`. */
export function fitSize(width: number, height: number, maxSide: number): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= maxSide) return { width, height };
  const k = maxSide / longest;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

/** The (side, quality) steps tried, in order. */
export function shrinkSteps(width: number, height: number): { side: number; quality: number }[] {
  const steps: { side: number; quality: number }[] = [];
  let side = Math.min(MAX_SIDE, Math.max(width, height));
  for (;;) {
    for (const quality of QUALITIES) steps.push({ side, quality });
    if (side <= MIN_SIDE) break;
    side = Math.max(MIN_SIDE, Math.floor(side * SIDE_STEP));
  }
  return steps;
}

/** The first encoding that fits the budget, or null when even the smallest step does not. */
export async function shrinkToBudget(width: number, height: number, budget: number, encode: Encode): Promise<Blob | null> {
  if (budget <= 0) return null;
  for (const { side, quality } of shrinkSteps(width, height)) {
    const blob = await encode(side, quality);
    if (blob.size <= budget) return blob;
  }
  return null;
}

/** The browser encoder: decodes the file once and draws it onto a canvas for each step. */
export async function browserImage(file: Blob): Promise<{ width: number; height: number; encode: Encode; close: () => void }> {
  const bitmap = await createImageBitmap(file);
  const encode: Encode = (maxSide, quality) => {
    const { width, height } = fitSize(bitmap.width, bitmap.height, maxSide);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return Promise.reject(new Error('no canvas'));
    // JPEG has no transparency: a white ground keeps screenshots readable.
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/jpeg', quality));
  };
  return { width: bitmap.width, height: bitmap.height, encode, close: () => bitmap.close() };
}
