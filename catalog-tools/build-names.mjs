#!/usr/bin/env node
// Builds src/catalog/core/names.json from docs/catalogue-list.md (the fixed list of 200 plants).
// Plain Node, no dependency. Run: node catalog-tools/build-names.mjs
// The list's last column becomes `hinglish`; EXTRA_ALIASES below adds the misspellings people type.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const GROUPS = ['foliage', 'flowering', 'edible', 'balcony', 'indoor'];

// Common misspellings and other names, lower case. Search also forgives one or two typos on its own;
// these are the ones too far off for that, or too common to leave to chance.
const EXTRA_ALIASES = {
  'money-plant': ['mony plant', 'moneyplant', 'mani plant', 'devils ivy', 'golden pothos'],
  'snake-plant': ['snek plant', 'sansiveria', 'sanseveria', 'mother in law tongue'],
  'zz-plant': ['zee zee plant', 'zz plant'],
  'areca-palm': ['arica palm', 'areca plam', 'arika palm', 'erica palm'],
  'rubber-plant': ['rubber', 'ficus elastica'],
  'peace-lily': ['peace lilly', 'pis lily'],
  'spider-plant': ['spidar plant'],
  'aloe-vera': ['alovera', 'aloevera', 'elovera', 'aloe', 'gheekuar', 'ghee kanwar'],
  'jade-plant': ['jed plant', 'kuber'],
  'lucky-bamboo': ['lucky bambu', 'bambu'],
  'syngonium': ['singonium', 'syngonium plant'],
  'monstera': ['monstra', 'monestra'],
  'boston-fern': ['bostan fern'],
  'croton': ['crotan', 'kroton'],
  'weeping-fig': ['ficus benjamin'],
  'bunny-ear-cactus': ['nagfani'],
  'hibiscus': ['hibiskus', 'gudhal phool', 'gurhal', 'joba', 'jaba'],
  'rose': ['gulab phool'],
  'mogra': ['mogara', 'mograa'],
  'chameli': ['chamely', 'jasmin'],
  'raat-ki-rani': ['rat ki rani', 'raatrani', 'raat rani'],
  'parijat': ['parijaat', 'harshringar'],
  'madhumalti': ['madhu malti', 'madhumalati'],
  'bougainvillea': ['bouganvillea', 'bougainvilla', 'bogainvillea', 'boganvilla'],
  'marigold': ['marigol', 'marygold', 'genda phool', 'gende ka phool'],
  'chrysanthemum': ['chrysanthimum', 'krisanthemum', 'guldawdi'],
  'sadabahar': ['sadabhar', 'sada bahar'],
  'portulaca': ['nau baje ka phool', 'nine o clock'],
  'adenium': ['adinium'],
  'sunflower': ['surajmukhi phool', 'suraj mukhi'],
  'tulsi': ['tulsee', 'tulshi', 'tulsi plant'],
  'curry-leaf': ['curry leaves', 'curry leef', 'kadi pata', 'kari pata', 'kadipatta'],
  'mint': ['pudeena', 'pudinah'],
  'coriander': ['dhaniya patta', 'dhanya', 'corriander'],
  'lemongrass': ['lemon grass', 'lemongras'],
  'ajwain-leaf': ['ajwain', 'ajvain patta', 'ajwain ka patta'],
  'okra': ['bindi', 'ladies finger'],
  'chilli': ['chili', 'chilly', 'mirchi plant'],
  'tomato': ['tamater', 'tomatoes'],
  'brinjal': ['baigan', 'bengan', 'eggplant'],
  'bottle-gourd': ['loki', 'lauki plant'],
  'lemon': ['nimbu plant', 'neembu', 'lime'],
  'guava': ['amrood plant'],
  'pomegranate': ['pomegranite', 'anar plant'],
  'moringa': ['sahijan', 'sehjan', 'drum stick'],
  'neem': ['nim', 'neem tree'],
  'giloy': ['gilloy'],
  'lotus': ['kamal phool'],
  'brahma-kamal': ['bramha kamal', 'brahm kamal'],
  'maidenhair-fern': ['hans raj'],
  'parlour-palm': ['parlor palm'],
  'gladiolus': ['gladiolas'],
  'morpankhi': ['morpanki'],
  'hollyhock': ['holly hock'],
};

const text = readFileSync(join(root, 'docs/catalogue-list.md'), 'utf8');
const rows = [];
let group = null;
for (const line of text.split('\n')) {
  const h = line.match(/^## (\w+)/);
  if (h) { group = GROUPS.includes(h[1]) ? h[1] : null; continue; }
  if (!group || !line.startsWith('| ')) continue;
  const cells = line.split('|').slice(1, -1).map((c) => c.trim());
  if (cells.length !== 5 || cells[0] === 'id' || /^-+$/.test(cells[0])) continue;
  const [id, botanical, english, hindi, others] = cells;
  const hinglish = others.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const extra = (EXTRA_ALIASES[id] ?? []).filter((a) => !hinglish.includes(a));
  rows.push({ id, botanical, english, hindi, hinglish, aliases: extra, group });
}

const unknown = Object.keys(EXTRA_ALIASES).filter((id) => !rows.some((r) => r.id === id));
if (unknown.length) { console.error('aliases for ids not in the list: ' + unknown.join(', ')); process.exit(1); }
const ids = new Set(rows.map((r) => r.id));
if (ids.size !== rows.length) { console.error('duplicate id in docs/catalogue-list.md'); process.exit(1); }
for (const g of GROUPS) {
  const n = rows.filter((r) => r.group === g).length;
  if (n !== 40) { console.error(`${g}: ${n} rows, expected 40`); process.exit(1); }
}
writeFileSync(join(root, 'src/catalog/core/names.json'), JSON.stringify(rows, null, 1) + '\n');
console.log(`names.json: ${rows.length} plants`);
