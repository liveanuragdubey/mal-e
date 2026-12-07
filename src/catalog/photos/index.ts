import { registerPhotos, type CatalogPhoto } from '../core';
import credits from './credits.json';

type Credit = { file: string; author: string; licence: string; licenceUrl: string; source: string };

const urls = import.meta.glob('./img/*.jpg', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;

/** "Photo: <author>, <licence>, via Wikimedia Commons" */
export const creditLine = (c: Pick<Credit, 'author' | 'licence'>): string =>
  `Photo: ${c.author}, ${c.licence}, via Wikimedia Commons`;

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
