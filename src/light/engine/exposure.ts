// Hours of direct sun a space gets on a season's reference day, sampled every 15 minutes.
import type { City, Season, Space } from '../../domain/types';
import { FACING_AZ, angleBetween, istHour, istMs, sunAt, sunTimes } from './sun';

export type Openness = Space['openness'];
export type Blocks = { morning: number; midday: number; afternoon: number };
export type SunHours = { hours: number; firstHour: number | null; lastHour: number | null; blocks: Blocks };
export type Aperture = { minAlt: number; maxAlt: number; halfWidth: number };

/** What sun a space can see, by openness. Inside never sees direct sun. */
export const APERTURE: Record<Openness, Aperture | null> = {
  open: { minAlt: 8, maxAlt: 90, halfWidth: 85 },
  covered: { minAlt: 8, maxAlt: 62, halfWidth: 80 }, // the slab above cuts the high sun
  window: { minAlt: 12, maxAlt: 55, halfWidth: 60 },
  inside: null,
};

/** Reference days, month 0-based: summer 15 May, monsoon 1 Aug, autumn 15 Oct, winter 1 Jan. */
export const SEASON_DAY: Record<Season, [number, number]> = {
  summer: [4, 15], monsoon: [7, 1], autumn: [9, 15], winter: [0, 1],
};

/** The year used for reference days when none is given. The sun path moves by well under a degree between years. */
export const DEFAULT_YEAR = 2026;
export const STEP_MIN = 15;
const STEP_H = STEP_MIN / 60;

/** Block edges, IST clock hours: morning before 10:30, midday 10:30 to 14:30, afternoon after. */
export const MIDDAY_FROM = 10.5;
export const AFTERNOON_FROM = 14.5;
export type BlockName = keyof Blocks;
export function blockOf(hour: number): BlockName {
  return hour < MIDDAY_FROM ? 'morning' : hour < AFTERNOON_FROM ? 'midday' : 'afternoon';
}

/** Each 15-minute sample on the reference day from sunrise to sunset: its IST hour and the sun there. */
export function daySamples(city: Pick<City, 'lat' | 'lng'>, season: Season, year = DEFAULT_YEAR) {
  const [m, d] = SEASON_DAY[season];
  const times = sunTimes(istMs(year, m, d, 12), city.lat, city.lng);
  const out: { at: number; hour: number; azimuth: number; altitude: number }[] = [];
  if (!times) return out;
  for (let at = times.sunrise; at <= times.sunset; at += STEP_MIN * 60_000) {
    const p = sunAt(new Date(at), city.lat, city.lng);
    out.push({ at, hour: istHour(at), ...p });
  }
  return out;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Hours of direct sun on a space on the season's reference day. Null when the facing is unknown.
 * `facing` overrides the space's own (used for "what if"), `year` the reference year.
 */
export function sunHours(
  space: Pick<Space, 'facing' | 'openness'>,
  city: Pick<City, 'lat' | 'lng'>,
  season: Season,
  year = DEFAULT_YEAR,
): SunHours | null {
  if (space.facing == null) return null;
  const ap = APERTURE[space.openness];
  const blocks: Blocks = { morning: 0, midday: 0, afternoon: 0 };
  let first: number | null = null;
  let last: number | null = null;
  if (ap) {
    const face = FACING_AZ[space.facing];
    for (const s of daySamples(city, season, year)) {
      if (s.altitude < ap.minAlt || s.altitude > ap.maxAlt) continue;
      if (angleBetween(s.azimuth, face) > ap.halfWidth) continue;
      blocks[blockOf(s.hour)] += STEP_H;
      if (first === null) first = s.hour;
      last = s.hour;
    }
  }
  blocks.morning = round2(blocks.morning);
  blocks.midday = round2(blocks.midday);
  blocks.afternoon = round2(blocks.afternoon);
  return {
    hours: round2(blocks.morning + blocks.midday + blocks.afternoon),
    firstHour: first === null ? null : round2(first),
    lastHour: last === null ? null : round2(last),
    blocks,
  };
}

/** Hours in each block when the sun sits inside the openness's altitude range, whatever its direction. */
export function skyBlocks(city: Pick<City, 'lat' | 'lng'>, season: Season, openness: Openness, year = DEFAULT_YEAR): Blocks {
  const ap = APERTURE[openness] ?? APERTURE.window!;
  const b: Blocks = { morning: 0, midday: 0, afternoon: 0 };
  for (const s of daySamples(city, season, year)) {
    if (s.altitude >= ap.minAlt && s.altitude <= ap.maxAlt) b[blockOf(s.hour)] += STEP_H;
  }
  return b;
}
