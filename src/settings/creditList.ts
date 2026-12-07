// Credits and licences: the catalogue photos (from photoFor, once the photos slice registers them)
// and the open-source packages the app ships, written by hand.
import { NAMES, photoFor, type CatalogPhoto } from '../catalog/core';

export type PackageCredit = { name: string; licence: string; by: string };

export const PACKAGES: readonly PackageCredit[] = [
  { name: 'React', licence: 'MIT', by: 'Meta Platforms and contributors' },
  { name: 'React DOM', licence: 'MIT', by: 'Meta Platforms and contributors' },
  { name: 'React Router', licence: 'MIT', by: 'Remix Software and contributors' },
  { name: 'Firebase JavaScript SDK', licence: 'Apache-2.0', by: 'Google LLC' },
  { name: 'SunCalc', licence: 'BSD-2-Clause', by: 'Vladimir Agafonkin' },
];

export type PhotoCredit = { plantId: string; plantName: string } & CatalogPhoto;

/** One row per catalogue plant that has a registered photo, in catalogue order. */
export function photoCredits(): PhotoCredit[] {
  const rows: PhotoCredit[] = [];
  for (const p of NAMES) {
    const photo = photoFor(p.id);
    if (photo) rows.push({ plantId: p.id, plantName: p.english, ...photo });
  }
  return rows;
}
