import { describe, it, expect } from 'vitest';
import { photoFor, NAMES } from '../core';
import { buildPhotoMap, creditLine } from './index';
import credits from './credits.json';

describe('catalogue photos', () => {
  it('photoFor gives a full record with a credit, or null', () => {
    const p = photoFor('tulsi');
    if (p === null) return;
    expect(p.url).toBeTruthy();
    expect(p.credit).toMatch(/^Photo: .+, .+, via Wikimedia Commons$/);
    expect(p.licence).toBeTruthy();
    expect(p.source).toMatch(/^https:\/\/commons\.wikimedia\.org\//);
  });

  it('every registered photo has a credit', () => {
    for (const n of NAMES) {
      const p = photoFor(n.id);
      if (p) expect(p.credit).not.toBe('');
    }
  });

  it('every credits.json key is a catalogue id', () => {
    const ids = new Set(NAMES.map((n) => n.id));
    for (const id of Object.keys(credits)) expect(ids.has(id)).toBe(true);
  });

  it('credits.json covers at least 150 of the 200 catalogue ids', () => {
    expect(NAMES.length).toBe(200);
    const ids = new Set(NAMES.map((n) => n.id));
    const covered = Object.keys(credits).filter((id) => ids.has(id));
    expect(covered.length).toBeGreaterThanOrEqual(150);
  });

  it('photoFor gives author, https licence URL and a Commons source for every credited id', () => {
    const table = credits as Record<string, { author: string; licence: string; licenceUrl: string; source: string }>;
    for (const [id, c] of Object.entries(table)) {
      expect(c.author, id).toBeTruthy();
      expect(c.licence, id).toBeTruthy();
      expect(c.licenceUrl, id).toMatch(/^https:\/\//);
      const p = photoFor(id);
      expect(p, id).not.toBeNull();
      expect(p!.url, id).toBeTruthy();
      expect(p!.credit, id).toContain(c.author);
      expect(p!.credit, id).toContain(c.licence);
      expect(p!.licence, id).toBe(c.licence);
      expect(p!.source, id).toMatch(/^https:\/\/commons\.wikimedia\.org\//);
    }
  });

  it('buildPhotoMap drops an image with no credit and builds the credit line', () => {
    const map = buildPhotoMap(
      { tulsi: { file: 'T.jpg', author: 'A. Grower', licence: 'CC BY 4.0', licenceUrl: 'https://x.invalid/l', source: 'https://commons.wikimedia.org/wiki/File:T.jpg' } },
      { './img/tulsi.jpg': '/a.jpg', './img/neem.jpg': '/b.jpg' },
    );
    expect(Object.keys(map)).toEqual(['tulsi']);
    expect(map['tulsi']?.credit).toBe(creditLine({ author: 'A. Grower', licence: 'CC BY 4.0' }));
  });
});
