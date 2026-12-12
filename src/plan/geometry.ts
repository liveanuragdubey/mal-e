// Pure geometry for the floor plan: pointer positions to fractions of the picture. The areas and
// the markers inside them are in areas.ts (s56).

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

export type Size = { width: number; height: number };
