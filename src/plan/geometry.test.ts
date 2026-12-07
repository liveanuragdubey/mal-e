import { describe, expect, it } from 'vitest';
import { boxesOverlap, clusterOffsets, inside, isPos, MARK_PX, spreadMarkers, toFraction } from './geometry';

const rect = { left: 10, top: 100, width: 200, height: 100 };

describe('toFraction (R-23)', () => {
  it('gives x and y as fractions of the picture', () => {
    expect(toFraction({ x: 110, y: 150 }, rect)).toEqual({ x: 0.5, y: 0.5 });
    expect(toFraction({ x: 10, y: 100 }, rect)).toEqual({ x: 0, y: 0 });
    expect(toFraction({ x: 210, y: 200 }, rect)).toEqual({ x: 1, y: 1 });
    expect(toFraction({ x: 60, y: 175 }, rect)).toEqual({ x: 0.25, y: 0.75 });
  });

  it('clamps positions outside the picture to its edge', () => {
    expect(toFraction({ x: -500, y: 999 }, rect)).toEqual({ x: 0, y: 1 });
    expect(toFraction({ x: 400, y: 0 }, rect)).toEqual({ x: 1, y: 0 });
    for (const p of [{ x: -1e9, y: 1e9 }, { x: 123.456, y: 98 }, { x: Number.NaN, y: 150 }]) {
      const f = toFraction(p, rect);
      for (const v of [f.x, f.y]) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  it('an empty box gives the middle', () => {
    expect(toFraction({ x: 5, y: 5 }, { left: 0, top: 0, width: 0, height: 0 })).toEqual({ x: 0.5, y: 0.5 });
  });
});

describe('helpers', () => {
  it('isPos accepts only positions inside 0..1', () => {
    expect(isPos({ x: 0.2, y: 1 })).toBe(true);
    expect(isPos({ x: 1.2, y: 0 })).toBe(false);
    expect(isPos(undefined)).toBe(false);
    expect(isPos({ x: '0.2', y: 0 })).toBe(false);
  });

  it('inside checks the box', () => {
    expect(inside({ x: 20, y: 120 }, rect)).toBe(true);
    expect(inside({ x: 5, y: 120 }, rect)).toBe(false);
  });

  it('cluster offsets sit under the pin and keep every 44 px box clear of the pin and of each other', () => {
    const pin = { x: 0, y: 0 };
    for (const n of [1, 2, 3, 5, 8, 11]) {
      const offs = clusterOffsets(n).map((o) => ({ x: o.dx, y: o.dy }));
      expect(offs).toHaveLength(n);
      for (let i = 0; i < n; i++) {
        expect(offs[i]!.y).toBeGreaterThan(0);
        expect(boxesOverlap(offs[i]!, pin)).toBe(false);
        for (let j = i + 1; j < n; j++) expect(boxesOverlap(offs[i]!, offs[j]!)).toBe(false);
      }
    }
  });
});

describe('spreadMarkers (keeps 44 px markers apart)', () => {
  // The plan at 360 px wide: the column less its padding, a 400x326 drawing scaled to fit.
  const plan = { width: 328, height: 267 };
  const noTwoOverlap = (ps: { x: number; y: number }[]) => {
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) expect(boxesOverlap(ps[i]!, ps[j]!), `${i} and ${j}`).toBe(false);
  };
  const allInside = (ps: { x: number; y: number }[], size = plan) => {
    for (const p of ps) {
      expect(p.x - MARK_PX / 2).toBeGreaterThanOrEqual(0);
      expect(p.y - MARK_PX / 2).toBeGreaterThanOrEqual(0);
      expect(p.x + MARK_PX / 2).toBeLessThanOrEqual(size.width);
      expect(p.y + MARK_PX / 2).toBeLessThanOrEqual(size.height);
    }
  };

  it('ten markers at the same spot come out with no two boxes overlapping, all inside the plan', () => {
    for (const spot of [{ x: 150, y: 120 }, { x: 0, y: 0 }, { x: 328, y: 267 }, { x: -40, y: 400 }]) {
      const out = spreadMarkers(Array.from({ length: 10 }, () => ({ ...spot })), plan);
      expect(out).toHaveLength(10);
      noTwoOverlap(out);
      allInside(out);
    }
  });

  it('leaves markers that are already apart where they are, and the first marker of a crowd in place', () => {
    const apart = [{ x: 40, y: 40 }, { x: 120, y: 40 }, { x: 200, y: 200 }];
    expect(spreadMarkers(apart, plan)).toEqual(apart);
    expect(spreadMarkers([{ x: 100, y: 100 }, { x: 110, y: 105 }], plan)[0]).toEqual({ x: 100, y: 100 });
  });

  it('pulls a marker at the edge fully inside the plan', () => {
    expect(spreadMarkers([{ x: 0, y: 1000 }], plan)).toEqual([{ x: 22, y: plan.height - 22 }]);
  });

  it('three pins with their plants clustered under them come out apart', () => {
    const pins = [{ x: 74, y: 33 }, { x: 180, y: 33 }, { x: 268, y: 33 }];
    const plants = [...clusterOffsets(2).map((o) => ({ x: 74 + o.dx, y: 33 + o.dy })), ...clusterOffsets(1).map((o) => ({ x: 180 + o.dx, y: 33 + o.dy }))];
    const out = spreadMarkers([...pins, ...plants], plan);
    expect(out.slice(0, 3)).toEqual(pins);
    noTwoOverlap(out);
    allInside(out);
  });

  it('works on the narrowest plan too (twenty markers)', () => {
    const out = spreadMarkers(Array.from({ length: 20 }, (_, i) => ({ x: 100 + (i % 3), y: 80 })), { width: 300, height: 220 });
    noTwoOverlap(out);
    allInside(out, { width: 300, height: 220 });
  });
});
