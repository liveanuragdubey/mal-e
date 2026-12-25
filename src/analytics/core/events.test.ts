import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EVENTS, GA_RESERVED_EVENTS } from './events';
import { cleanParams, looksLikeEmail, looksLikePhone, pageLocation, QUERY_MAX } from './privacy';

/** Reads the "Analytics events" table in docs/analytics-events.md: event name -> parameter names. */
function contractTable(): Map<string, string[]> {
  const text = readFileSync(resolve(process.cwd(), 'docs/analytics-events.md'), 'utf8');
  const start = text.indexOf('Analytics events (`src/analytics/core/events.ts`');
  expect(start).toBeGreaterThan(0);
  const out = new Map<string, string[]>();
  for (const line of text.slice(start).split('\n').slice(1)) {
    if (!line.startsWith('|')) {
      if (out.size > 0) break;
      continue;
    }
    // Cells split on pipes that are not escaped (\|).
    const cells = line.split(/(?<!\\)\|/).map((c) => c.trim());
    const name = /^`([a-z0-9_]+)`/.exec(cells[1] ?? '')?.[1];
    if (!name) continue;
    const params: string[] = [];
    for (const piece of (cells[2] ?? '').split(';')) {
      const head = piece.split(':')[0]!.split(' (')[0]!;
      for (const p of head.split(',').map((s) => s.trim())) if (p && p !== 'none') params.push(p);
    }
    out.set(name, params);
  }
  return out;
}

describe('EVENTS copies docs/analytics-events.md (R-54)', () => {
  it('holds exactly the events of the table, with the same parameters', () => {
    const table = contractTable();
    expect(table.size).toBe(24);
    expect(Object.keys(EVENTS).sort()).toEqual([...table.keys()].sort());
    for (const [name, params] of table) {
      expect(Object.keys(EVENTS[name as keyof typeof EVENTS].params).sort(), name).toEqual([...params].sort());
    }
  });

  it('marks the Social and Shop events as release 2', () => {
    const r2 = Object.entries(EVENTS).filter(([, d]) => d.release === 2).map(([n]) => n);
    expect(r2.sort()).toEqual(['listing_viewed', 'post_created', 'post_liked', 'referral_tapped', 'seller_contacted']);
  });

  it('names are letters, digits and underscores, at most 40 characters, not reserved', () => {
    for (const name of Object.keys(EVENTS)) {
      expect(name).toMatch(/^[A-Za-z][A-Za-z0-9_]{0,39}$/);
      expect(GA_RESERVED_EVENTS).not.toContain(name);
    }
    expect(GA_RESERVED_EVENTS).toContain('page_view');
    expect(GA_RESERVED_EVENTS).toContain('click');
  });

  it('no parameter name could carry a person', () => {
    const banned = /uid|user|mail|phone|name|code|lat|lng|photo|note|text/i;
    for (const [event, def] of Object.entries(EVENTS)) {
      for (const p of Object.keys(def.params)) {
        expect(p, `${event}.${p}`).not.toMatch(banned);
        expect(p).toMatch(/^[a-z][a-z0-9_]{0,39}$/);
        expect(p).not.toMatch(/^(_|ga_|google_|gtag\.)/);
      }
    }
  });
});

describe('send-time cleaning (R-54)', () => {
  it('spots e-mails and phone numbers', () => {
    expect(looksLikeEmail('asha.rao@example.com')).toBe(true);
    expect(looksLikeEmail('money plant')).toBe(false);
    for (const p of ['9876543210', '+91 98765 43210', '+919876543210', '098765-43210', '(987) 654-3210'])
      expect(looksLikePhone(p), p).toBe(true);
    for (const p of ['tulsi', 'pin 110001', '12345', 'Gurugram']) expect(looksLikePhone(p), p).toBe(false);
  });

  it('drops a string that looks like an e-mail or a phone number', () => {
    expect(cleanParams('plant_search', { result_count: 0, script: 'latin', query: 'asha.rao@example.com' })).toEqual({
      result_count: 0,
      script: 'latin',
    });
    expect(cleanParams('city_set', { city: '+91 98765 43210', how: 'search' })).toEqual({ how: 'search' });
    expect(cleanParams('guide_opened', { topic: 'ring 9876543210 for help' })).toEqual({});
  });

  it('cuts query to 40 characters', () => {
    const long = 'snake plant with very long yellow leaves and brown tips';
    const out = cleanParams('plant_search', { result_count: 0, script: 'latin', query: long });
    expect(out?.query).toBe(long.slice(0, QUERY_MAX));
    expect((out?.query as string).length).toBe(40);
  });

  it('drops undeclared parameters, wrong types and unknown events', () => {
    expect(cleanParams('task_done', { kind: 'water', result: 'done', uid: 'u1', note: 'droopy' })).toEqual({
      kind: 'water',
      result: 'done',
    });
    expect(cleanParams('floor_plan_set', { replaced: 'yes' })).toEqual({});
    expect(cleanParams('invite_ok', { code: 'ABC123' })).toEqual({});
    expect(cleanParams('page_view', { page_location: 'x' })).toBeNull();
  });

  it('page_location is the origin plus the pattern, no query string', () => {
    expect(pageLocation('https://mal-e.example', '/garden/plant/:id')).toBe('https://mal-e.example/garden/plant/:id');
    expect(pageLocation('https://mal-e.example', '/plants?q=tulsi')).toBe('https://mal-e.example/plants');
  });
});
