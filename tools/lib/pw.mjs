// lib/pw.mjs: shared pieces for shot.mjs and e2e.mjs.
//
// - findPlaywright(): loads Playwright from the shared folder, so apps never install it.
//   Order: env VIBE_PW_DIR, ~/.local/share/vibe-app/node_modules, ~/.local/share/tripcanvas/node_modules.
//   VIBE_PW_DIR may point at a node_modules folder or at the folder that holds one.
// - DEVICES: phone presets (iphone 390x844@3, android 360x640@3, landscape 844x390@3, desktop 1440x900@1).
// - contextOptions(): one place for locale, time zone, colour scheme and touch.
// - heavyLock(): the machine-wide "one heavy job at a time" lock (same lock heavy.sh uses).
// - parseArgs(): small flag parser shared by the tools.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

export function playwrightCandidates() {
  const home = os.homedir();
  const out = [];
  if (process.env.VIBE_PW_DIR) {
    const d = process.env.VIBE_PW_DIR.replace(/^~(?=\/|$)/, home);
    out.push(path.join(d, 'playwright'), path.join(d, 'node_modules', 'playwright'));
  }
  out.push(path.join(home, '.local/share/vibe-app/node_modules/playwright'));
  out.push(path.join(home, '.local/share/tripcanvas/node_modules/playwright'));
  return out;
}

let cached;
export function findPlaywright() {
  if (cached) return cached;
  const tried = [];
  for (const p of playwrightCandidates()) {
    tried.push(p);
    if (!fs.existsSync(path.join(p, 'package.json'))) continue;
    try {
      const pw = require(p);
      const version = JSON.parse(fs.readFileSync(path.join(p, 'package.json'), 'utf8')).version;
      cached = { ...pw, chromium: pw.chromium, webkit: pw.webkit, devices: pw.devices, dir: p, version };
      return cached;
    } catch { /* try the next one */ }
  }
  const err = new Error('Playwright not found. Looked in:\n  ' + tried.join('\n  ') +
    '\nSet VIBE_PW_DIR to a folder holding node_modules/playwright, or create ~/.local/share/vibe-app (see tools/README.md).');
  err.code = 'NO_PLAYWRIGHT';
  throw err;
}

// Safe areas are what iOS reports as env(safe-area-inset-*) in a page with viewport-fit=cover.
// Playwright cannot emulate them, so lib/layout.mjs substitutes these numbers into the page's CSS.
export const DEVICES = {
  iphone: {
    label: 'iPhone 390x844 @3x', width: 390, height: 844, dpr: 3, mobile: true, engine: 'webkit',
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    safe: { top: 47, right: 0, bottom: 34, left: 0 },
  },
  android: {
    label: 'Android 360x640 @3x', width: 360, height: 640, dpr: 3, mobile: true, engine: 'chromium',
    ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    safe: { top: 0, right: 0, bottom: 0, left: 0 },
  },
  landscape: {
    label: 'iPhone landscape 844x390 @3x', width: 844, height: 390, dpr: 3, mobile: true, engine: 'webkit',
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    safe: { top: 0, right: 47, bottom: 21, left: 47 },
  },
  desktop: {
    label: 'Desktop 1440x900', width: 1440, height: 900, dpr: 1, mobile: false, engine: 'chromium',
    ua: null,
    safe: { top: 0, right: 0, bottom: 0, left: 0 },
  },
};

export function resolveDevices(spec = 'iphone') {
  const names = String(spec).split(',').map((s) => s.trim()).filter(Boolean);
  const out = [];
  for (const n of names) {
    if (n === 'all') { out.push(...Object.keys(DEVICES)); continue; }
    if (n === 'phones') { out.push('iphone', 'android'); continue; }
    if (!DEVICES[n]) throw new Error(`unknown device "${n}" (use ${Object.keys(DEVICES).join(', ')}, phones or all)`);
    out.push(n);
  }
  return [...new Set(out)];
}

// "auto" picks the engine the real device runs: WebKit for iPhone, Chromium for Android and desktop.
export function resolveEngines(spec, deviceName) {
  const s = String(spec || 'auto');
  if (s === 'auto') return [DEVICES[deviceName].engine];
  if (s === 'both') return ['chromium', 'webkit'];
  const list = s.split(',').map((x) => x.trim());
  for (const e of list) if (e !== 'chromium' && e !== 'webkit') throw new Error(`unknown engine "${e}" (use chromium, webkit, both or auto)`);
  return list;
}

export function contextOptions(deviceName, { scheme = 'light', locale = 'en-IN', timezoneId = 'Asia/Kolkata', engine = 'chromium', serviceWorkers = 'allow' } = {}) {
  const d = DEVICES[deviceName];
  const o = {
    viewport: { width: d.width, height: d.height },
    screen: { width: d.width, height: d.height },
    deviceScaleFactor: d.dpr,
    isMobile: d.mobile,
    hasTouch: d.mobile,
    colorScheme: scheme,
    locale,
    timezoneId,
    serviceWorkers,
  };
  if (d.ua) o.userAgent = d.ua;
  // Chromium's mobile emulation and WebKit both accept isMobile; keep it for both.
  void engine;
  return o;
}

export async function launch(engine, { headed = false } = {}) {
  const pw = findPlaywright();
  const type = pw[engine];
  if (!type) throw new Error(`engine ${engine} not available in Playwright at ${pw.dir}`);
  return type.launch({ headless: !headed });
}

// Hosts that never leave this machine.
export function isLoopback(host) {
  const h = String(host).replace(/^\[|\]$/g, '').toLowerCase();
  return h === 'localhost' || h.endsWith('.localhost') || h === '::1' || /^127\./.test(h) || h === '0.0.0.0';
}

// A request "leaves" when it goes to a host that is neither loopback nor the target's own host.
export function makeExternalTest(targetUrl) {
  let targetHost = null;
  try { const u = new URL(targetUrl); if (!isLoopback(u.hostname)) targetHost = u.host; } catch { /* local */ }
  return (url) => {
    let u;
    try { u = new URL(url); } catch { return false; }
    if (u.protocol === 'data:' || u.protocol === 'blob:' || u.protocol === 'about:' || u.protocol === 'file:') return false;
    if (isLoopback(u.hostname)) return false;
    if (targetHost && u.host === targetHost) return false;
    return true;
  };
}

// Wire console, page errors, failed requests and the network log onto a page.
// opts.blockExternal aborts requests that would leave the machine (they are still recorded).
export async function instrument(context, page, targetUrl, { net = false, blockExternal = false } = {}) {
  const rec = { console: [], pageErrors: [], failedRequests: [], external: [], requests: [] };
  const isExternal = makeExternalTest(targetUrl);
  page.on('console', (m) => {
    const type = m.type();
    if (type === 'error' || type === 'warning') {
      if (rec.console.length < 200) {
        const loc = m.location ? m.location() : null;
        rec.console.push({ type, text: m.text().slice(0, 600), at: loc && loc.url ? `${shortUrl(loc.url)}:${loc.lineNumber}` : undefined });
      }
    }
  });
  page.on('pageerror', (e) => rec.pageErrors.push(String(e && e.stack ? e.stack : e).split('\n').slice(0, 4).join('\n').slice(0, 800)));
  page.on('requestfailed', (r) => {
    const f = r.failure();
    const err = f && f.errorText;
    if (blockExternal && isExternal(r.url())) return; // our own abort, already recorded
    rec.failedRequests.push({ url: shortUrl(r.url()), err });
  });
  page.on('response', (r) => {
    if (r.status() >= 400) rec.failedRequests.push({ url: shortUrl(r.url()), status: r.status() });
  });
  page.on('request', (r) => {
    const url = r.url();
    const ext = isExternal(url);
    if (ext && rec.external.length < 200) rec.external.push({ method: r.method(), url: url.slice(0, 300), type: r.resourceType(), blocked: !!blockExternal });
    if (net && rec.requests.length < 2000) rec.requests.push({ method: r.method(), url: url.slice(0, 300), type: r.resourceType(), external: ext });
  });
  if (blockExternal) {
    await context.route('**/*', (route) => {
      if (isExternal(route.request().url())) return route.abort('blockedbyclient');
      return route.continue();
    });
  }
  return rec;
}

export function shortUrl(u) {
  try {
    const x = new URL(u);
    if (isLoopback(x.hostname)) return x.pathname + x.search;
    return u.slice(0, 300);
  } catch { return String(u).slice(0, 300); }
}

// ---- the heavy-job lock ---------------------------------------------------
// Same lock as heavy.sh: a directory holding a "pid" file. A lock whose pid is dead is stale.
// A lock without a pid file (made by a bare `mkdir`) counts as held until it is older than staleSec.
// Under heavy.sh (VIBE_HEAVY_HELD=1) the lock is already ours, so this does nothing.
export function lockPath() {
  return (process.env.VIBE_HEAVY_LOCK || path.join(os.homedir(), '.claude/vibe-app/heavy.lock')).replace(/^~(?=\/|$)/, os.homedir());
}

export async function heavyLock({ waitSec = Number(process.env.VIBE_HEAVY_WAIT || 180), staleSec = Number(process.env.VIBE_HEAVY_STALE || 1800), quiet = false, skip = false } = {}) {
  if (skip || process.env.VIBE_HEAVY_HELD === '1') return () => {};
  const lock = lockPath();
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const t0 = Date.now();
  let told = false;
  for (;;) {
    try {
      fs.mkdirSync(lock);
      fs.writeFileSync(path.join(lock, 'pid'), String(process.pid));
      fs.writeFileSync(path.join(lock, 'cmd'), process.argv.slice(1).join(' ').slice(0, 300));
      break;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (isStale(lock, staleSec)) { clearStale(lock, staleSec); continue; }
      if ((Date.now() - t0) / 1000 > waitSec) {
        const err = new Error(`heavy-job lock busy for ${waitSec}s (${lock}, held by ${holder(lock)}). Try again later, or remove it if nothing heavy is running.`);
        err.code = 'LOCK_BUSY';
        throw err;
      }
      if (!told && !quiet) { process.stderr.write(`waiting for the heavy-job lock (held by ${holder(lock)})...\n`); told = true; }
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    try {
      if (fs.readFileSync(path.join(lock, 'pid'), 'utf8').trim() === String(process.pid)) fs.rmSync(lock, { recursive: true, force: true });
    } catch { /* gone already */ }
  };
  process.on('exit', release);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(sig, () => { release(); process.exit(128 + (sig === 'SIGINT' ? 2 : sig === 'SIGTERM' ? 15 : 1)); });
  return release;
}

// Clear a stale lock atomically (same scheme as heavy.sh): take <lock>.takeover, look again, and
// remove the lock only if it is still the same stale one. Never removes a lock another waiter has
// just taken after reading the same dead pid.
function clearStale(lock, staleSec) {
  const take = lock + '.takeover';
  let seen = null;
  try { seen = fs.readFileSync(path.join(lock, 'pid'), 'utf8').trim(); } catch { /* no pid file */ }
  try { fs.mkdirSync(take); } catch {
    try { if ((Date.now() - fs.statSync(take).mtimeMs) / 1000 > 60) fs.rmdirSync(take); } catch { /* gone */ }
    return false;
  }
  try {
    let now = null;
    try { now = fs.readFileSync(path.join(lock, 'pid'), 'utf8').trim(); } catch { /* no pid file */ }
    if (now === seen && fs.existsSync(lock) && isStale(lock, staleSec)) { fs.rmSync(lock, { recursive: true, force: true }); return true; }
    return false;
  } finally { try { fs.rmdirSync(take); } catch { /* gone */ } }
}

function isStale(lock, staleSec) {
  try {
    const pid = Number(fs.readFileSync(path.join(lock, 'pid'), 'utf8').trim());
    if (!pid) return false;
    try { process.kill(pid, 0); return false; } catch (e) { return e.code === 'ESRCH'; }
  } catch {
    try { return (Date.now() - fs.statSync(lock).mtimeMs) / 1000 > staleSec; } catch { return false; }
  }
}

function holder(lock) {
  try {
    const pid = fs.readFileSync(path.join(lock, 'pid'), 'utf8').trim();
    let cmd = '';
    try { cmd = fs.readFileSync(path.join(lock, 'cmd'), 'utf8').trim(); } catch { /* none */ }
    return `pid ${pid}${cmd ? ` "${cmd.slice(0, 80)}"` : ''}`;
  } catch { return 'another session (no pid file)'; }
}

// ---- args -------------------------------------------------------------------
// parseArgs(argv, { repeat: ['tap'], bool: ['full'] }) -> { _: [positional], name: value, ... }
// Repeatable options keep their order in opts.steps as [name, value] pairs.
export function parseArgs(argv, { bool = [], steps = [] } = {}) {
  const out = { _: [], steps: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { out._.push(a); continue; }
    let key = a.slice(2);
    let val;
    const eq = key.indexOf('=');
    if (eq > 0) { val = key.slice(eq + 1); key = key.slice(0, eq); }
    if (bool.includes(key)) { out[key] = val === undefined ? true : !/^(0|false|no)$/i.test(val); continue; }
    if (val === undefined) {
      if (i + 1 >= argv.length) throw new Error(`--${key} needs a value`);
      val = argv[++i];
    }
    if (steps.includes(key)) { out.steps.push([key, val]); continue; }
    out[key] = val;
  }
  return out;
}

export function slug(s) {
  return String(s).replace(/^https?:\/\/[^/]+/, '').replace(/[^a-z0-9]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'home';
}

export function defaultOutDir(sub = 'shots') {
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const base = fs.existsSync(path.join(process.cwd(), '.vibe')) ? path.join(process.cwd(), '.vibe', sub) : path.join(process.cwd(), sub);
  return path.join(base, stamp);
}

// "90s", "3h5m", "500", "1d" -> milliseconds
export function parseDuration(s) {
  if (typeof s === 'number') return s;
  const str = String(s).trim().replace(/^\+/, '');
  if (/^\d+$/.test(str)) return Number(str);
  let ms = 0;
  const re = /(\d+(?:\.\d+)?)\s*(ms|d|h|m|s)/g;
  let m;
  let matched = '';
  while ((m = re.exec(str))) { matched += m[0]; ms += Number(m[1]) * { ms: 1, s: 1000, m: 60000, h: 3600000, d: 86400000 }[m[2]]; }
  if (!matched || matched.replace(/\s/g, '') !== str.replace(/\s/g, '')) throw new Error(`cannot read duration "${s}" (use forms like 90s, 3h5m, 1d)`);
  return ms;
}
