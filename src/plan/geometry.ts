// Pure geometry for the floor plan: pointer positions to fractions of the picture, the small
// cluster that plants without their own position make under their space's pin, and the nudge pass
// that keeps the 44 px markers from covering each other.

export type PlanPos = { x: number; y: number };
export type Rect = { left: number; top: number; width: number; height: number };

const clamp01 = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0);
const round4 = (v: number) => Math.round(v * 10_000) / 10_000;

/**
 * A pointer position (client pixels) as fractions of the picture's box, each from 0 to 1.
 * Positions outside the picture are clamped to its edge; an empty box gives the middle.
 */
export function toFraction(pointer: { x: number; y: number }, rect: Rect): PlanPos {
  if (!(rect.width > 0) || !(rect.height > 0)) return { x: 0.5, y: 0.5 };
  return {
    x: round4(clamp01((pointer.x - rect.left) / rect.width)),
    y: round4(clamp01((pointer.y - rect.top) / rect.height)),
  };
}

/** True for a stored position that can be drawn. */
export function isPos(p: unknown): p is PlanPos {
  if (!p || typeof p !== 'object') return false;
  const { x, y } = p as PlanPos;
  return typeof x === 'number' && typeof y === 'number' && x >= 0 && x <= 1 && y >= 0 && y <= 1;
}

/** True when a pointer (client pixels) is inside the box. */
export function inside(pointer: { x: number; y: number }, rect: Rect): boolean {
  return pointer.x >= rect.left && pointer.x <= rect.left + rect.width && pointer.y >= rect.top && pointer.y <= rect.top + rect.height;
}

/** Every marker on the plan (space pin or plant) is a round target of this many px. */
export const MARK_PX = 44;
/** The grid step for clusters and for nudging: one marker plus 4 px of air. */
export const STEP_PX = 48;
const ROW = 5;

/**
 * Pixel offsets for n plants around a pin: rows of up to five under the pin, 48 px apart, so each
 * 44 px box clears the pin's box and its neighbours.
 */
export function clusterOffsets(n: number): { dx: number; dy: number }[] {
  const out: { dx: number; dy: number }[] = [];
  for (let i = 0; i < n; i++) {
    const row = Math.floor(i / ROW);
    const inRow = Math.min(ROW, n - row * ROW);
    const k = i % ROW;
    out.push({ dx: (k - (inRow - 1) / 2) * STEP_PX, dy: (row + 1) * STEP_PX });
  }
  return out;
}

export type Size = { width: number; height: number };

/** True when two square boxes of `mark` px centred on a and b overlap (touching edges do not count). */
export function boxesOverlap(a: { x: number; y: number }, b: { x: number; y: number }, mark = MARK_PX): boolean {
  return Math.abs(a.x - b.x) < mark && Math.abs(a.y - b.y) < mark;
}

let gridCache: { r: number; list: [number, number][] } | null = null;
/** Grid offsets within r steps, nearest first; ties prefer below, then right. */
function gridAround(r: number): [number, number][] {
  if (gridCache?.r === r) return gridCache.list;
  const list: [number, number][] = [];
  for (let i = -r; i <= r; i++) for (let j = -r; j <= r; j++) if (i || j) list.push([i, j]);
  list.sort((a, b) => a[0] * a[0] + a[1] * a[1] - (b[0] * b[0] + b[1] * b[1]) || b[1] - a[1] || b[0] - a[0]);
  gridCache = { r, list };
  return list;
}

/**
 * Keeps markers apart. `points` are marker centres in px inside a box of `size`; the answer is the
 * same list with every centre inside the box (a whole marker fits) and no two `mark` px boxes
 * overlapping. Earlier markers keep their place; a later one that would overlap moves to the nearest
 * free spot on a 48 px grid around where it wanted to be (then a 24 px grid). When the box has no
 * room left, the marker stays where it wanted to be.
 */
export function spreadMarkers(points: { x: number; y: number }[], size: Size, mark = MARK_PX): { x: number; y: number }[] {
  const half = mark / 2;
  const clampTo = (v: number, len: number) => (len <= mark ? len / 2 : Math.min(len - half, Math.max(half, Number.isFinite(v) ? v : len / 2)));
  const clamp = (p: { x: number; y: number }) => ({ x: clampTo(p.x, size.width), y: clampTo(p.y, size.height) });
  // Two px of air so a rounding pixel never makes two boxes touch.
  const gap = mark + 2;
  const placed: { x: number; y: number }[] = [];
  const free = (p: { x: number; y: number }) => placed.every((q) => !boxesOverlap(p, q, gap));
  for (const want of points) {
    const start = clamp(want);
    let spot: { x: number; y: number } | null = free(start) ? start : null;
    for (const step of [STEP_PX, STEP_PX / 2]) {
      if (spot) break;
      const r = Math.ceil(Math.max(size.width, size.height) / step) + 1;
      for (const [i, j] of gridAround(r)) {
        const p = clamp({ x: start.x + i * step, y: start.y + j * step });
        if (free(p)) {
          spot = p;
          break;
        }
      }
    }
    placed.push(spot ?? start);
  }
  return placed;
}
