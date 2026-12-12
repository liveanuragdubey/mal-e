// Pure helpers for the garden screens: the next-task line and the Edit sheet's checks.
import { dayString } from '../domain/dates';
import type { Ms, PlantEntry } from '../domain/types';
import { isTopUp, type CarePlant, type Due } from '../care/engine';
import { dayDiff, formatDay } from '../ui';

export const MAX_HEIGHT_CM = 3000;
export const MAX_AGE_MONTHS = 1200;
export const MAX_POT_CM = 300;

const VERB = { fertilise: 'Feed', prune: 'Prune', repot: 'Repot' } as const;

/** "Check soil today", "Water in 2 days", "Feed tomorrow", "Repot on 6 Mar". */
export function nextTaskText(due: Due | undefined, plant: CarePlant, now: Ms): string {
  if (!due) return 'Nothing due';
  const n = dayDiff(due.at, now);
  const topUp = due.kind === 'water' && isTopUp(plant);
  if (n <= 0) {
    if (due.kind === 'water') return topUp ? 'Top up today' : 'Check soil today';
    return `${VERB[due.kind]} today`;
  }
  const verb = due.kind === 'water' ? (topUp ? 'Top up' : 'Water') : VERB[due.kind];
  if (n === 1) return `${verb} tomorrow`;
  if (n <= 14) return `${verb} in ${n} days`;
  return `${verb} on ${formatDay(due.at)}`;
}

export type EditForm = { nickname: string; acquiredOn: string; ageMonthsAtAdd: string; heightCm: string; potCm: string };
export type EditErrors = Partial<Record<keyof EditForm, string>>;
export type EditFields = Pick<PlantEntry, 'nickname' | 'acquiredOn' | 'ageMonthsAtAdd' | 'heightCm' | 'potCm'>;

export function editFormOf(e: PlantEntry): EditForm {
  const s = (n: number | undefined) => (typeof n === 'number' ? String(n) : '');
  return { nickname: e.nickname ?? '', acquiredOn: e.acquiredOn ?? '', ageMonthsAtAdd: s(e.ageMonthsAtAdd), heightCm: s(e.heightCm), potCm: s(e.potCm) };
}

/** An optional number: empty gives undefined, otherwise a finite number from 0 to max. */
function num(raw: string, max: number, whole: boolean, tooBig: string): { value?: number; error?: string } {
  const t = raw.trim().replace(',', '.');
  if (!t) return {};
  const v = Number(t);
  if (!Number.isFinite(v)) return { error: 'Type a number, or leave it empty.' };
  if (v < 0) return { error: 'This cannot be below zero.' };
  if (v > max) return { error: tooBig };
  if (whole && !Number.isInteger(v)) return { error: 'Use whole months.' };
  return { value: whole ? v : Math.round(v * 10) / 10 };
}

/** Checks the Edit sheet. Empty values clear the field; the date bought cannot be in the future. */
export function checkEdit(form: EditForm, now: Ms): { fields: EditFields; errors: EditErrors; ok: boolean } {
  const errors: EditErrors = {};
  const fields: EditFields = {};

  const nick = form.nickname.trim().slice(0, 40);
  fields.nickname = nick || undefined;

  const day = form.acquiredOn.trim();
  if (day) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) errors.acquiredOn = 'Pick a date.';
    else if (day > dayString(now)) errors.acquiredOn = 'That date is still to come.';
    else fields.acquiredOn = day;
  } else fields.acquiredOn = undefined;

  const age = num(form.ageMonthsAtAdd, MAX_AGE_MONTHS, true, 'That is over 100 years. Check the months.');
  if (age.error) errors.ageMonthsAtAdd = age.error;
  fields.ageMonthsAtAdd = age.value;

  const h = num(form.heightCm, MAX_HEIGHT_CM, false, 'Over 30 metres? Check the centimetres.');
  if (h.error) errors.heightCm = h.error;
  fields.heightCm = h.value;

  const pot = num(form.potCm, MAX_POT_CM, false, 'That pot is over 3 metres wide. Check the centimetres.');
  if (pot.error) errors.potCm = pot.error;
  fields.potCm = pot.value;

  return { fields, errors, ok: Object.keys(errors).length === 0 };
}

/** The localStorage key for "I don't have one" on My garden's layout card, per person (s57). */
export const noPlanKey = (uid: string) => `mal-e:no-plan:${uid}`;

/** The layout card's body: an invitation with no spaces yet, else the count of spaces to mark. */
export function planPromptBody(spaceCount: number): string {
  if (spaceCount <= 0) {
    return "Add a picture of your flat's layout: the builder's floor plan, or a sketch on paper. Then mark your balconies and windows on it and put your plants where they live.";
  }
  return `Add a picture of your flat's layout, then mark ${spaceCount === 1 ? 'your space' : `your ${spaceCount} spaces`} on it.`;
}

/** The toast after the quick New space: with a plan picture it points there. */
export const NEW_SPACE_TOAST = 'Space added.';
export const NEW_SPACE_TOAST_PLAN = 'Space added. Mark it on your floor plan.';
