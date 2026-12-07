import { describe, expect, it } from 'vitest';
import * as SunCalc from 'suncalc';
import type { City, LightObs, Space } from '../../domain/types';
import { facingFromSun, fit, istMs, lightClass, spaceLight, sunAt, sunHours, sunTimes } from './index';

// Made-up city record at Delhi's coordinates.
const DELHI: City = { id: 'test-delhi', name: 'Delhi', state: 'Delhi', lat: 28.61, lng: 77.21, zone: 'north-plains' };
const SEASONS = ['summer', 'monsoon', 'autumn', 'winter'] as const;

function space(facing: Space['facing'], openness: Space['openness'] = 'open', id = 'sp1'): Space {
  return { id, name: 'Test balcony', kind: 'balcony', facing, openness, createdAt: 0, updatedAt: 0 };
}
let n = 0;
function ob(spaceId: string, at: number, mark: LightObs['mark']): LightObs {
  return { id: `ob${n++}`, spaceId, at, mark };
}

describe('sunAt', () => {
  const noonAlt = (m: number, d: number) => {
    const t = SunCalc.getTimes(new Date(istMs(2026, m, d, 12)), DELHI.lat, DELHI.lng);
    return sunAt(t.solarNoon, DELHI.lat, DELHI.lng).altitude;
  };
  it('gives the solar noon altitude for Delhi on the solstices', () => {
    expect(Math.abs(noonAlt(5, 21) - 84.8)).toBeLessThanOrEqual(1);
    expect(Math.abs(noonAlt(11, 21) - 37.9)).toBeLessThanOrEqual(1);
    expect(Math.abs(noonAlt(2, 20) - 61.4)).toBeLessThanOrEqual(1);
  });
  it('rises due east on the equinox', () => {
    const t = sunTimes(istMs(2026, 2, 20, 12), DELHI.lat, DELHI.lng)!;
    expect(Math.abs(sunAt(new Date(t.sunrise), DELHI.lat, DELHI.lng).azimuth - 90)).toBeLessThanOrEqual(2);
  });
  it('is in the south at noon in winter and degrees, not radians', () => {
    const p = sunAt(new Date(istMs(2026, 0, 1, 12.3)), DELHI.lat, DELHI.lng);
    expect(p.azimuth).toBeGreaterThan(160);
    expect(p.azimuth).toBeLessThan(200);
  });
});

describe('sunHours', () => {
  it('gives an open south space more winter sun than a north one, which gets under 1', () => {
    const s = sunHours(space('S'), DELHI, 'winter')!;
    const nn = sunHours(space('N'), DELHI, 'winter')!;
    expect(nn.hours).toBeLessThan(1);
    expect(s.hours).toBeGreaterThan(nn.hours);
    expect(s.hours).toBeGreaterThan(5);
  });
  it('gives an east space all its sun before 13:00 in every season', () => {
    for (const season of SEASONS) {
      for (const open of ['open', 'covered', 'window'] as const) {
        const e = sunHours(space('E', open), DELHI, season)!;
        expect(e.hours).toBeGreaterThan(0);
        expect(e.lastHour!).toBeLessThan(13);
        expect(e.blocks.afternoon).toBe(0);
      }
    }
  });
  it('gives an inside space 0 always', () => {
    for (const season of SEASONS) {
      for (const f of ['N', 'E', 'S', 'W', 'SE'] as const) {
        const r = sunHours(space(f, 'inside'), DELHI, season)!;
        expect(r.hours).toBe(0);
        expect(r.firstHour).toBeNull();
      }
    }
  });
  it('returns null with no facing, and blocks add up to hours', () => {
    expect(sunHours(space(null), DELHI, 'summer')).toBeNull();
    const w = sunHours(space('W'), DELHI, 'summer')!;
    expect(w.blocks.morning + w.blocks.midday + w.blocks.afternoon).toBeCloseTo(w.hours, 5);
    expect(w.blocks.afternoon).toBeGreaterThan(0);
  });
  it('lets a covered space see less high sun than an open one', () => {
    const open = sunHours(space('S', 'open'), DELHI, 'summer')!;
    const cov = sunHours(space('S', 'covered'), DELHI, 'summer')!;
    expect(cov.hours).toBeLessThan(open.hours);
  });
});

describe('lightClass', () => {
  it('uses the thresholds', () => {
    expect(lightClass(6, 'open')).toBe('full-sun');
    expect(lightClass(3, 'covered')).toBe('part-sun');
    expect(lightClass(2.9, 'window')).toBe('bright-indirect');
    expect(lightClass(0, 'inside')).toBe('low');
  });
});

describe('spaceLight', () => {
  // Winter 2026 days in Delhi (December and January are winter in north-plains).
  const day = (d: number, h: number) => istMs(2026, 11, d, h);

  it('reads estimate with fewer than 3 observations and photos with 3 or more', () => {
    const sp = space('W');
    const two = [ob('sp1', day(1, 15), 'shade'), ob('sp1', day(2, 15), 'shade')];
    expect(spaceLight(sp, two, DELHI, 'winter')!.source).toBe('estimate');
    const three = [...two, ob('sp1', day(3, 15), 'shade')];
    expect(spaceLight(sp, three, DELHI, 'winter')!.source).toBe('photos');
  });
  it('ignores other spaces, other seasons and old observations', () => {
    const sp = space('W');
    const obs = [
      ob('other', day(1, 15), 'shade'), ob('other', day(2, 15), 'shade'),
      ob('sp1', istMs(2026, 4, 10, 15), 'shade'), // summer
      ob('sp1', istMs(2024, 11, 5, 15), 'shade'), // winter two years ago
      ob('sp1', day(3, 15), 'shade'), ob('sp1', day(4, 15), 'shade'),
    ];
    expect(spaceLight(sp, obs, DELHI, 'winter', day(10, 12))!.source).toBe('estimate');
  });
  it('lowers a west space when 15:00 reads shade', () => {
    const sp = space('W');
    const est = spaceLight(sp, [], DELHI, 'winter')!;
    const obs = [1, 2, 3].map((d) => ob('sp1', day(d, 15), 'shade'));
    const got = spaceLight(sp, obs, DELHI, 'winter')!;
    expect(got.hours).toBeLessThan(est.hours);
  });
  it('raises a north-east space when 08:00 reads direct', () => {
    const sp = space('NE', 'window');
    const est = spaceLight(sp, [], DELHI, 'winter')!;
    const obs = [1, 2, 3].map((d) => ob('sp1', day(d, 8), 'direct'));
    const got = spaceLight(sp, obs, DELHI, 'winter')!;
    expect(got.hours).toBeGreaterThan(est.hours);
    expect(got.source).toBe('photos');
  });
  it('makes an inside space with mostly bright shade bright-indirect', () => {
    const sp = space('N', 'inside');
    expect(spaceLight(sp, [], DELHI, 'winter')!.cls).toBe('low');
    const obs = [1, 2, 3].map((d) => ob('sp1', day(d, 11), 'bright-shade'));
    expect(spaceLight(sp, obs, DELHI, 'winter')!.cls).toBe('bright-indirect');
  });
  it('is null with no facing and no photos', () => {
    expect(spaceLight(space(null), [], DELHI, 'winter')).toBeNull();
  });
});

describe('fit', () => {
  const plant = (need: 'full-sun' | 'part-sun' | 'bright-indirect' | 'low', ok: ('full-sun' | 'part-sun' | 'bright-indirect' | 'low')[] = []) => ({ light: { need, ok } });
  it('calls a full-sun plant in a 2-hour space poor and names the gap', () => {
    const r = fit(plant('full-sun'), { hours: 2, cls: 'bright-indirect' });
    expect(r.level).toBe('poor');
    expect(r.text).toBe('wants 6 or more hours, gets about 2');
  });
  it('calls a low-light plant indoors good', () => {
    expect(fit(plant('low', ['bright-indirect']), { hours: 0, cls: 'low' }).level).toBe('good');
  });
  it('calls a plant stretch when its ok list holds the class', () => {
    expect(fit(plant('full-sun', ['part-sun']), { hours: 4, cls: 'part-sun' }).level).toBe('stretch');
  });
  it('names too much sun in hours', () => {
    const r = fit(plant('low'), { hours: 7, cls: 'full-sun' });
    expect(r.level).toBe('poor');
    expect(r.text).toBe('wants shade, under 3 hours of direct sun, gets about 7 hours');
  });
});

describe('facingFromSun', () => {
  const nine = istMs(2026, 2, 15, 9);
  it('reads E or SE with the sun ahead at 09:00 in Delhi', () => {
    expect(['E', 'SE']).toContain(facingFromSun(nine, DELHI, 'ahead'));
  });
  it('reads S or SW with the sun on the left', () => {
    expect(['S', 'SW']).toContain(facingFromSun(nine, DELHI, 'left'));
  });
  it('reads the opposite way with the sun behind', () => {
    expect(['W', 'NW']).toContain(facingFromSun(nine, DELHI, 'behind'));
  });
  it('holds at 09:00 in every season', () => {
    for (const m of [0, 4, 7, 9]) {
      expect(['E', 'SE']).toContain(facingFromSun(istMs(2026, m, 15, 9), DELHI, 'ahead'));
      expect(['S', 'SW']).toContain(facingFromSun(istMs(2026, m, 15, 9), DELHI, 'left'));
    }
  });
  it('is null at night', () => {
    expect(facingFromSun(istMs(2026, 2, 15, 22), DELHI, 'ahead')).toBeNull();
    expect(facingFromSun(istMs(2026, 2, 15, 3), DELHI, 'left')).toBeNull();
  });
});
