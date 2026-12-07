// A space's light class: the sun estimate, corrected by the person's own light photos.
import type { City, LightClass, LightObs, Ms, Season, Space } from '../../domain/types';
import { seasonFor } from '../../catalog/core';
import { DEFAULT_YEAR, blockOf, skyBlocks, sunHours, type BlockName, type Blocks, type Openness } from './exposure';
import { istHour } from './sun';

export type SpaceLight = { hours: number; cls: LightClass; source: 'estimate' | 'photos' };

/** 6 or more hours full-sun; 3 to under 6 part-sun; less is bright-indirect, or low inside. */
export function lightClass(hours: number, openness: Openness): LightClass {
  if (hours >= 6) return 'full-sun';
  if (hours >= 3) return 'part-sun';
  return openness === 'inside' ? 'low' : 'bright-indirect';
}

/** Observations count when taken within this many days before the reference time. */
export const OBS_WINDOW_DAYS = 396; // about 13 months
export const MIN_OBS = 3;

type Mark = LightObs['mark'];
function majority(marks: Mark[]): Mark | null {
  if (!marks.length) return null;
  const n: Record<Mark, number> = { direct: 0, 'bright-shade': 0, shade: 0 };
  for (const m of marks) n[m]++;
  // Ties lean to the darker mark: a plant is safer under-promised.
  const order: Mark[] = ['shade', 'bright-shade', 'direct'];
  return order.reduce((best, m) => (n[m] > n[best] ? m : best), order[0]!);
}

/**
 * The light a space gets in a season. Observations of this space in the same season (by `seasonFor` in the
 * city's zone), within the last 13 months before `now` (default: the newest observation), correct the estimate
 * once there are 3 or more: per block, a `direct` majority keeps the estimate's hours or, when the estimate gave
 * that block less, half the hours the sun is high enough there; `bright-shade` and `shade` set it to 0.
 * Null when the facing is unknown and there are too few observations to go on.
 */
export function spaceLight(space: Space, obs: LightObs[], city: City, season: Season, now?: Ms, year = DEFAULT_YEAR): SpaceLight | null {
  const own = obs.filter((o) => o.spaceId === space.id);
  const ref = now ?? own.reduce((m, o) => Math.max(m, o.at), 0);
  const from = ref - OBS_WINDOW_DAYS * 86_400_000;
  const inSeason = own.filter((o) => o.at <= ref && o.at >= from && seasonFor(city.zone, o.at) === season);

  const est = sunHours(space, city, season, year);
  if (inSeason.length < MIN_OBS) {
    if (!est) return null;
    return { hours: est.hours, cls: lightClass(est.hours, space.openness), source: 'estimate' };
  }

  const base: Blocks = est ? { ...est.blocks } : { morning: 0, midday: 0, afternoon: 0 };
  const sky = skyBlocks(city, season, space.openness, year);
  const byBlock: Record<BlockName, Mark[]> = { morning: [], midday: [], afternoon: [] };
  for (const o of inSeason) byBlock[blockOf(istHour(o.at))].push(o.mark);
  const blocks = { ...base };
  for (const b of Object.keys(byBlock) as BlockName[]) {
    const m = majority(byBlock[b]);
    if (m === 'direct') blocks[b] = Math.max(base[b], sky[b] / 2);
    else if (m) blocks[b] = 0;
  }
  const hours = Math.round((blocks.morning + blocks.midday + blocks.afternoon) * 100) / 100;
  let cls = lightClass(hours, space.openness);
  if (space.openness === 'inside' && cls === 'low' && majority(inSeason.map((o) => o.mark)) === 'bright-shade') cls = 'bright-indirect';
  return { hours, cls, source: 'photos' };
}
