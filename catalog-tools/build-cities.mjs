#!/usr/bin/env node
// Builds src/catalog/core/cities.json from catalog-tools/cities-source.txt. Plain Node, no dependency.
// Coordinates are city centres to 2 decimals, written from general knowledge; zones follow the brief's rule of thumb.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ZONES = ['north-plains', 'west-arid', 'coastal-humid', 'deccan', 'east-humid', 'hills'];
const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const out = [];
for (const line of readFileSync(join(root, 'catalog-tools/cities-source.txt'), 'utf8').split('\n')) {
  if (!line.trim() || line.startsWith('#')) continue;
  const [name, state, lat, lng, zone, aka = ''] = line.split('|').map((c) => c.trim());
  if (!ZONES.includes(zone)) throw new Error(`${name}: unknown zone ${zone}`);
  const city = { id: slug(name), name, state, lat: Number(Number(lat).toFixed(2)), lng: Number(Number(lng).toFixed(2)), zone };
  const akas = aka.split(',').map((a) => a.trim()).filter(Boolean);
  if (akas.length) city.aka = akas;
  out.push(city);
}
const ids = new Set(out.map((c) => c.id));
if (ids.size !== out.length) throw new Error('duplicate city id');
writeFileSync(join(root, 'src/catalog/core/cities.json'), JSON.stringify(out, null, 1) + '\n');
console.log(`cities.json: ${out.length} cities`);
