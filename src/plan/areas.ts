// Pure layout for the floor plan's marked areas (s56, R-23): a space is a rectangle on the picture,
// in fractions of its width and height, and its plants are laid out inside that rectangle in pixels.
import type { PlanArea, Space } from '../domain/types';
import type { PlanPos, Size } from './geometry';

export type { PlanArea };

/** A new area's size (and the box drawn round a space that only has an old pin), in fractions of the picture. */
export const DEFAULT_AREA = { w: 0.18, h: 0.13 } as const;

const round4 = (v: number) => Math.round(v * 10_000) / 10_000;
const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clampTo = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** True for a stored area that can be drawn: four finite numbers, a width and a height above 0. */
export function isArea(a: unknown): a is PlanArea {
  if (!a || typeof a !== 'object') return false;
  const { x, y, w, h } = a as PlanArea;
  if (!fin(x) || !fin(y) || !fin(w) || !fin(h) || !(w > 0) || !(h > 0)) return false;
  const c = clampArea({ x, y, w, h });
  return c.w > 0 && c.h > 0;
}

/** The area moved and cut down so it lies wholly inside the picture (size at most 1, corner kept in). */
export function clampArea(a: PlanArea): PlanArea {
  const w = clampTo(fin(a.w) ? a.w : DEFAULT_AREA.w, 0, 1);
  const h = clampTo(fin(a.h) ? a.h : DEFAULT_AREA.h, 0, 1);
  const x = clampTo(fin(a.x) ? a.x : 0, 0, 1 - w);
  const y = clampTo(fin(a.y) ? a.y : 0, 0, 1 - h);
  return { x: round4(x), y: round4(y), w: round4(w), h: round4(h) };
}

/** The default-size area centred on a point, kept inside the picture. */
export function areaAround(pos: PlanPos, size: { w: number; h: number } = DEFAULT_AREA): PlanArea {
  return clampArea({ x: pos.x - size.w / 2, y: pos.y - size.h / 2, w: size.w, h: size.h });
}

/** The middle of an area (what is kept in `planPos` beside it). */
export function areaCentre(a: PlanArea): PlanPos {
  return { x: round4(a.x + a.w / 2), y: round4(a.y + a.h / 2) };
}

const isPin = (p: unknown): p is PlanPos => !!p && typeof p === 'object' && fin((p as PlanPos).x) && fin((p as PlanPos).y);

/**
 * Where a space is on the plan: its own `planArea` when valid; else a default box centred on its old
 * `planPos` pin; else the fallback (the demo drawing's rooms); else null (it waits in the tray).
 */
export function areaOf(space: Pick<Space, 'planArea' | 'planPos'>, fallback?: PlanArea | null): PlanArea | null {
  if (isArea(space.planArea)) return clampArea(space.planArea);
  if (isPin(space.planPos)) return areaAround({ x: clampTo(space.planPos.x, 0, 1), y: clampTo(space.planPos.y, 0, 1) });
  if (fallback && isArea(fallback)) return clampArea(fallback);
  return null;
}

/** The area moved by a distance in fractions of the picture, kept inside it. */
export function moveArea(area: PlanArea, dxFrac: number, dyFrac: number): PlanArea {
  return clampArea({ ...area, x: area.x + (fin(dxFrac) ? dxFrac : 0), y: area.y + (fin(dyFrac) ? dyFrac : 0) });
}

/**
 * The area at a new size with its top-left corner fixed: never smaller than `min`, never past the
 * picture's right or bottom edge.
 */
export function resizeArea(area: PlanArea, wFrac: number, hFrac: number, min: { w: number; h: number }): PlanArea {
  const a = clampArea(area);
  const minW = clampTo(fin(min.w) ? min.w : 0, 0, 1);
  const minH = clampTo(fin(min.h) ? min.h : 0, 0, 1);
  const w = clampTo(fin(wFrac) ? wFrac : a.w, minW, Math.max(minW, 1 - a.x));
  const h = clampTo(fin(hFrac) ? hFrac : a.h, minH, Math.max(minH, 1 - a.y));
  // A box at its smallest by the edge would stick out: clampArea moves the corner back in.
  return clampArea({ x: a.x, y: a.y, w, h });
}

/** Distance from a point to a rectangle (0 inside or on its edge); `aspect` is the picture's width over its height. */
export function distanceToArea(pos: PlanPos, a: PlanArea, aspect = 1): number {
  const dx = Math.max(a.x - pos.x, 0, pos.x - (a.x + a.w)) * aspect;
  const dy = Math.max(a.y - pos.y, 0, pos.y - (a.y + a.h));
  return Math.hypot(dx, dy);
}

/**
 * The id of the area nearest to a point (0 inside). When the point is inside several, the smallest of
 * them wins (a window box drawn inside a room). Null when there are no areas.
 */
export function nearestArea(pos: PlanPos, areas: { id: string; area: PlanArea }[], aspect = 1): string | null {
  let best: { id: string; d: number; size: number } | null = null;
  for (const { id, area } of areas) {
    const d = distanceToArea(pos, area, aspect);
    const size = area.w * area.h;
    if (!best || d < best.d - 1e-9 || (Math.abs(d - best.d) <= 1e-9 && size < best.size)) best = { id, d, size };
  }
  return best ? best.id : null;
}

/** The area under a point, the smallest when several hold it; null outside every area. */
export function areaAt(pos: PlanPos, areas: { id: string; area: PlanArea }[]): string | null {
  const hits = areas.filter(({ area }) => distanceToArea(pos, area) === 0);
  if (hits.length === 0) return null;
  return nearestArea(pos, hits);
}

/** Marker sizes in px, largest first: a plant thumb from 28 up, a dot below. */
export const MARKER_SIZES = [44, 36, 28, 20, 14, 10, 7] as const;
const PAD = 3;
const gapFor = (size: number) => (size <= 14 ? 2 : 3);

export type MarkerFit = { size: number; points: { x: number; y: number }[]; hidden: number };

function grid(box: Size, size: number): { cols: number; rows: number; gap: number } {
  const gap = gapFor(size);
  const cols = Math.max(0, Math.floor((box.width - 2 * PAD + gap) / (size + gap)));
  const rows = Math.max(0, Math.floor((box.height - 2 * PAD + gap) / (size + gap)));
  return { cols, rows, gap };
}

/** True when a marker of `size` px centred on p touches the box kept clear at the area's top-left corner. */
function underTag(p: { x: number; y: number }, size: number, avoid: Size | undefined): boolean {
  return !!avoid && p.x - size / 2 < avoid.width && p.y - size / 2 < avoid.height;
}

/** n markers of one size, row by row, the grid centred in the box and a short last row centred. */
function centred(b: Size, size: number, gap: number, cols: number, n: number): { x: number; y: number }[] {
  const rows = Math.ceil(n / cols);
  const step = size + gap;
  const gridH = rows * size + (rows - 1) * gap;
  const top = (b.height - gridH) / 2 + size / 2;
  const points: { x: number; y: number }[] = [];
  for (let r = 0; r < rows; r++) {
    const inRow = Math.min(cols, n - r * cols);
    const rowW = inRow * size + (inRow - 1) * gap;
    const left = (b.width - rowW) / 2 + size / 2;
    for (let c = 0; c < inRow; c++) points.push({ x: Math.round((left + c * step) * 100) / 100, y: Math.round((top + r * step) * 100) / 100 });
  }
  return points;
}

/** Every cell of the full grid, centred in the box, that stays clear of the tag's corner, in reading order. */
function freeCells(b: Size, size: number, g: { cols: number; rows: number; gap: number }, avoid: Size | undefined): { x: number; y: number }[] {
  const step = size + g.gap;
  const left = (b.width - (g.cols * size + (g.cols - 1) * g.gap)) / 2 + size / 2;
  const top = (b.height - (g.rows * size + (g.rows - 1) * g.gap)) / 2 + size / 2;
  const out: { x: number; y: number }[] = [];
  for (let r = 0; r < g.rows; r++) {
    for (let c = 0; c < g.cols; c++) {
      const p = { x: Math.round((left + c * step) * 100) / 100, y: Math.round((top + r * step) * 100) / 100 };
      if (!underTag(p, size, avoid)) out.push(p);
    }
  }
  return out;
}

/**
 * Where n plant markers go inside a box of `box` px: the largest size whose grid holds them all, laid
 * out row by row, the grid centred in the box and a short last row centred. Points are marker centres
 * in px from the box's top-left; every marker lies wholly inside the box. `avoid` is the corner at the
 * box's top-left that the space's name tag covers: no marker is placed under it, so every plant can be
 * counted. When even 7 px dots cannot hold n, as many as fit are placed and the rest are counted in
 * `hidden`.
 */
export function fitMarkers(box: Size, n: number, avoid?: Size): MarkerFit {
  const count = Math.max(0, Math.floor(fin(n) ? n : 0));
  const b = { width: fin(box.width) ? Math.max(0, box.width) : 0, height: fin(box.height) ? Math.max(0, box.height) : 0 };
  if (count === 0) return { size: MARKER_SIZES[0], points: [], hidden: 0 };
  const last = MARKER_SIZES[MARKER_SIZES.length - 1]!;
  for (const size of MARKER_SIZES) {
    const g = grid(b, size);
    if (g.cols * g.rows >= count) {
      // The tidy, centred layout when nothing lands under the tag.
      const points = centred(b, size, g.gap, Math.min(g.cols, count), count);
      if (!points.some((p) => underTag(p, size, avoid))) return { size, points, hidden: 0 };
    }
    const free = freeCells(b, size, g, avoid);
    if (free.length >= count) return { size, points: free.slice(0, count), hidden: 0 };
    if (size === last) return { size, points: free, hidden: count - free.length };
  }
  return { size: last, points: [], hidden: count };
}

/**
 * Before the board is measured (and under jsdom): n markers in a simple grid, as percentages of the
 * area, each a 14 px dot.
 */
export function fallbackGrid(n: number): { x: number; y: number }[] {
  if (n <= 0) return [];
  const cols = Math.ceil(Math.sqrt(n));
  const rows = Math.ceil(n / cols);
  return Array.from({ length: n }, (_, i) => ({ x: Math.round(((i % cols) + 0.5) * (100 / cols) * 100) / 100, y: Math.round((Math.floor(i / cols) + 0.5) * (100 / rows) * 100) / 100 }));
}
