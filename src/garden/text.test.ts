import { describe, expect, it } from 'vitest';
import { generalProfile } from '../care/engine';
import { checkEdit, nextTaskText, noPlanKey, planPromptBody, type EditForm } from './text';

const NOW = new Date(2026, 0, 15, 12).getTime();
const DAY = 86_400_000;
const plant = generalProfile('foliage');
const blank: EditForm = { nickname: '', acquiredOn: '', ageMonthsAtAdd: '', heightCm: '', potCm: '' };

describe('nextTaskText', () => {
  it('words the next task', () => {
    expect(nextTaskText({ kind: 'water', at: NOW }, plant, NOW)).toBe('Check soil today');
    expect(nextTaskText({ kind: 'water', at: NOW - 2 * DAY }, plant, NOW)).toBe('Check soil today');
    expect(nextTaskText({ kind: 'water', at: NOW + 2 * DAY }, plant, NOW)).toBe('Water in 2 days');
    expect(nextTaskText({ kind: 'water', at: NOW + DAY }, plant, NOW)).toBe('Water tomorrow');
    expect(nextTaskText({ kind: 'fertilise', at: NOW }, plant, NOW)).toBe('Feed today');
    expect(nextTaskText({ kind: 'repot', at: new Date(2026, 2, 6, 12).getTime() }, plant, NOW)).toBe('Repot on 6 Mar');
    expect(nextTaskText(undefined, plant, NOW)).toBe('Nothing due');
  });
});

describe('checkEdit (R-5)', () => {
  it('accepts empty values and clears the fields', () => {
    const r = checkEdit(blank, NOW);
    expect(r.ok).toBe(true);
    expect(r.fields).toEqual({ nickname: undefined, acquiredOn: undefined, ageMonthsAtAdd: undefined, heightCm: undefined, potCm: undefined });
  });

  it('takes sensible values', () => {
    const r = checkEdit({ nickname: ' Hari ', acquiredOn: '2026-01-02', ageMonthsAtAdd: '6', heightCm: '45.5', potCm: '20' }, NOW);
    expect(r.ok).toBe(true);
    expect(r.fields).toEqual({ nickname: 'Hari', acquiredOn: '2026-01-02', ageMonthsAtAdd: 6, heightCm: 45.5, potCm: 20 });
    expect(checkEdit({ ...blank, heightCm: '3000', ageMonthsAtAdd: '1200' }, NOW).ok).toBe(true);
  });

  it('rejects negatives, height over 3000 cm, age over 1200 months, and a future date', () => {
    expect(checkEdit({ ...blank, heightCm: '-1' }, NOW).errors.heightCm).toBeTruthy();
    expect(checkEdit({ ...blank, ageMonthsAtAdd: '-3' }, NOW).errors.ageMonthsAtAdd).toBeTruthy();
    expect(checkEdit({ ...blank, potCm: '-3' }, NOW).errors.potCm).toBeTruthy();
    expect(checkEdit({ ...blank, heightCm: '3001' }, NOW).errors.heightCm).toBeTruthy();
    expect(checkEdit({ ...blank, ageMonthsAtAdd: '1201' }, NOW).errors.ageMonthsAtAdd).toBeTruthy();
    expect(checkEdit({ ...blank, ageMonthsAtAdd: 'abc' }, NOW).ok).toBe(false);
    expect(checkEdit({ ...blank, acquiredOn: '2026-02-01' }, NOW).errors.acquiredOn).toBeTruthy();
  });
});

describe('the layout card words (s57)', () => {
  it('counts the spaces, says "your space" for one, and keys the skip per person', () => {
    expect(planPromptBody(0)).toBe("Add a picture of your flat's layout: the builder's floor plan, or a sketch on paper. Then mark your balconies and windows on it and put your plants where they live.");
    expect(planPromptBody(1)).toBe("Add a picture of your flat's layout, then mark your space on it.");
    expect(planPromptBody(3)).toBe("Add a picture of your flat's layout, then mark your 3 spaces on it.");
    expect(noPlanKey('u1')).toBe('mal-e:no-plan:u1');
  });
});
