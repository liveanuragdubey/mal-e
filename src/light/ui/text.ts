// Words and small helpers the space screens share.
import { seasonFor } from '../../catalog/core';
import type { City, Facing, LightClass, LightObs, Ms, Season, Space } from '../../domain/types';
import { OBS_WINDOW_DAYS, type SunWhere } from '../engine';

export const SEASONS: Season[] = ['summer', 'monsoon', 'autumn', 'winter'];

export const SEASON_NAME: Record<Season, string> = { summer: 'Summer', monsoon: 'Monsoon', autumn: 'Autumn', winter: 'Winter' };

/** The four seasons, the current one first, then the ones that follow it. */
export function seasonsFrom(current: Season): Season[] {
  const i = SEASONS.indexOf(current);
  return [...SEASONS.slice(i), ...SEASONS.slice(0, i)];
}

export const CLASS_WORDS: Record<LightClass, string> = {
  'full-sun': 'Full sun',
  'part-sun': 'Part sun',
  'bright-indirect': 'Bright but no direct sun',
  low: 'Low light',
};

export const SOURCE_WORDS = { estimate: "Estimated from the sun's path", photos: 'From your photos' } as const;

export const HONESTY = 'An estimate from the sun\'s path. It does not know about the building next door. Three light photos in a season correct it.';

const COUNT_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five'];

/**
 * What the next light photos change, given how many a space has in one season (`have`, counted the way
 * `spaceLight` counts them) and how many the engine needs (`need`, its MIN_OBS). `when` is "this season"
 * for the current season, or "in winter" for another.
 */
export function photosLeftText(have: number, need: number, when: string): string {
  const left = need - have;
  if (left <= 0) return `The hours ${when === 'this season' ? 'now follow' : `for ${when.replace(/^in /, '')} follow`} your photos.`;
  if (have === 0) return `${COUNT_WORDS[need] ?? need} light photos ${when} and the hours will follow your photos.`;
  return `${COUNT_WORDS[left] ?? left} more ${when} and the hours will follow your photos.`;
}

/** Hours of direct sun in words, to the nearest half hour. */
export function hoursText(hours: number): string {
  const h = Math.round(hours * 2) / 2;
  if (h <= 0) return 'No direct sun';
  if (h === 1) return 'About 1 hour of direct sun';
  return `About ${h} hours of direct sun`;
}

export const FACINGS: Facing[] = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const FACING_NAME: Record<Facing, string> = {
  N: 'North', NE: 'North-east', E: 'East', SE: 'South-east', S: 'South', SW: 'South-west', W: 'West', NW: 'North-west',
};

export const SUN_WHERE: { value: SunWhere; label: string }[] = [
  { value: 'ahead', label: 'Straight ahead' },
  { value: 'left', label: 'To my left' },
  { value: 'right', label: 'To my right' },
  { value: 'behind', label: 'Behind me' },
];

export const OPENNESS: { value: Space['openness']; label: string; hint: string }[] = [
  { value: 'open', label: 'Open', hint: 'Open terrace or balcony, with sky above' },
  { value: 'covered', label: 'Covered', hint: "Covered balcony, with a roof or another flat's slab above" },
  { value: 'window', label: 'Window', hint: 'Window sill or grill' },
  { value: 'inside', label: 'Inside', hint: 'Inside the room, away from the window' },
];

export const KINDS: { value: Space['kind']; label: string }[] = [
  { value: 'balcony', label: 'Balcony' },
  { value: 'window', label: 'Window' },
  { value: 'room', label: 'Room' },
  { value: 'terrace', label: 'Terrace' },
  { value: 'other', label: 'Other' },
];

export const MARKS: { value: LightObs['mark']; label: string }[] = [
  { value: 'direct', label: 'Direct sun' },
  { value: 'bright-shade', label: 'Bright shade' },
  { value: 'shade', label: 'Shade' },
];
export const MARK_WORDS: Record<LightObs['mark'], string> = { direct: 'Direct sun', 'bright-shade': 'Bright shade', shade: 'Shade' };

/** `YYYY-MM-DDTHH:mm` in local time, for a datetime-local input. */
export function toLocalInput(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** The instant a datetime-local value names, or null when it is empty or broken. */
export function fromLocalInput(v: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v);
  if (!m) return null;
  const ms = new Date(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/** A clock time such as "09:15" from an IST decimal hour. */
export function clockText(hour: number): string {
  const total = Math.round(hour * 60);
  const h = Math.floor(total / 60) % 24;
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** "a", "a and b", "a, b and c". */
export function listText(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/** A space's light photos that count for a season, the way `spaceLight` counts them: same season, last 13 months up to now. */
export function seasonObs(obs: LightObs[], spaceId: string, city: City, season: Season, now: Ms): LightObs[] {
  const from = now - OBS_WINDOW_DAYS * 86_400_000;
  return obs.filter((o) => o.spaceId === spaceId && o.at <= now && o.at >= from && seasonFor(city.zone, o.at) === season);
}

/** "this season" for the current season, else "in winter". */
export function seasonWhen(season: Season, current: Season): string {
  return season === current ? 'this season' : `in ${season}`;
}
