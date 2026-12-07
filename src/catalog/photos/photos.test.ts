import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { photoFor, NAMES } from '../core';
import { buildPhotoMap, cleanAuthor, creditLine } from './index';
import credits from './credits.json';

const root = join(__dirname, '../../..');
const fetchScript = join(root, 'catalog-photos/fetch.mjs');

// Raw Commons Artist values seen in the wild (wave 11), and what the credit should show.
const RAW_AUTHORS: [string, string][] = [
  ['Photo by David J. Stang', 'David J. Stang'],
  ['Photo: Dr. David Midgley', 'Dr. David Midgley'],
  ['Photo: Photo by A. Grower', 'A. Grower'],
  ['No machine-readable author provided. B.navez assumed (based on copyright claims).', 'B.navez'],
  ['Quadell (talk) (Uploads)', 'Quadell'],
  ['Louise Wolff --darina 23:22, 6 May 2005 (UTC)', 'Louise Wolff'],
  ['Ruestz (upload 13:54, 11 January 2008)', 'Ruestz'],
  ['Photographer Unknown', 'Photographer Unknown'],
  ['A. Grower', 'A. Grower'],
];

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
      expect(p!.credit, id).toContain(cleanAuthor(c.author));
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

  it('cleanAuthor strips photo prefixes, the Commons placeholder and wiki clutter', () => {
    for (const [raw, clean] of RAW_AUTHORS) expect(cleanAuthor(raw), raw).toBe(clean);
    expect(creditLine({ author: 'Photo by A. Grower', licence: 'CC BY 4.0' })).toBe('Photo: A. Grower, CC BY 4.0, via Wikimedia Commons');
  });

  it('fetch.mjs cleans authors the same way', () => {
    const code = `import { cleanAuthor } from ${JSON.stringify(pathToFileURL(fetchScript).href)};
      process.stdout.write(JSON.stringify(${JSON.stringify(RAW_AUTHORS.map(([r]) => r))}.map(cleanAuthor)));`;
    const out = execFileSync('node', ['--input-type=module', '-e', code], { encoding: 'utf8' });
    expect(JSON.parse(out)).toEqual(RAW_AUTHORS.map(([, c]) => c));
  });

  it('no credit reads "Photo: Photo", carries "Photo by" or the "No machine-readable author" placeholder', () => {
    const table = credits as Record<string, { author: string }>;
    for (const [id, c] of Object.entries(table)) {
      expect(c.author, id).toBe(cleanAuthor(c.author));
      const line = photoFor(id)?.credit ?? '';
      expect(line, id).not.toMatch(/Photo: Photo|Photo by|No machine-readable author/i);
    }
  });

  it('fetch.mjs --check passes', () => {
    const out = execFileSync('node', [fetchScript, '--check'], { encoding: 'utf8' });
    expect(out).toContain('check ok');
  });
});
