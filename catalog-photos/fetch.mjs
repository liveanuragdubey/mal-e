#!/usr/bin/env node
// Fetch catalogue photos from Wikimedia Commons with licence and credit.
// Usage: node catalog-photos/fetch.mjs [--check | --sizes | --dry-run | --only id,id]
// The contact for Wikimedia's User-Agent policy comes from PHOTO_FETCH_CONTACT.
// It lives only inside the User-Agent string in memory: never printed, logged or written.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, statSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const IMG = join(ROOT, 'src/catalog/photos/img');
const CREDITS = join(ROOT, 'src/catalog/photos/credits.json');
const NAMES = join(ROOT, 'src/catalog/core/names.json');
const MAX_BYTES = 40 * 1024;
const MAX_EDGE = 480;
const MAX_TOTAL = 5 * 1024 * 1024;
const WAIT_MS = 300;
// Per-photo aim: 200 photos at 25 KB stay under MAX_TOTAL. MAX_BYTES stays the hard limit per file.
const TARGET_BYTES = 25 * 1024;

export const ALLOWED = [
  'CC0', 'Public domain',
  'CC BY 2.0', 'CC BY 2.5', 'CC BY 3.0', 'CC BY 4.0',
  'CC BY-SA 2.0', 'CC BY-SA 2.5', 'CC BY-SA 3.0', 'CC BY-SA 4.0',
];
const FALLBACK_URL = {
  'CC0': 'https://creativecommons.org/publicdomain/zero/1.0/',
  'Public domain': 'https://creativecommons.org/publicdomain/mark/1.0/',
};
const ccUrl = (l) => {
  const m = /^CC (BY(?:-SA)?) (\d\.\d)$/.exec(l);
  return m ? `https://creativecommons.org/licenses/${m[1].toLowerCase()}/${m[2]}/` : FALLBACK_URL[l] ?? '';
};

/**
 * The author as a credit should show it. Commons' Artist field sometimes carries its own prefix or wiki
 * clutter: "Photo by X" and "Photo: X" become "X"; "No machine-readable author provided. X assumed (based on
 * copyright claims)." becomes "X"; "(talk)", "(Uploads)" and dated talk-page signatures are dropped.
 * src/catalog/photos/index.ts has the same function for the credit line; photos.test.ts checks they agree.
 */
export function cleanAuthor(raw) {
  const original = String(raw ?? '').replace(/\s+/g, ' ').trim();
  let s = original;
  const assumed = /^No machine-readable author provided\.\s*(.+?)\s+assumed \(based on copyright claims\)\.?$/i.exec(s);
  if (assumed) s = assumed[1];
  s = s.replace(/^(?:(?:photo(?:graph)?|image)\s*(?:by\b|:)\s*)+/i, '');
  s = s.replace(/\s*-{1,2}\s*[^\s,]+ \d{1,2}:\d{2}, \d{1,2} [A-Za-z]+ \d{4} \(UTC\)/g, '');
  s = s.replace(/\s*\(upload \d{1,2}:\d{2}, \d{1,2} [A-Za-z]+ \d{4}\)/gi, '');
  s = s.replace(/\s*\((?:talk|uploads|contribs)\)/gi, '');
  s = s.replace(/\s+/g, ' ').trim();
  return s || original;
}

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const names = JSON.parse(readFileSync(NAMES, 'utf8'));
const readCredits = () => (existsSync(CREDITS) ? JSON.parse(readFileSync(CREDITS, 'utf8')) : {});
const say = (s) => console.log(s);

/** JPEG width and height from the SOF marker, or null when it is not a JPEG. */
function jpegSize(buf) {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    if (m === 0xff) { i++; continue; }
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      return { h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
    }
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { i += 2; continue; }
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return null;
}

const images = () => (existsSync(IMG) ? readdirSync(IMG).filter((f) => !f.startsWith('.')).sort() : []);

function check() {
  const credits = readCredits();
  const ids = new Set(names.map((n) => n.id));
  const problems = [];
  const files = images();
  for (const f of files) {
    const id = f.replace(/\.jpg$/, '');
    if (!f.endsWith('.jpg')) { problems.push(`${f}: not a .jpg file`); continue; }
    const c = credits[id];
    if (!c) { problems.push(`${id}: image without a credits.json entry`); continue; }
  }
  for (const [id, c] of Object.entries(credits)) {
    if (!ids.has(id)) problems.push(`${id}: not a catalogue id`);
    for (const k of ['file', 'author', 'licence', 'licenceUrl', 'source']) {
      if (!c[k] || typeof c[k] !== 'string' || !c[k].trim()) problems.push(`${id}: missing ${k}`);
    }
    if (typeof c.author === 'string' && c.author !== cleanAuthor(c.author)) problems.push(`${id}: author "${c.author}" is not clean (expected "${cleanAuthor(c.author)}")`);
    if (typeof c.author === 'string' && /^photo\b|photo by|no machine-readable/i.test(c.author)) problems.push(`${id}: author "${c.author}" carries a photo prefix or the Commons placeholder`);
    if (c.licence && !ALLOWED.includes(c.licence)) problems.push(`${id}: licence "${c.licence}" is not on the allow list`);
    if (c.licence && /\b(NC|ND)\b/.test(c.licence)) problems.push(`${id}: NC or ND licence`);
    if (c.licenceUrl && !/^https:\/\//.test(c.licenceUrl)) problems.push(`${id}: licence URL is not https`);
    if (c.source && !/^https:\/\/commons\.wikimedia\.org\//.test(c.source)) problems.push(`${id}: source is not a Commons page`);
    if (/\.svg$/i.test(c.file || '')) problems.push(`${id}: svg file`);
    if (!files.includes(`${id}.jpg`)) problems.push(`${id}: credit without an image`);
  }
  say(`images ${files.length}, credits ${Object.keys(credits).length}, plants ${names.length}`);
  if (problems.length) { problems.forEach((p) => say(`FAIL ${p}`)); return false; }
  say('check ok');
  return true;
}

function sizes() {
  let total = 0;
  const problems = [];
  const files = images();
  for (const f of files) {
    const buf = readFileSync(join(IMG, f));
    total += buf.length;
    const d = jpegSize(buf);
    if (!d) problems.push(`${f}: not a JPEG`);
    else if (Math.max(d.w, d.h) > MAX_EDGE) problems.push(`${f}: ${d.w}x${d.h} is over ${MAX_EDGE}px`);
    if (buf.length > MAX_BYTES) problems.push(`${f}: ${buf.length} bytes is over ${MAX_BYTES}`);
  }
  if (total >= MAX_TOTAL) problems.push(`folder totals ${total} bytes, limit ${MAX_TOTAL}`);
  say(`images ${files.length}, total ${total} bytes`);
  if (problems.length) { problems.forEach((p) => say(`FAIL ${p}`)); return false; }
  say('sizes ok');
  return true;
}

const stripHtml = (s) => String(s ?? '').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Forbidden extends Error {}

function userAgent() {
  const contact = process.env.PHOTO_FETCH_CONTACT;
  return contact ? `catalog-photo-fetch/1.0 (${contact}) node/${process.versions.node}` : 'catalog-photo-fetch/1.0';
}

async function getJson(url, ua) {
  let res;
  try {
    res = await fetch(url, { headers: { 'User-Agent': ua, Accept: 'application/json' } });
  } catch {
    throw new Error('network unreachable');   // no cause attached: it could echo request headers
  }
  if (res.status === 403) throw new Forbidden('HTTP 403');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

async function getBytes(url, ua) {
  let res;
  try { res = await fetch(url, { headers: { 'User-Agent': ua } }); } catch { throw new Error('network unreachable'); }
  if (res.status === 403) throw new Forbidden('HTTP 403');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

/** Convert to JPEG at most MAX_EDGE px and MAX_BYTES with sips; returns the bytes or null. */
function shrink(bytes, srcExt) {
  const dir = join(tmpdir(), `catphoto-${process.pid}-${Date.now()}`);
  mkdirSync(dir, { recursive: true });
  const src = join(dir, `in${srcExt}`);
  const out = join(dir, 'out.jpg');
  try {
    writeFileSync(src, bytes);
    for (const q of [80, 70, 60, 50, 40, 30]) {
      for (const edge of [MAX_EDGE, 400, 340]) {
        execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', String(q), '-Z', String(edge), src, '--out', out], { stdio: 'ignore' });
        const buf = readFileSync(out);
        const d = jpegSize(buf);
        if (d && Math.max(d.w, d.h) <= MAX_EDGE && buf.length <= TARGET_BYTES) return buf;
      }
    }
    return null;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function lookup(botanical, ua) {
  const wp = await getJson(`https://en.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageimages&piprop=name&titles=${encodeURIComponent(botanical)}`, ua);
  const page = Object.values(wp.query?.pages ?? {})[0];
  const file = page?.pageimage;
  if (!file || /\.svg$/i.test(file) || /\.(png|gif)$/i.test(file) && /map|icon|logo|diagram/i.test(file)) return { skip: 'no usable lead image' };
  const cm = await getJson(`https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=480&titles=${encodeURIComponent('File:' + file)}`, ua);
  const info = Object.values(cm.query?.pages ?? {})[0]?.imageinfo?.[0];
  if (!info) return { skip: 'no Commons details' };
  const md = info.extmetadata ?? {};
  const licence = stripHtml(md.LicenseShortName?.value).replace(/^CC-BY/i, 'CC BY').replace(/^CC BY-SA\s?(\d)/, 'CC BY-SA $1');
  if (!ALLOWED.includes(licence)) return { skip: `licence "${licence}" not allowed` };
  const author = cleanAuthor(stripHtml(md.Artist?.value));
  if (!author) return { skip: 'no author recorded' };
  if (!info.thumburl) return { skip: 'no thumbnail' };
  return {
    file, thumb: info.thumburl, author, licence,
    licenceUrl: (stripHtml(md.LicenseUrl?.value) || ccUrl(licence)).replace(/^http:\/\//, 'https://'),
    source: info.descriptionurl || `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(file.replace(/ /g, '_'))}`,
  };
}

async function run() {
  const dry = flag('--dry-run');
  const onlyIdx = args.indexOf('--only');
  const only = onlyIdx >= 0 ? new Set(String(args[onlyIdx + 1] ?? '').split(',').filter(Boolean)) : null;
  const credits = readCredits();
  const todo = names.filter((n) => (!only || only.has(n.id)) && !(credits[n.id] && existsSync(join(IMG, `${n.id}.jpg`))));
  say(`${dry ? 'dry run: ' : ''}${todo.length} of ${names.length} plants to fetch, ${names.length - todo.length} already have a photo`);
  if (dry) {
    for (const n of todo) say(`would fetch ${n.id} (${n.botanical})`);
    return true;
  }
  mkdirSync(IMG, { recursive: true });
  const ua = userAgent();
  let got = 0, skipped = 0, failed = 0;
  for (const n of todo) {
    try {
      const r = await lookup(n.botanical, ua);
      if (r.skip) { skipped++; say(`skip ${n.id}: ${r.skip}`); }
      else {
        const ext = (/\.[a-z0-9]+$/i.exec(r.file)?.[0] ?? '.jpg').toLowerCase();
        const jpg = shrink(await getBytes(r.thumb, ua), ext);
        if (!jpg) { skipped++; say(`skip ${n.id}: could not get under ${TARGET_BYTES} bytes`); }
        else {
          writeFileSync(join(IMG, `${n.id}.jpg`), jpg);
          credits[n.id] = { file: r.file, author: r.author, licence: r.licence, licenceUrl: r.licenceUrl, source: r.source };
          writeFileSync(CREDITS, JSON.stringify(Object.fromEntries(Object.entries(credits).sort(([a], [b]) => a.localeCompare(b))), null, 1) + '\n');
          got++; say(`ok ${n.id}`);
        }
      }
    } catch (e) {
      if (e instanceof Forbidden) {
        say('Wikimedia answered 403. Set PHOTO_FETCH_CONTACT (a contact address for the User-Agent) and run again. Stopping.');
        say(`fetched ${got} before stopping`);
        return false;
      }
      failed++; say(`fail ${n.id}: ${e.message}`);
      if (e.message === 'network unreachable') { say('Network is not reachable. Stopping.'); return false; }
    }
    await sleep(WAIT_MS);
  }
  say(`fetched ${got}, skipped ${skipped}, failed ${failed}; credits now cover ${Object.keys(credits).length} of ${names.length}`);
  return true;
}

// Run only as a script, so tests can import cleanAuthor without starting a fetch.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const ok = flag('--check') ? check() : flag('--sizes') ? sizes() : await run();
  process.exit(ok ? 0 : 1);
}
