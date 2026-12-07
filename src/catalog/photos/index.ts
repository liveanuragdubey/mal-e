import { registerPhotos, type CatalogPhoto } from '../core';
import credits from './credits.json';

type Credit = { file: string; author: string; licence: string; licenceUrl: string; source: string };

const urls = import.meta.glob('./img/*.jpg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

/**
 * The author as a credit should show it: drops a leading "Photo by" or "Photo:", turns Commons'
 * "No machine-readable author provided. X assumed (based on copyright claims)." into "X", and drops "(talk)",
 * "(Uploads)" and dated talk-page signatures. The same function as cleanAuthor in catalog-photos/fetch.mjs.
 */
export function cleanAuthor(raw: string): string {
  const original = String(raw ?? '').replace(/\s+/g, ' ').trim();
  let s = original;
  const assumed = /^No machine-readable author provided\.\s*(.+?)\s+assumed \(based on copyright claims\)\.?$/i.exec(s);
  if (assumed?.[1]) s = assumed[1];
  s = s.replace(/^(?:(?:photo(?:graph)?|image)\s*(?:by\b|:)\s*)+/i, '');
  s = s.replace(/\s*-{1,2}\s*[^\s,]+ \d{1,2}:\d{2}, \d{1,2} [A-Za-z]+ \d{4} \(UTC\)/g, '');
  s = s.replace(/\s*\(upload \d{1,2}:\d{2}, \d{1,2} [A-Za-z]+ \d{4}\)/gi, '');
  s = s.replace(/\s*\((?:talk|uploads|contribs)\)/gi, '');
  s = s.replace(/\s+/g, ' ').trim();
  return s || original;
}

/** "Photo: <author>, <licence>, via Wikimedia Commons" */
export const creditLine = (c: Pick<Credit, 'author' | 'licence'>): string =>
  `Photo: ${cleanAuthor(c.author)}, ${c.licence}, via Wikimedia Commons`;

export function buildPhotoMap(
  creditMap: Record<string, Credit>,
  files: Record<string, string>,
): Record<string, CatalogPhoto> {
  const map: Record<string, CatalogPhoto> = {};
  for (const [path, url] of Object.entries(files)) {
    const id = path.replace(/^.*\//, '').replace(/\.jpg$/, '');
    const c = creditMap[id];
    if (!c || !c.author || !c.licence || !c.source) continue;   // never a photo without a credit
    map[id] = { url, credit: creditLine(c), licence: c.licence, source: c.source };
  }
  return map;
}

registerPhotos(buildPhotoMap(credits as Record<string, Credit>, urls));
