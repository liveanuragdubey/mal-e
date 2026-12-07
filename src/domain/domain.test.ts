import { describe, expect, it } from 'vitest';
import { addDays, dayStart, dayString, daysBetween, epochDay } from './dates';
import { newId } from './ids';
import { PRIVACY_ROWS } from './privacy';

describe('ids', () => {
  it('newId is 20 letters and digits, and different each time', () => {
    const ids = new Set(Array.from({ length: 200 }, () => newId()));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9]{20}$/);
  });
});

describe('dates', () => {
  it('dayString is the local calendar day', () => {
    expect(dayString(new Date(2026, 11, 7, 23, 59).getTime())).toBe('2026-12-07');
    expect(dayString(new Date(2026, 0, 3, 0, 1).getTime())).toBe('2026-01-03');
  });

  it('epochDay counts UTC days since 1970', () => {
    expect(epochDay(0)).toBe(0);
    expect(epochDay(Date.UTC(1970, 0, 2) - 1)).toBe(0);
    expect(epochDay(Date.UTC(2026, 11, 7, 12))).toBe(Math.floor(Date.UTC(2026, 11, 7) / 86_400_000));
  });

  it('addDays crosses months and years, both ways', () => {
    expect(addDays('2026-12-30', 3)).toBe('2027-01-02');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-12-07', 0)).toBe('2026-12-07');
    expect(daysBetween('2026-12-01', '2026-12-07')).toBe(6);
    expect(dayString(dayStart('2026-12-07'))).toBe('2026-12-07');
  });
});

describe('privacy rows', () => {
  it('has the twelve rows of PRD section 7, each with what, where, who and kept', () => {
    expect(PRIVACY_ROWS).toHaveLength(12);
    for (const r of PRIVACY_ROWS) {
      for (const k of ['what', 'where', 'who', 'kept'] as const) expect(r[k].length).toBeGreaterThan(0);
    }
    const text = PRIVACY_ROWS.map((r) => Object.values(r).join(' ')).join('\n');
    expect(text).toContain('Until the account is deleted, which removes this record too');
    expect(text).toContain('who sees the request photo');
    expect(text).toContain('Counts: 60 days');
    expect(text).toContain('Google Analytics');
    expect(text).not.toMatch(/anonymous/i);
  });

  it('s39: the rows for requests, reports and counts say how long each is kept, as Admin can clear it', () => {
    const row = (re: RegExp) => PRIVACY_ROWS.find((r) => re.test(r.what));
    const asked = row(/^Plant requests/);
    expect(asked?.what).toContain('mistake reports');
    // Admin clears a request once answered (with its photo) and a report once closed; Delete removes both.
    expect(asked?.kept).toMatch(/owner clears it/);
    expect(asked?.kept).toMatch(/request is answered/);
    expect(asked?.kept).toMatch(/report closed/);
    expect(asked?.kept).toMatch(/photo goes with it/);
    expect(asked?.kept).toMatch(/Deleting the account removes them/);
    expect(asked?.kept).not.toBe('Until closed and cleared');
    // Daily photo counts: 60 days for every member; Delete takes a person's counts.
    const counts = row(/daily photo counts/);
    expect(counts?.kept).toMatch(/^Counts: 60 days/);
    expect(counts?.kept).toContain('for every member');
    // s44: the sentence starts the row's third sentence now (the brief's wording), so it is capitalised.
    expect(counts?.kept).toContain("A person's counts go with their account");
    // The D15 usage row is unchanged.
    expect(row(/^Usage counts/)?.kept).toBe(
      "Event detail 2 months (Google's default), report totals after that. Switching off stops it at once and clears the cookie on that phone. Nothing in Google Analytics is linked to an account, so Delete has nothing there to remove.",
    );
  });

  it("s44: the counts row says what the cleanup does with the day a person deletes their account", () => {
    const counts = PRIVACY_ROWS.find((r) => /daily photo counts/.test(r.what));
    expect(counts?.kept).toBe(
      "Counts: 60 days. The owner clears older ones for every member. A person's counts go with their account; the count for the day they delete it goes at the owner's next cleanup.",
    );
    // No promise that Delete removes that day's count at once: only the admin may delete today's count.
    expect(counts?.kept).not.toMatch(/at once|immediately/);
  });
});
