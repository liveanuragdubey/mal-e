#!/usr/bin/env node
// offline.mjs: the app opens offline after one visit, a catalogue photo shown once still shows
// offline, and an update fetches no hashed file the phone already holds (s01, s40).
//
//   node e2e/core/offline.mjs [--dir dist] [--no-lock]
//
// Copies the build to a scratch folder (so the worker's VERSION can be changed later) and serves
// it with the kit's server, logging every request. In Chromium:
//  1. The precache list on dist/sw.js holds no catalogue photo (a file whose bytes equal one in
//     src/catalog/photos/img).
//  2. Opens /?demo=1, waits until the worker controls the page and its caches hold every file on the
//     precache list, and prints what the first visit was served.
//  3. Opens a plant page that has a photo, waits until the photo shows and sits in the photo cache.
//  4. Goes offline: the plant page reloads with its photo, and /?demo=1 shows `screen-today` with
//     the "Demo data" label.
//  5. Back online, changes VERSION in the served sw.js and asks for an update: the new worker's
//     install requests no /assets/ file. Once it takes over, the plant page and its photo still
//     open offline.
// Uses the Playwright the kit's tools use (tools/lib/pw.mjs). Exit 0 on a pass, 1 on a fail, 2 for
// bad setup, 75 when the heavy-job lock stays busy.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { contextOptions, findPlaywright, heavyLock, launch } from '../../tools/lib/pw.mjs';
import { createServer, listen } from '../../tools/serve.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '../..');
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const dir = path.resolve(flag('--dir') ?? path.join(root, 'dist'));
const swFile = path.join(dir, 'sw.js');
const NEXT_VERSION = 'v-offline-check-2';

function fail(code, msg) {
  console.error(`offline: ${msg}`);
  process.exit(code);
}

if (!fs.existsSync(path.join(dir, 'index.html'))) fail(2, `no build in ${dir} (run npm run build first)`);
if (!fs.existsSync(swFile)) fail(2, `no service worker at ${swFile}`);
try {
  findPlaywright();
} catch (e) {
  fail(2, e.message);
}

// The precache list, read from the built worker: '/', the icons and every code file in dist/assets/.
const sw = fs.readFileSync(swFile, 'utf8');
const listMatch = sw.match(/const PRECACHE = \[([\s\S]*?)\];/);
if (!listMatch) fail(2, 'PRECACHE list not found in dist/sw.js');
if (!/const VERSION = '[^']*';/.test(sw)) fail(2, 'VERSION line not found in dist/sw.js');
const precache = [...listMatch[1].matchAll(/'([^']+)'|"([^"]+)"/g)]
  .map((m) => m[1] ?? m[2])
  .filter((u) => u === '/' || fs.existsSync(path.join(dir, u.replace(/^\//, '').split('?')[0])));
const assets = precache.filter((u) => u.startsWith('/assets/'));
if (!assets.length) fail(1, 'the precache list holds no file from dist/assets/ (postbuild did not run?)');

// 1. No catalogue photo on the precache list.
const walk = (d) => fs.readdirSync(d).flatMap((n) => {
  const p = path.join(d, n);
  return fs.statSync(p).isDirectory() ? walk(p) : [p];
});
const digest = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex');
const photoDir = path.join(root, 'src/catalog/photos/img');
const photoHashes = new Set(fs.existsSync(photoDir) ? walk(photoDir).map(digest) : []);
const listedPhotos = assets.filter((u) => photoHashes.has(digest(path.join(dir, u.slice(1)))));
if (listedPhotos.length) fail(1, `FAIL ${listedPhotos.length} catalogue photos on the precache list, first: ${listedPhotos[0]}`);
console.log(`offline: the precache list holds ${assets.length} files from dist/assets/ and no catalogue photo`);

// A plant with a photo: tulsi when it has one, else the first id with both a credit and a file.
const credits = JSON.parse(fs.readFileSync(path.join(root, 'src/catalog/photos/credits.json'), 'utf8'));
const withPhoto = Object.keys(credits)
  .filter((id) => credits[id]?.author && credits[id]?.licence && credits[id]?.source && fs.existsSync(path.join(photoDir, `${id}.jpg`)))
  .sort();
if (!withPhoto.length) fail(2, 'no catalogue plant has a photo');
const plantId = withPhoto.includes('tulsi') ? 'tulsi' : withPhoto[0];

// Serve a scratch copy, so the worker's VERSION can be changed without touching dist/.
const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'mal-e-offline-'));
fs.cpSync(dir, copy, { recursive: true });
const log = [];
const served = (url) => {
  try {
    const p = path.join(copy, decodeURIComponent(new URL(url, 'http://x').pathname).replace(/^\//, ''));
    return fs.statSync(p).isFile() ? fs.statSync(p).size : fs.statSync(path.join(copy, 'index.html')).size;
  } catch {
    return 0;
  }
};

let release = () => {};
try {
  release = await heavyLock({ skip: args.includes('--no-lock') });
} catch (e) {
  fs.rmSync(copy, { recursive: true, force: true });
  fail(e.code === 'LOCK_BUSY' ? 75 : 1, e.message);
}

const server = createServer({
  dir: copy,
  log: (code, method, url) => log.push({ code, method, url, bytes: code === 200 && method === 'GET' ? served(url) : 0 }),
});
const port = await listen(server, 0);
const base = `http://127.0.0.1:${port}`;
let browser;
let code = 1;
try {
  browser = await launch('chromium');
  const context = await browser.newContext(contextOptions('android', { engine: 'chromium' }));
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e)));

  // 2. The first visit.
  await page.goto(`${base}/?demo=1`, { waitUntil: 'load' });
  await page.getByTestId('screen-today').waitFor({ state: 'visible', timeout: 15000 });
  console.log('offline: online, screen-today shows');

  await page.waitForFunction(() => !!navigator.serviceWorker && navigator.serviceWorker.controller !== null, null, { timeout: 20000 });
  console.log('offline: the service worker controls the page');

  const missing = await page.waitForFunction(
    async (urls) => {
      const left = [];
      for (const u of urls) if (!(await caches.match(u))) left.push(u);
      return left.length === 0 ? true : false;
    },
    precache,
    { timeout: 30000, polling: 250 },
  ).then(
    () => [],
    async () => page.evaluate(async (urls) => {
      const left = [];
      for (const u of urls) if (!(await caches.match(u))) left.push(u);
      return left;
    }, precache),
  );
  if (missing.length) throw new Error(`${missing.length} of ${precache.length} precache files never reached the cache, first: ${missing[0]}`);
  console.log(`offline: all ${precache.length} precache files are cached (${assets.length} from dist/assets/)`);
  const firstBytes = log.reduce((n, r) => n + r.bytes, 0);
  const firstPhotos = log.filter((r) => r.code === 200 && /\.jpe?g$/i.test(r.url)).length;
  console.log(`offline: the first visit was served ${log.length} requests, ${(firstBytes / 1e6).toFixed(2)} MB before compression, ${firstPhotos} of them photos`);

  // 3. A plant page whose photo is shown online.
  await page.goto(`${base}/plants/${plantId}?demo=1`, { waitUntil: 'load' });
  await page.getByTestId('screen-plant').waitFor({ state: 'visible', timeout: 15000 });
  const photo = page.getByTestId('plant-photo').first();
  await photo.waitFor({ state: 'attached', timeout: 10000 });
  await photo.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => {
    const img = document.querySelector('[data-testid="plant-photo"]');
    return !!img && img.complete && img.naturalWidth > 0;
  }, null, { timeout: 15000 });
  const photoPath = await photo.evaluate((img) => new URL(img.currentSrc || img.src).pathname);
  await page.waitForFunction(async (p) => !!(await (await caches.open('vibe-photos')).match(p)), photoPath, { timeout: 10000, polling: 250 })
    .catch(() => { throw new Error(`the photo ${photoPath} never reached the photo cache`); });
  console.log(`offline: the ${plantId} photo shows online and is in the photo cache (${photoPath})`);

  // 4. Offline: the plant page with its photo, then Today.
  const photoShowsOffline = async (when) => {
    await page.getByTestId('screen-plant').waitFor({ state: 'visible', timeout: 15000 });
    const img = page.getByTestId('plant-photo').first();
    await img.waitFor({ state: 'attached', timeout: 10000 });
    await img.scrollIntoViewIfNeeded();
    await page.waitForFunction(() => {
      const el = document.querySelector('[data-testid="plant-photo"]');
      return !!el && el.complete && el.naturalWidth > 0;
    }, null, { timeout: 15000 }).catch(() => { throw new Error(`the ${plantId} photo does not show offline ${when}`); });
  };
  await context.setOffline(true);
  await page.reload({ waitUntil: 'load', timeout: 20000 });
  await photoShowsOffline('after one visit');
  console.log('offline: the plant page shows its photo after an offline reload');
  await page.goto(`${base}/?demo=1`, { waitUntil: 'load', timeout: 20000 });
  await page.getByTestId('screen-today').waitFor({ state: 'visible', timeout: 15000 });
  await page.getByTestId('demo-label').waitFor({ state: 'visible', timeout: 5000 });
  if (errors.length) throw new Error(`page error offline: ${errors[0].split('\n')[0]}`);
  console.log('offline: screen-today shows offline');

  // 5. An update with the same hashed files: the install requests no /assets/ file.
  await context.setOffline(false);
  // A tap marks the page as in use, so the new worker waits instead of reloading the page.
  await page.evaluate(() => document.dispatchEvent(new Event('pointerdown')));
  const swCopy = path.join(copy, 'sw.js');
  fs.writeFileSync(swCopy, fs.readFileSync(swCopy, 'utf8').replace(/const VERSION = '[^']*';/, `const VERSION = '${NEXT_VERSION}';`));
  log.length = 0;
  await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); });
  await page.waitForFunction(async () => {
    const r = await navigator.serviceWorker.getRegistration();
    return !!(r && r.waiting && r.waiting.state === 'installed');
  }, null, { timeout: 30000, polling: 250 }).catch(() => { throw new Error('the new worker never finished installing'); });
  const assetHits = log.filter((r) => decodeURIComponent(new URL(r.url, 'http://x').pathname).startsWith('/assets/'));
  console.log(`offline: the update's install made ${log.length} requests: ${[...new Set(log.map((r) => r.url))].join(', ')}`);
  if (assetHits.length) throw new Error(`the update requested ${assetHits.length} /assets/ files it already held, first: ${assetHits[0].url}`);
  console.log('offline: the update requested no /assets/ file');

  // The new worker takes over; what was cached before still opens offline.
  await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); r.waiting?.postMessage({ type: 'vibe-sw-skip-waiting' }); });
  // window.vibeSW.version() (register-sw.js) asks the worker that controls the page.
  await page.waitForFunction(async (v) => !!window.vibeSW && (await window.vibeSW.version()) === v, NEXT_VERSION, { timeout: 20000, polling: 500 })
    .catch(() => { throw new Error('the new worker never took over'); });
  log.length = 0;
  await context.setOffline(true);
  await page.goto(`${base}/plants/${plantId}?demo=1`, { waitUntil: 'load', timeout: 20000 });
  await photoShowsOffline('after the update');
  if (errors.length) throw new Error(`page error offline: ${errors[0].split('\n')[0]}`);
  console.log('offline: PASS, the plant page and its photo open offline after the update');
  code = 0;
} catch (e) {
  console.error(`offline: FAIL ${String(e.message || e).split('\n')[0]}`);
  code = 1;
} finally {
  await browser?.close().catch(() => {});
  server.close();
  release();
  fs.rmSync(copy, { recursive: true, force: true });
}
process.exit(code);
