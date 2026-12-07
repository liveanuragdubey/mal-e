// The fit text names hours, and those hours must be the light classes' own bounds (lightClass in light.ts).
import { describe, expect, it } from 'vitest';
import type { LightClass } from '../../domain/types';
import { fit, WANTS } from './fit';
import { lightClass } from './light';

const CLASSES: LightClass[] = ['full-sun', 'part-sun', 'bright-indirect', 'low'];
/** The openness that gives each class below 3 hours: inside is low, anywhere else bright-indirect. */
const OPENNESS: Record<LightClass, 'open' | 'inside'> = { 'full-sun': 'open', 'part-sun': 'open', 'bright-indirect': 'open', low: 'inside' };

/** The hours a "wants" text names, as [from, below): "6 or more", "3 to 6", "under 3". */
function hoursIn(text: string): [number, number] {
  const more = /(\d+) or more hours/.exec(text);
  if (more) return [Number(more[1]), Infinity];
  const range = /(\d+) to (\d+) hours/.exec(text);
  if (range) return [Number(range[1]), Number(range[2])];
  const under = /under (\d+) hours/.exec(text);
  if (under) return [0, Number(under[1])];
  throw new Error(`no hours in "${text}"`);
}

describe('fit text follows the light classes (R-34)', () => {
  it('full sun reads "6 or more hours"', () => {
    expect(WANTS['full-sun']).toBe('wants 6 or more hours');
    const r = fit({ light: { need: 'full-sun', ok: [] } }, { hours: 2, cls: 'bright-indirect' });
    expect(r.level).toBe('poor');
    expect(r.text).toBe('wants 6 or more hours, gets about 2');
    expect(r.text).not.toMatch(/5 or more/);
  });

  for (const cls of CLASSES) {
    it(`${cls}: the hours in its text are the class bounds`, () => {
      const [from, below] = hoursIn(WANTS[cls]);
      const open = OPENNESS[cls];
      // The first hour the text names is in the class, and so is the last moment before its upper bound.
      expect(lightClass(from, open)).toBe(cls);
      if (Number.isFinite(below)) {
        expect(lightClass(below - 0.01, open)).toBe(cls);
        expect(lightClass(below, open)).not.toBe(cls);
      }
      if (from > 0) expect(lightClass(from - 0.01, open)).not.toBe(cls);
    });

    it(`${cls}: a plant that needs it, in another class's space, is told those hours`, () => {
      for (const other of CLASSES.filter((c) => c !== cls)) {
        const hours = other === 'full-sun' ? 7 : other === 'part-sun' ? 4 : 1;
        const r = fit({ light: { need: cls, ok: [] } }, { hours, cls: other });
        expect(r.level).toBe('poor');
        expect(r.text.startsWith(`${WANTS[cls]}, `)).toBe(true);
      }
    });
  }

  it('too much sun names the hours the space gets', () => {
    expect(fit({ light: { need: 'low', ok: [] } }, { hours: 7, cls: 'full-sun' }).text).toBe('wants shade, under 3 hours of direct sun, gets about 7 hours');
  });

  it('a good fit says so with its hours', () => {
    expect(fit({ light: { need: 'part-sun', ok: [] } }, { hours: 4, cls: 'part-sun' })).toEqual({ level: 'good', text: 'suits this spot, about 4 hours of direct sun' });
  });
});
