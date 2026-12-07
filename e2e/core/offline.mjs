#!/usr/bin/env node
// offline.mjs: the app opens offline after one visit (s01's precache of every built asset).
//
//   node e2e/core/offline.mjs [--dir dist] [--no-lock]
//
// Serves dist with the kit's server, opens /?demo=1 in Chromium, waits until the service worker
// controls the page and its caches hold every file on dist/sw.js's precache list, then sets the
// context offline, reloads, and expects `screen-today` with the "Demo data" label. Uses the
// Playwright the kit's tools use (tools/lib/pw.mjs). Exit 0 on a pass, 1 on a fail, 2 for bad setup,
// 75 when the heavy-job lock stays busy.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { contextOptions, findPlaywright, heavyLock, launch } from '../../tools/lib/pw.mjs';
import { createServer, listen } from '../../tools/serve.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const dir = path.resolve(flag('--dir') ?? path.join(here, '../../dist'));
const swFile = path.join(dir, 'sw.js');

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

// The precache list, read from the built worker: '/', the icons and every file in dist/assets/.
const sw = fs.readFileSync(swFile, 'utf8');
const listMatch = sw.match(/const PRECACHE = \[([\s\S]*?)\];/);
if (!listMatch) fail(2, 'PRECACHE list not found in dist/sw.js');
const precache = [...listMatch[1].matchAll(/'([^']+)'|"([^"]+)"/g)]
  .map((m) => m[1] ?? m[2])
  .filter((u) => u === '/' || fs.existsSync(path.join(dir, u.replace(/^\//, '').split('?')[0])));
const assets = precache.filter((u) => u.startsWith('/assets/'));
if (!assets.length) fail(1, 'the precache list holds no file from dist/assets/ (postbuild did not run?)');

let release = () => {};
try {
  release = await heavyLock({ skip: args.includes('--no-lock') });
} catch (e) {
  fail(e.code === 'LOCK_BUSY' ? 75 : 1, e.message);
}

const server = createServer({ dir });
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

  await context.setOffline(true);
  await page.reload({ waitUntil: 'load', timeout: 20000 });
  await page.getByTestId('screen-today').waitFor({ state: 'visible', timeout: 15000 });
  await page.getByTestId('demo-label').waitFor({ state: 'visible', timeout: 5000 });
  if (errors.length) throw new Error(`page error offline: ${errors[0].split('\n')[0]}`);
  console.log('offline: PASS, screen-today shows after an offline reload');
  code = 0;
} catch (e) {
  console.error(`offline: FAIL ${String(e.message || e).split('\n')[0]}`);
  code = 1;
} finally {
  await browser?.close().catch(() => {});
  server.close();
  release();
}
process.exit(code);
