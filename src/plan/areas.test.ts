import { describe, expect, it } from 'vitest';
import { areaAround, areaAt, areaCentre, areaOf, clampArea, DEFAULT_AREA, distanceToArea, fallbackGrid, fitMarkers, isArea, MARKER_SIZES, moveArea, nearestArea, resizeArea } from './areas';

const allInside = (box: { width: number; height: number }, fit: ReturnType<typeof fitMarkers>) =>
  fit.points.every((p) => p.x - fit.size / 2 >= -1e-6 && p.y - fit.size / 2 >= -1e-6 && p.x + fit.size / 2 <= box.width + 1e-6 && p.y + fit.size / 2 <= box.height + 1e-6);

const noneOverlap = (fit: ReturnType<typeof fitMarkers>) =>
  fit.points.every((a, i) => fit.points.every((b, j) => i === j || Math.abs(a.x - b.x) >= fit.size || Math.abs(a.y - b.y) >= fit.size));

describe('fitMarkers (R-23: plants always sit inside their space)', () => {
  it('1 plant in a 200x150 box is a 44 px thumb at the centre', () => {
    const f = fitMarkers({ width: 200, height: 150 }, 1);
    expect(f).toEqual({ size: 44, points: [{ x: 100, y: 75 }], hidden: 0 });
  });

  it('10 plants in a 50x40 box are dots that all lie inside', () => {
    const box = { width: 50, height: 40 };
    const f = fitMarkers(box, 10);
    expect(f.size).toBeLessThan(28);
    expect(f.points).toHaveLength(10);
    expect(f.hidden).toBe(0);
    expect(allInside(box, f)).toBe(true);
    expect(noneOverlap(f)).toBe(true);
  });

  it('3 plants in a 160x60 box are 44 px thumbs in one row', () => {
    const f = fitMarkers({ width: 160, height: 60 }, 3);
    expect(f.size).toBe(44);
    expect(new Set(f.points.map((p) => p.y))).toEqual(new Set([30]));
    expect(f.points.map((p) => p.x)).toEqual([33, 80, 127]);
  });

  it('40 plants in a 20x20 box report hidden > 0 and no point outside', () => {
    const box = { width: 20, height: 20 };
    const f = fitMarkers(box, 40);
    expect(f.size).toBe(7);
    expect(f.hidden).toBeGreaterThan(0);
    expect(f.points.length + f.hidden).toBe(40);
    expect(allInside(box, f)).toBe(true);
  });

  it('a short last row is centred, and the grid is centred in the box', () => {
    const box = { width: 100, height: 100 };
    const f = fitMarkers(box, 5);
    // 36 px: two a row, three rows would not fit at 36 (3*36+2*3+6 > 100), so 28 px, three a row.
    expect(f.size).toBe(28);
    const rows = [...new Set(f.points.map((p) => p.y))];
    expect(rows).toHaveLength(2);
    const last = f.points.filter((p) => p.y === rows[1]);
    expect(last).toHaveLength(2);
    expect((last[0]!.x + last[1]!.x) / 2).toBeCloseTo(50, 5);
    expect((rows[0]! + rows[1]!) / 2).toBeCloseTo(50, 5);
  });

  it('picks the largest size whose grid holds them, for many boxes and counts, always inside', () => {
    for (const width of [0, 6, 13, 20, 44, 50, 73, 107, 160, 240, 330]) {
      for (const height of [0, 9, 20, 40, 59, 88, 150]) {
        for (const n of [0, 1, 2, 3, 7, 10, 25, 60]) {
          const box = { width, height };
          const f = fitMarkers(box, n);
          expect(f.points.length + f.hidden).toBe(n);
          expect(allInside(box, f)).toBe(true);
          expect(noneOverlap(f)).toBe(true);
          expect(MARKER_SIZES).toContain(f.size);
          if (f.hidden > 0) expect(f.size).toBe(7);
        }
      }
    }
  });

  it('an empty or broken box places nothing and hides every plant', () => {
    expect(fitMarkers({ width: 0, height: 0 }, 3)).toEqual({ size: 7, points: [], hidden: 3 });
    expect(fitMarkers({ width: Number.NaN, height: 50 }, 2).hidden).toBe(2);
    expect(fitMarkers({ width: 100, height: 100 }, 0)).toEqual({ size: 44, points: [], hidden: 0 });
  });

  it('fallbackGrid puts n markers in a simple grid inside the area, in %', () => {
    expect(fallbackGrid(0)).toEqual([]);
    expect(fallbackGrid(1)).toEqual([{ x: 50, y: 50 }]);
    const g = fallbackGrid(5);
    expect(g).toHaveLength(5);
    for (const p of g) {
      expect(p.x).toBeGreaterThan(0);
      expect(p.x).toBeLessThan(100);
      expect(p.y).toBeGreaterThan(0);
      expect(p.y).toBeLessThan(100);
    }
  });
});

describe('areas on the plan (R-23)', () => {
  it('isArea takes four finite numbers with a size above 0', () => {
    expect(isArea({ x: 0.1, y: 0.2, w: 0.3, h: 0.2 })).toBe(true);
    expect(isArea({ x: 0.9, y: 0.9, w: 0.5, h: 0.5 })).toBe(true);
    expect(isArea({ x: 0.1, y: 0.2, w: 0, h: 0.2 })).toBe(false);
    expect(isArea({ x: 0.1, y: 0.2, w: -0.1, h: 0.2 })).toBe(false);
    expect(isArea({ x: Number.NaN, y: 0.2, w: 0.1, h: 0.2 })).toBe(false);
    expect(isArea({ x: 0.1, y: 0.2, w: Number.POSITIVE_INFINITY, h: 0.2 })).toBe(false);
    expect(isArea({ x: '0.1', y: 0.2, w: 0.1, h: 0.2 })).toBe(false);
    expect(isArea(undefined)).toBe(false);
    expect(isArea(null)).toBe(false);
  });

  it('clampArea keeps the whole box inside the picture', () => {
    expect(clampArea({ x: 0.9, y: 0.95, w: 0.2, h: 0.1 })).toEqual({ x: 0.8, y: 0.9, w: 0.2, h: 0.1 });
    expect(clampArea({ x: -0.3, y: -1, w: 0.2, h: 0.1 })).toEqual({ x: 0, y: 0, w: 0.2, h: 0.1 });
    expect(clampArea({ x: 0.5, y: 0.5, w: 3, h: 2 })).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });

  it('a space with only an old planPos gets a default area centred on it, clamped inside', () => {
    expect(areaOf({ planPos: { x: 0.5, y: 0.5 } })).toEqual({ x: 0.41, y: 0.435, w: DEFAULT_AREA.w, h: DEFAULT_AREA.h });
    expect(areaOf({ planPos: { x: 0.02, y: 0.99 } })).toEqual({ x: 0, y: 0.87, w: DEFAULT_AREA.w, h: DEFAULT_AREA.h });
  });

  it('areaOf prefers planArea, then the old pin, then the fallback, else null', () => {
    const own = { x: 0.1, y: 0.1, w: 0.3, h: 0.2 };
    const fb = { x: 0.6, y: 0.6, w: 0.2, h: 0.2 };
    expect(areaOf({ planArea: own, planPos: { x: 0.9, y: 0.9 } }, fb)).toEqual(own);
    expect(areaOf({ planArea: { x: 0.1, y: 0.1, w: 0, h: 0.2 }, planPos: { x: 0.5, y: 0.5 } }, fb)).toEqual(areaAround({ x: 0.5, y: 0.5 }));
    expect(areaOf({}, fb)).toEqual(fb);
    expect(areaOf({})).toBeNull();
    expect(areaOf({}, null)).toBeNull();
  });

  it('areaCentre is the middle', () => {
    expect(areaCentre({ x: 0.1, y: 0.2, w: 0.4, h: 0.2 })).toEqual({ x: 0.3, y: 0.3 });
  });

  it('moveArea moves and stays inside the picture', () => {
    const a = { x: 0.1, y: 0.1, w: 0.2, h: 0.2 };
    expect(moveArea(a, 0.2, 0.3)).toEqual({ x: 0.3, y: 0.4, w: 0.2, h: 0.2 });
    expect(moveArea(a, -1, 5)).toEqual({ x: 0, y: 0.8, w: 0.2, h: 0.2 });
  });

  it('resizeArea keeps the top-left corner, stops at the smallest size and at the picture edge', () => {
    const a = { x: 0.5, y: 0.6, w: 0.2, h: 0.2 };
    const min = { w: 0.08, h: 0.1 };
    expect(resizeArea(a, 0.3, 0.1, min)).toEqual({ x: 0.5, y: 0.6, w: 0.3, h: 0.1 });
    expect(resizeArea(a, 0.01, 0.01, min)).toEqual({ x: 0.5, y: 0.6, w: 0.08, h: 0.1 });
    expect(resizeArea(a, 0.9, 0.9, min)).toEqual({ x: 0.5, y: 0.6, w: 0.5, h: 0.4 });
    // Already at the edge and asked to be smaller than the minimum: the corner moves back in.
    expect(resizeArea({ x: 0.97, y: 0.5, w: 0.03, h: 0.2 }, 0.01, 0.2, min)).toEqual({ x: 0.92, y: 0.5, w: 0.08, h: 0.2 });
  });

  it('nearestArea measures from a point to each box (0 inside) and picks the closest', () => {
    const areas = [
      { id: 'a', area: { x: 0, y: 0, w: 0.2, h: 0.2 } },
      { id: 'b', area: { x: 0.6, y: 0.6, w: 0.3, h: 0.3 } },
      { id: 'room', area: { x: 0.5, y: 0.5, w: 0.5, h: 0.5 } },
    ];
    expect(distanceToArea({ x: 0.1, y: 0.1 }, areas[0]!.area)).toBe(0);
    expect(distanceToArea({ x: 0.5, y: 0.1 }, areas[0]!.area)).toBeCloseTo(0.3, 9);
    expect(nearestArea({ x: 0.3, y: 0.1 }, areas)).toBe('a');
    expect(nearestArea({ x: 0.45, y: 0.45 }, areas)).toBe('room');
    // Inside both: the smaller one.
    expect(nearestArea({ x: 0.7, y: 0.7 }, areas)).toBe('b');
    expect(nearestArea({ x: 0.7, y: 0.7 }, [])).toBeNull();
  });

  it('areaAt finds the area under a point, null outside every area', () => {
    const areas = [{ id: 'a', area: { x: 0, y: 0, w: 0.2, h: 0.2 } }];
    expect(areaAt({ x: 0.1, y: 0.15 }, areas)).toBe('a');
    expect(areaAt({ x: 0.3, y: 0.15 }, areas)).toBeNull();
  });
});

describe('fitMarkers keeps clear of the name tag', () => {
  const TAG = { width: 31, height: 19 };
  const under = (p: { x: number; y: number }, size: number) => p.x - size / 2 < TAG.width && p.y - size / 2 < TAG.height;
  const insideBox = (p: { x: number; y: number }, size: number, box: { width: number; height: number }) =>
    p.x - size / 2 >= 0 && p.y - size / 2 >= 0 && p.x + size / 2 <= box.width && p.y + size / 2 <= box.height;

  it('leaves a lone plant in a roomy box where it was: 44 px at the centre', () => {
    const fit = fitMarkers({ width: 200, height: 150 }, 1, TAG);
    expect(fit.size).toBe(44);
    expect(fit.points).toEqual([{ x: 100, y: 75 }]);
  });

  it('puts no marker under the tag, for any count, and none outside the box', () => {
    for (const box of [{ width: 120, height: 70 }, { width: 90, height: 90 }, { width: 160, height: 60 }, { width: 80, height: 66 }]) {
      for (let n = 1; n <= 14; n++) {
        const fit = fitMarkers(box, n, TAG);
        expect(fit.points.length + fit.hidden).toBe(n);
        for (const p of fit.points) {
          expect(under(p, fit.size)).toBe(false);
          expect(insideBox(p, fit.size, box)).toBe(true);
        }
      }
    }
  });

  it('counts what cannot be shown beside the tag in hidden', () => {
    const fit = fitMarkers({ width: 34, height: 22 }, 30, TAG);
    expect(fit.hidden).toBeGreaterThan(0);
    for (const p of fit.points) expect(under(p, fit.size)).toBe(false);
  });
});
