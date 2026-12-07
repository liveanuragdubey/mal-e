// Where the sun is. suncalc 2 already answers in degrees, azimuth clockwise from north.
import * as SunCalc from 'suncalc';
import type { Facing } from '../../domain/types';

export type SunPos = { azimuth: number; altitude: number };

/** The sun's position at an instant, in degrees (azimuth clockwise from north: 0 N, 90 E, 180 S, 270 W). */
export function sunAt(date: Date, lat: number, lng: number): SunPos {
  const p = SunCalc.getPosition(date, lat, lng);
  return { azimuth: norm360(p.azimuth), altitude: p.altitude };
}

/** Indian Standard Time, minutes east of UTC. Every Indian city shares it. */
export const IST_OFFSET_MIN = 330;
const IST_MS = IST_OFFSET_MIN * 60_000;

/** Sunrise and sunset (epoch ms) on the IST civil day that holds `ms`; null when the sun does not rise or set. */
export function sunTimes(ms: number, lat: number, lng: number): { sunrise: number; sunset: number } | null {
  const t = SunCalc.getTimes(new Date(ms), lat, lng, 0, IST_OFFSET_MIN);
  if (!t.sunrise || !t.sunset) return null;
  return { sunrise: t.sunrise.getTime(), sunset: t.sunset.getTime() };
}

/** Epoch ms of an IST wall-clock time: month 0-based, hour may be fractional. */
export function istMs(year: number, month: number, day: number, hour = 0): number {
  return Date.UTC(year, month, day) + hour * 3_600_000 - IST_MS;
}

/** The IST clock hour of an instant, as a decimal (7.25 is 07:15). */
export function istHour(ms: number): number {
  const d = new Date(ms + IST_MS);
  return d.getUTCHours() + d.getUTCMinutes() / 60 + d.getUTCSeconds() / 3600;
}

export const FACING_AZ: Record<Facing, number> = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 };
const ORDER: Facing[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];

export function norm360(a: number): number {
  return ((a % 360) + 360) % 360;
}

/** The smaller angle between two azimuths, 0 to 180. */
export function angleBetween(a: number, b: number): number {
  const d = Math.abs(norm360(a) - norm360(b));
  return d > 180 ? 360 - d : d;
}

/** The nearest of the eight directions to an azimuth. */
export function snapFacing(az: number): Facing {
  return ORDER[Math.round(norm360(az) / 45) % 8]!;
}
