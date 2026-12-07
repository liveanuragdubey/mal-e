// Does a plant suit a space's light?
import type { LightClass } from '../../domain/types';

export type FitPlant = { light: { need: LightClass; ok: LightClass[] } };
export type Fit = { level: 'good' | 'stretch' | 'poor'; text: string };

/** The class bounds from `lightClass` (light.ts): 6 or more hours is full sun, 3 to under 6 part sun. */
const FULL_SUN_HOURS = 6;
const PART_SUN_HOURS = 3;

/** What each class wants, in the same hours as the class bounds. */
export const WANTS: Record<LightClass, string> = {
  'full-sun': `wants ${FULL_SUN_HOURS} or more hours`,
  'part-sun': `wants ${PART_SUN_HOURS} to ${FULL_SUN_HOURS} hours`,
  'bright-indirect': `wants bright light, under ${PART_SUN_HOURS} hours of direct sun`,
  low: `wants shade, under ${PART_SUN_HOURS} hours of direct sun`,
};

function gets(hours: number, cls: LightClass): string {
  const h = Math.round(hours);
  if (cls === 'low' && h === 0) return 'gets low light';
  if (h === 0) return 'gets almost no direct sun';
  return `gets about ${h}`;
}

/** Classes ranked by how much sun they mean. */
const RANK: Record<LightClass, number> = { low: 0, 'bright-indirect': 1, 'part-sun': 2, 'full-sun': 3 };
const hrs = (h: number) => `${h} ${h === 1 ? 'hour' : 'hours'}`;

/**
 * good when the space's class is the plant's need, stretch when it is in the plant's ok list, else poor.
 * The text names the gap: too little sun reads "wants 6 or more hours, gets about 2"; too much reads
 * "wants shade, under 3 hours of direct sun, gets about 7 hours".
 */
export function fit(plant: FitPlant, light: { hours: number; cls: LightClass }): Fit {
  const need = plant.light.need;
  const level: Fit['level'] = light.cls === need ? 'good' : plant.light.ok.includes(light.cls) ? 'stretch' : 'poor';
  const h = Math.round(light.hours);
  if (level === 'good') return { level, text: h > 0 ? `suits this spot, about ${hrs(h)} of direct sun` : 'suits this spot' };
  const text = RANK[light.cls] < RANK[need]
    ? `${WANTS[need]}, ${gets(light.hours, light.cls)}`
    : `${WANTS[need]}, ${h > 0 ? `gets about ${hrs(h)}` : gets(light.hours, light.cls)}`;
  return { level, text };
}
