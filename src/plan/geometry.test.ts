import { describe, expect, it } from 'vitest';
import { inside, isPos, toFraction } from './geometry';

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
});
