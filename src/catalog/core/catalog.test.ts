import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import good from '../../../catalog-tools/fixtures/good/foliage/plants.json';
import {
  CITIES, NAMES, allPlants, createCatalog, getPlant, isStub, nearestCity, registerExtra, searchCities,
  searchPlants, seasonFor, registerPhotos, photoFor, type CatalogPlant,
} from './index';

const root = join(__dirname, '../../..');
const money = good[0] as unknown as CatalogPlant;

describe('seasonFor', () => {
  it('north-plains: 15 May is summer, 10 Jan is winter', () => {
    expect(seasonFor('north-plains', new Date(2026, 4, 15))).toBe('summer');
    expect(seasonFor('north-plains', new Date(2027, 0, 10))).toBe('winter');
    expect(seasonFor('north-plains', new Date(2026, 7, 1).getTime())).toBe('monsoon');
    expect(seasonFor('north-plains', new Date(2026, 9, 20))).toBe('autumn');
  });
  it('follows each zone\'s months', () => {
    expect(seasonFor('coastal-humid', new Date(2026, 5, 10))).toBe('monsoon');
    expect(seasonFor('coastal-humid', new Date(2026, 9, 10))).toBe('monsoon');
    expect(seasonFor('east-humid', new Date(2026, 10, 10))).toBe('autumn');
    expect(seasonFor('deccan', new Date(2026, 5, 10))).toBe('monsoon');
    expect(seasonFor('deccan', new Date(2026, 9, 10))).toBe('autumn');
    expect(seasonFor('west-arid', new Date(2026, 5, 10))).toBe('summer');
    expect(seasonFor('hills', new Date(2026, 2, 10))).toBe('winter');
    expect(seasonFor('hills', new Date(2026, 3, 10))).toBe('summer');
    expect(seasonFor('hills', new Date(2026, 10, 10))).toBe('winter');
  });
});

describe('cities', () => {
  it('holds at least 120 cities, each with a zone and coordinates to 2 decimals', () => {
    expect(CITIES.length).toBeGreaterThanOrEqual(120);
    const zones = ['north-plains', 'west-arid', 'coastal-humid', 'deccan', 'east-humid', 'hills'];
    const ids = new Set<string>();
    for (const c of CITIES) {
      expect(zones, c.name).toContain(c.zone);
      expect(Math.round(c.lat * 100) / 100, c.name).toBe(c.lat);
      expect(Math.round(c.lng * 100) / 100, c.name).toBe(c.lng);
      expect(c.lat > 6 && c.lat < 36 && c.lng > 68 && c.lng < 98, c.name).toBe(true);
      expect(c.state, c.name).toBeTruthy();
      ids.add(c.id);
    }
    expect(ids.size).toBe(CITIES.length);
  });
  it('nearestCity(28.61, 77.21) is Delhi', () => {
    expect(nearestCity(28.61, 77.21).name).toBe('Delhi');
    expect(nearestCity(19.07, 72.87).name).toBe('Mumbai');
  });
  it('finds cities by old names', () => {
    expect(searchCities('gurgaon')[0]?.name).toBe('Gurugram');
    expect(searchCities('Bangalore')[0]?.name).toBe('Bengaluru');
    expect(searchCities('bombay')[0]?.name).toBe('Mumbai');
    expect(searchCities('calcutta')[0]?.name).toBe('Kolkata');
    expect(searchCities('madras')[0]?.name).toBe('Chennai');
    expect(searchCities('trivandrum')[0]?.name).toBe('Thiruvananthapuram');
    expect(searchCities('guru')[0]?.name).toBe('Gurugram');
    expect(searchCities('')).toEqual([]);
  });
  it('places the brief\'s example cities in their zones', () => {
    const zoneOf = (n: string) => CITIES.find((c) => c.name === n)?.zone;
    expect(zoneOf('Gurugram')).toBe('north-plains');
    expect(zoneOf('Jodhpur')).toBe('west-arid');
    expect(zoneOf('Kochi')).toBe('coastal-humid');
    expect(zoneOf('Pune')).toBe('deccan');
    expect(zoneOf('Kolkata')).toBe('east-humid');
    expect(zoneOf('Shimla')).toBe('hills');
  });
});

describe('names.json', () => {
  it('holds exactly the 200 ids of docs/catalogue-list.md across the five groups', () => {
    const md = readFileSync(join(root, 'docs/catalogue-list.md'), 'utf8');
    const want: Record<string, string[]> = {};
    let group: string | null = null;
    for (const line of md.split('\n')) {
      const h = line.match(/^## (\w+)/);
      if (h) { group = h[1]!; want[group] = []; continue; }
      const m = line.match(/^\| ([a-z0-9-]+) \|/);
      if (group && m && m[1] !== 'id') want[group]!.push(m[1]!);
    }
    const groups = ['foliage', 'flowering', 'edible', 'balcony', 'indoor'];
    for (const g of groups) {
      expect(want[g]?.length, g).toBe(40);
      expect(NAMES.filter((n) => n.group === g).map((n) => n.id), g).toEqual(want[g]);
    }
    expect(NAMES.length).toBe(200);
    expect(new Set(NAMES.map((n) => n.id)).size).toBe(200);
    for (const n of NAMES) {
      expect(/[ऀ-ॿ]/.test(n.hindi), n.id).toBe(true);
      expect(n.hinglish.length, n.id).toBeGreaterThan(0);
    }
  });
});

describe('the catalogue', () => {
  it('allPlants returns only plants that have a data file', () => {
    const modules = import.meta.glob('../data/**/*.json', { eager: true }) as Record<string, { default: CatalogPlant[] }>;
    const withData = new Set(Object.values(modules).flatMap((m) => m.default.map((p) => p.id)));
    const all = allPlants();
    expect(all.length).toBe(withData.size);
    for (const p of all) {
      expect(withData.has(p.id), p.id).toBe(true);
      expect(isStub(p)).toBe(false);
    }
  });

  it('builds from data modules: data plants, stubs for the rest, null for unknown ids', () => {
    const cat = createCatalog(NAMES, { '../data/foliage/a.json': { default: [money] } });
    expect(cat.allPlants().map((p) => p.id)).toEqual(['money-plant']);
    expect(isStub(cat.getPlant('money-plant')!)).toBe(false);
    const stub = cat.getPlant('tulsi')!;
    expect(stub).toMatchObject({ id: 'tulsi', hindi: 'तुलसी', stub: true });
    expect('water' in stub).toBe(false);
    expect(cat.getPlant('no-such-plant')).toBeNull();
    expect(cat.searchPlants('pothos')[0]?.plant).toBe(money);
  });

  it('getPlant of an id with no data yet returns a name-only stub', () => {
    const ids = new Set(allPlants().map((p) => p.id));
    const missing = NAMES.find((n) => !ids.has(n.id));
    if (!missing) return; // every listed plant has data
    const p = getPlant(missing.id)!;
    expect(isStub(p)).toBe(true);
    expect(p).toMatchObject({ id: missing.id, english: missing.english, stub: true });
  });

  it('registerExtra adds an admin-written plant to search and to allPlants', () => {
    const extra: CatalogPlant = { ...money, id: 'zebra-orchid-cactus', botanical: 'Imaginaria zebrina', english: 'Zebra orchid cactus', hindi: 'ज़ेब्रा कैक्टस', hinglish: ['zebra cactus'], aliases: ['jebra'], group: 'indoor' };
    expect(searchPlants('imaginaria')).toEqual([]);
    registerExtra([extra]);
    expect(searchPlants('imaginaria')[0]?.id).toBe('zebra-orchid-cactus');
    expect(searchPlants('ज़ेब्रा कैक्टस')[0]?.id).toBe('zebra-orchid-cactus');
    expect(getPlant('zebra-orchid-cactus')).toBe(extra);
    expect(allPlants().some((p) => p.id === 'zebra-orchid-cactus')).toBe(true);
    // Listed plants still come first in search.
    expect(searchPlants('tulsi')[0]?.id).toBe('tulsi');
  });

  it('photoFor is null until photos are registered, and never returns a photo without a credit', () => {
    expect(photoFor('tulsi')).toBeNull();
    registerPhotos({ tulsi: { url: '/x.jpg', credit: 'Photo: A. Gardener, CC BY 4.0, via Wikimedia Commons', licence: 'CC BY 4.0', source: 'https://commons.wikimedia.org/wiki/File:X.jpg' } });
    registerPhotos({ mint: { url: '/y.jpg', credit: '', licence: 'CC BY 4.0', source: 's' } });
    expect(photoFor('tulsi')?.url).toBe('/x.jpg');
    expect(photoFor('mint')).toBeNull();
  });
});
