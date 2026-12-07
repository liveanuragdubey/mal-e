// Which way a space faces, from where the sun stands relative to the person standing in it, looking out.
import type { City, Facing, Ms } from '../../domain/types';
import { snapFacing, sunAt } from './sun';

export type SunWhere = 'ahead' | 'left' | 'right' | 'behind';
const TURN: Record<SunWhere, number> = { ahead: 0, left: 90, right: -90, behind: 180 };

/** The facing, snapped to eight directions; null when the sun is below 5 degrees. */
export function facingFromSun(now: Ms, city: Pick<City, 'lat' | 'lng'>, where: SunWhere): Facing | null {
  const s = sunAt(new Date(now), city.lat, city.lng);
  if (s.altitude < 5) return null;
  return snapFacing(s.azimuth + TURN[where]);
}
