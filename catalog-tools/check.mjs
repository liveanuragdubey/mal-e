#!/usr/bin/env node
// The catalogue check. Plain Node, no dependency; reads the JSON files directly.
//   node catalog-tools/check.mjs                 check every file under src/catalog/data/
//   node catalog-tools/check.mjs <folder>        check a data root (with group folders) or one group folder
//   node catalog-tools/check.mjs --dupes [dir]   report only free texts shared by two plants
//   node catalog-tools/check.mjs --count [dir]   print plants per group
//   node catalog-tools/check.mjs --total <n>     exit 1 unless exactly n plants have data across all groups
//   node catalog-tools/check.mjs --self-test     run over catalog-tools/fixtures/ and compare with fixtures/expect.json
// Prints one line per fault and exits 1 on any.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GROUPS, textsOf, validatePlant } from './rules.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const NAMES = JSON.parse(readFileSync(join(root, 'src/catalog/core/names.json'), 'utf8'));

function jsonFiles(dir) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir).sort()) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...jsonFiles(p));
    else if (e.endsWith('.json')) out.push(p);
  }
  return out;
}

/** Checks a folder. Returns { faults: string[], dupes: string[], counts: Record<group, number>, total }. */
export function checkFolder(dir) {
  const faults = [];
  const dupes = [];
  const counts = Object.fromEntries(GROUPS.map((g) => [g, 0]));
  const seen = new Map(); // id -> file
  const texts = new Map(); // normalised text -> "id field"
  const oneGroup = GROUPS.includes(basename(dir)) ? basename(dir) : null;
  for (const file of jsonFiles(dir)) {
    const rel = relative(root, file);
    const parts = relative(dir, file).split(/[\\/]/);
    const group = oneGroup ?? (parts.length > 1 && GROUPS.includes(parts[0]) ? parts[0] : null);
    if (!group) { faults.push(`${rel}: not inside a group folder (${GROUPS.join(', ')})`); continue; }
    let list;
    try { list = JSON.parse(readFileSync(file, 'utf8')); } catch (e) { faults.push(`${rel}: not valid JSON (${e.message})`); continue; }
    if (!Array.isArray(list)) { faults.push(`${rel}: must hold an array of plants`); continue; }
    const listed = new Set(NAMES.filter((n) => n.group === group).map((n) => n.id));
    list.forEach((p, i) => {
      const id = p && typeof p.id === 'string' ? p.id : `#${i}`;
      for (const f of validatePlant(p)) faults.push(`${rel}: ${id}: ${f}`);
      if (p && p.group !== undefined && p.group !== group) faults.push(`${rel}: ${id}: group "${p.group}" but the file is in ${group}/`);
      if (typeof p?.id === 'string') {
        if (!listed.has(p.id)) faults.push(`${rel}: ${id}: id not in the ${group} list of docs/catalogue-list.md (names.json)`);
        if (seen.has(p.id)) faults.push(`${rel}: ${id}: duplicate id (also in ${seen.get(p.id)})`);
        else { seen.set(p.id, rel); counts[group] += 1; }
      }
      for (const [field, text] of textsOf(p)) {
        const key = text.trim().toLowerCase().replace(/\s+/g, ' ');
        const prev = texts.get(key);
        if (prev && prev.id !== id) {
          const line = `${rel}: ${id}: ${field} text shared with ${prev.id} ${prev.field}`;
          faults.push(line);
          dupes.push(line);
        } else if (!prev) texts.set(key, { id, field });
      }
    });
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return { faults, dupes, counts, total };
}

function selfTest() {
  const fx = join(root, 'catalog-tools/fixtures');
  const expect = JSON.parse(readFileSync(join(fx, 'expect.json'), 'utf8'));
  let failed = 0;
  for (const [name, want] of Object.entries(expect)) {
    const { faults } = checkFolder(join(fx, name));
    if (want === null) {
      if (faults.length) { failed++; console.log(`FAIL ${name}: expected no faults, got:\n  ${faults.join('\n  ')}`); }
      else console.log(`ok   ${name}: no faults`);
    } else {
      const hit = faults.find((f) => f.includes(want));
      if (!hit) { failed++; console.log(`FAIL ${name}: expected a fault containing "${want}", got:\n  ${faults.join('\n  ') || '(none)'}`); }
      else console.log(`ok   ${name}: ${hit}`);
    }
  }
  console.log(failed ? `self-test: ${failed} failed` : `self-test: all ${Object.keys(expect).length} fixtures behave`);
  return failed ? 1 : 0;
}

function main(argv) {
  if (argv.includes('--self-test')) return selfTest();
  const flags = new Set(argv.filter((a) => a.startsWith('--')));
  const ti = argv.indexOf('--total');
  const want = ti >= 0 ? Number(argv[ti + 1]) : null;
  if (ti >= 0 && !Number.isInteger(want)) { console.log('--total needs a whole number'); return 1; }
  const pos = argv.filter((a, i) => !a.startsWith('--') && !(ti >= 0 && i === ti + 1));
  const dir = pos[0] ? resolve(process.cwd(), pos[0]) : join(root, 'src/catalog/data');
  const r = checkFolder(dir);
  if (flags.has('--dupes')) {
    for (const d of r.dupes) console.log(d);
    console.log(`${r.dupes.length} shared texts`);
    return r.dupes.length ? 1 : 0;
  }
  if (flags.has('--count')) {
    for (const g of GROUPS) console.log(`${g}: ${r.counts[g]}`);
    console.log(`total: ${r.total}`);
  }
  for (const f of r.faults) console.log(f);
  let code = r.faults.length ? 1 : 0;
  if (want !== null && r.total !== want) { console.log(`total: ${r.total} plants have data, expected ${want}`); code = 1; }
  if (!flags.has('--count')) console.log(`${r.total} plants checked, ${r.faults.length} faults`);
  return code;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) process.exitCode = main(process.argv.slice(2));
