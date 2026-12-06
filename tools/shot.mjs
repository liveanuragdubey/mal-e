#!/usr/bin/env node
// shot.mjs: screenshots at real phone sizes, layout checks, console and network capture.
//
//   node tools/shot.mjs --dir dist --check                         iPhone in WebKit, light
//   node tools/shot.mjs --dir dist --device phones --engine both --dark --light --check --net
//   node tools/shot.mjs --url https://my-app.vercel.app --device all --path /,/settings
//   node tools/shot.mjs --dir dist --tap "text=Add" --fill "#name=Milk" --wait 300 --full
//
// Writes PNGs, report.json and summary.txt into --out, prints the summary (or JSON with --json).
// Exit 0 when every run is clean; 1 when a page fails to load, throws, logs a console error,
// has a layout fault under --check, or (with --local-only) makes a request that leaves the machine;
// 2 for bad arguments or no Playwright; 75 when the heavy-job lock stays busy.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  parseArgs, findPlaywright, DEVICES, resolveDevices, resolveEngines, contextOptions, launch,
  instrument, heavyLock, slug, defaultOutDir,
} from './lib/pw.mjs';
import { emulateSafeArea, checkLayout, drawFaults, clearFaults } from './lib/layout.mjs';
import { createServer, listen } from './serve.mjs';

const HELP = `shot.mjs: phone screenshots with layout, console and network checks.

  node tools/shot.mjs (--url <link> | --dir <folder>) [options]

Target
  --url <link>        a running or deployed app
  --dir <folder>      a built folder; shot.mjs serves it itself (single-page-app fallback)
  --path /a,/b        paths to open (default /)
Devices
  --device <name>     iphone (390x844 @3x), android (360x640 @3x), landscape (844x390 @3x),
                      desktop (1440x900), phones (iphone,android), all; comma lists work (default iphone)
  --engine <name>     auto (WebKit for iPhone, Chromium for Android and desktop), chromium, webkit, both
  --dark, --light     colour scheme; give both for both (default light)
Steps before the shot, run in the order given (repeatable)
  --tap <selector>    a real tap (click on desktop); Playwright selectors: css, text=Save, role=button[name="Save"]
  --fill <sel>=<text> type into a field
  --press <key>       a key, such as Enter
  --wait <ms|sel>     wait some milliseconds, or for a selector to show
  --eval <js>         run JavaScript in the page
Checks and output
  --check             run the layout checker; faults fail the run (see README for the list)
  --tap-min <px>      smallest tap target for --check (default 44)
  --net               record every request in the report (requests leaving the machine are always listed)
  --block-external    abort requests that leave the machine (still listed)
  --local-only        fail when any request leaves the machine
  --clock <ISO time>  start the page's clock at this time, such as 2026-11-30T08:00:00+05:30
  --full              full-page pictures
  --selector <sel>    picture of one element (the first match) in place of the page; a miss fails the run
  --settle <ms>       wait after load and steps, before the picture (default 400)
  --no-sw             block service workers
  --out <folder>      where pictures and report.json go (default .vibe/shots/<time> or shots/<time>)
  --json              print report.json instead of the summary
  --no-lock           skip the heavy-job lock (only when something else already holds it for you)
  --headed            show the browser window`;

const a = (() => {
  try {
    return parseArgs(process.argv.slice(2), {
      bool: ['check', 'net', 'dark', 'light', 'full', 'json', 'headed', 'help', 'block-external', 'local-only', 'no-sw', 'no-lock'],
      steps: ['tap', 'fill', 'press', 'wait', 'eval'],
    });
  } catch (e) { console.error(`shot.mjs: ${e.message}`); process.exit(2); }
})();
if (a.help || a._.includes('-h')) { console.log(HELP); process.exit(0); }

const target = a.url || a.dir || a._[0];
if (!target) { console.error('shot.mjs: give --url <link> or --dir <folder> (see --help)'); process.exit(2); }
const isUrl = !!a.url || /^https?:\/\//.test(target);
let devices;
try { devices = resolveDevices(a.device || 'iphone'); } catch (e) { console.error(`shot.mjs: ${e.message}`); process.exit(2); }
const schemes = [a.dark && 'dark', a.light && 'light'].filter(Boolean);
if (!schemes.length) schemes.push('light');
const paths = String(a.path || '/').split(',').map((p) => p.trim()).filter(Boolean).map((p) => (p.startsWith('/') ? p : `/${p}`));
const outDir = path.resolve(a.out || defaultOutDir('shots'));
const settle = Number(a.settle ?? 400);
const tapMin = Number(a['tap-min'] || 44);
const navTimeout = Number(a.timeout || 30000);

const combos = [];
try {
  for (const d of devices) for (const e of resolveEngines(a.engine || 'auto', d)) combos.push({ device: d, engine: e });
} catch (e) { console.error(`shot.mjs: ${e.message}`); process.exit(2); }

try { findPlaywright(); } catch (e) { console.error(`shot.mjs: ${e.message}`); process.exit(2); }

// split "selector=text" at the first "=" outside [brackets] and quotes
function splitFill(v) {
  let depth = 0; let q = null;
  for (let i = 0; i < v.length; i++) {
    const c = v[i];
    if (q) { if (c === q) q = null; continue; }
    if (c === '"' || c === "'") q = c;
    else if (c === '[' || c === '(') depth++;
    else if (c === ']' || c === ')') depth--;
    else if (c === '=' && depth === 0) return [v.slice(0, i), v.slice(i + 1)];
  }
  throw new Error(`--fill needs <selector>=<text>, got "${v}"`);
}

async function runStep(page, [kind, val], mobile) {
  const t = { timeout: 5000 };
  if (kind === 'tap') { const l = page.locator(val).first(); return mobile ? l.tap(t) : l.click(t); }
  if (kind === 'fill') { const [s, txt] = splitFill(val); return page.locator(s).first().fill(txt, t); }
  if (kind === 'press') return page.keyboard.press(val);
  if (kind === 'wait') return /^\d+$/.test(val) ? page.waitForTimeout(Number(val)) : page.locator(val).first().waitFor({ state: 'visible', ...t });
  if (kind === 'eval') return page.evaluate(`(async () => { ${val} })()`);
  return null;
}

const report = { tool: 'shot', target, startedAt: new Date().toISOString(), out: outDir, playwright: null, ok: false, runs: [] };
let server; let release = () => {};
const browsers = [];
const hard = setTimeout(() => { report.fatal = 'hard timeout (10 min)'; finish(1); }, Number(a['hard-timeout'] || 600000));

async function main() {
  report.playwright = `${findPlaywright().version} from ${findPlaywright().dir}`;
  try { release = await heavyLock({ skip: a['no-lock'] }); } catch (e) {
    console.error(`shot.mjs: ${e.message}`);
    clearTimeout(hard);
    process.exit(e.code === 'LOCK_BUSY' ? 75 : 1);
  }
  let base = target.replace(/\/+$/, '');
  if (!isUrl) {
    const dir = path.resolve(target);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`no such folder ${dir}`);
    server = createServer({ dir });
    base = `http://127.0.0.1:${await listen(server, 0)}`;
  }
  fs.mkdirSync(outDir, { recursive: true });
  const engines = [...new Set(combos.map((c) => c.engine))];
  for (const engine of engines) {
    let browser;
    try { browser = await launch(engine, { headed: a.headed }); browsers.push(browser); } catch (e) {
      report.runs.push({ engine, ok: false, fatal: `could not launch ${engine}: ${String(e.message).split('\n')[0]}` });
      continue;
    }
    for (const { device } of combos.filter((c) => c.engine === engine)) {
      for (const scheme of schemes) {
        for (const p of paths) report.runs.push(await runOne(browser, engine, device, scheme, base, p));
      }
    }
    await browser.close();
  }
}

async function runOne(browser, engine, device, scheme, base, p) {
  const d = DEVICES[device];
  const name = `${engine}-${device}-${scheme}-${slug(p)}`;
  const url = base + (p === '/' && isUrl ? '' : p);
  const run = { name, engine, device, scheme, path: p, url, ok: false };
  const t0 = Date.now();
  const context = await browser.newContext(contextOptions(device, { scheme, engine, serviceWorkers: a['no-sw'] ? 'block' : 'allow' }));
  try {
    const page = await context.newPage();
    const rec = await instrument(context, page, url, { net: a.net, blockExternal: a['block-external'] });
    if (a.clock) await context.clock.install({ time: new Date(a.clock) });
    const resp = await page.goto(url, { waitUntil: 'load', timeout: navTimeout });
    run.status = resp ? resp.status() : null;
    await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
    for (const st of a.steps) {
      try { await runStep(page, st, d.mobile); } catch (e) {
        run.stepError = `--${st[0]} ${st[1]}: ${String(e.message).split('\n')[0]}`;
        break;
      }
    }
    const sa = await emulateSafeArea(page, d.safe);
    run.safeArea = sa.cover ? (sa.applied ? `viewport-fit=cover; ${sa.rules} rules set to ${JSON.stringify(d.safe)}` : 'viewport-fit=cover') : 'not cover';
    if (settle) await page.waitForTimeout(settle);
    run.shot = path.join(outDir, `${name}.png`);
    if (a.selector) {
      // one element only; when it is missing, keep a picture of the page so the miss can be seen
      try {
        await page.locator(String(a.selector)).first().screenshot({ path: run.shot, timeout: 5000 });
      } catch (e) {
        run.selectorError = `--selector ${a.selector}: ${String(e.message).split('\n')[0]}`;
        await page.screenshot({ path: run.shot, fullPage: !!a.full });
      }
    } else {
      await page.screenshot({ path: run.shot, fullPage: !!a.full });
    }
    if (a.check) {
      const res = await checkLayout(page, { tapMin, mobile: d.mobile, safe: sa.applied ? d.safe : null });
      run.faults = res.faults;
      run.warnings = res.warnings;
      run.counts = res.counts;
      run.metrics = res.metrics;
      if (res.faults.length) {
        await drawFaults(page, res);
        run.checkShot = path.join(outDir, `${name}.check.png`);
        await page.screenshot({ path: run.checkShot, fullPage: true });
        await clearFaults(page);
      }
    }
    // a blocked request shows up as a console error in some engines; it is listed under external already
    const extUrls = new Set(rec.external.map((x) => x.url));
    const blockedNoise = (m) => a['block-external'] && (/ERR_BLOCKED_BY_CLIENT|blocked by client/i.test(m.text) ||
      [...extUrls].some((u) => (m.at || '').startsWith(u) || m.text.includes(u)));
    run.console = rec.console.filter((m) => !blockedNoise(m));
    run.pageErrors = rec.pageErrors;
    run.failedRequests = rec.failedRequests;
    run.external = rec.external;
    if (a.net) run.requests = rec.requests;
    const consoleErrors = run.console.filter((m) => m.type === 'error');
    run.ok = !run.stepError && !run.selectorError && run.status !== null && run.status < 400 && !run.pageErrors.length && !consoleErrors.length &&
      !(a.check && run.faults.length) && !(a['local-only'] && run.external.length);
  } catch (e) {
    run.fatal = String(e.message || e).split('\n')[0].slice(0, 400);
  } finally {
    await context.close().catch(() => {});
  }
  run.ms = Date.now() - t0;
  return run;
}

function summary() {
  const lines = [];
  const runs = report.runs;
  const bad = runs.filter((r) => !r.ok).length;
  lines.push(`shot: ${runs.length} run${runs.length === 1 ? '' : 's'}, ${runs.length - bad} clean, ${bad} failing. Pictures and report.json in ${outDir}`);
  if (report.fatal) lines.push(`FATAL ${report.fatal}`);
  for (const r of runs) {
    lines.push(`${r.ok ? 'ok  ' : 'FAIL'} ${r.engine} ${r.device || ''} ${r.scheme || ''} ${r.path || ''}${r.shot ? `  ${path.basename(r.shot)}` : ''}`.replace(/\s+$/, ''));
    if (r.fatal) lines.push(`     error: ${r.fatal}`);
    if (r.status >= 400) lines.push(`     HTTP ${r.status}`);
    if (r.stepError) lines.push(`     step failed: ${r.stepError}`);
    if (r.selectorError) lines.push(`     element not captured: ${r.selectorError}`);
    for (const f of r.faults || []) lines.push(`     ${f.kind.padEnd(15)} ${f.sel}${f.text ? ` "${f.text}"` : ''}: ${f.msg}`);
    for (const [k, c] of Object.entries(r.counts || {})) {
      const shown = (r.faults || []).concat(r.warnings || []).filter((f) => f.kind === k).length;
      if (c > shown && (r.faults || []).some((f) => f.kind === k)) lines.push(`     ${k.padEnd(15)} ... and ${c - shown} more`);
    }
    const ws = r.warnings || [];
    for (const w of ws.slice(0, 3)) lines.push(`     warn ${w.kind}: ${w.sel}${w.text ? ` "${w.text}"` : ''}: ${w.msg}`);
    if (ws.length > 3) lines.push(`     ... ${ws.length - 3} more warnings in report.json`);
    for (const e of r.pageErrors || []) lines.push(`     page error: ${e.split('\n')[0]}`);
    for (const m of (r.console || []).filter((x) => x.type === 'error')) lines.push(`     console error: ${m.text.split('\n')[0].slice(0, 160)}${m.at ? ` (${m.at})` : ''}`);
    for (const f of (r.failedRequests || []).slice(0, 5)) lines.push(`     failed request: ${f.url} ${f.status || f.err || ''}`);
    for (const x of (r.external || []).slice(0, 8)) lines.push(`     leaves the machine${x.blocked ? ' (blocked)' : ''}: ${x.method} ${x.url.slice(0, 120)}`);
    if ((r.external || []).length > 8) lines.push(`     ... ${r.external.length - 8} more external requests`);
    if (r.checkShot) lines.push(`     marked picture: ${path.basename(r.checkShot)}`);
  }
  return lines.join('\n');
}

let finished = false;
async function finish(code) {
  if (finished) return;
  finished = true;
  clearTimeout(hard);
  for (const b of browsers) await b.close().catch(() => {});
  if (server) server.close();
  release();
  report.finishedAt = new Date().toISOString();
  if (code === undefined) code = report.runs.length && report.runs.every((r) => r.ok) && !report.fatal ? 0 : 1;
  report.ok = code === 0;
  const text = summary();
  try {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 1));
    fs.writeFileSync(path.join(outDir, 'summary.txt'), text + '\n');
  } catch (e) { console.error(`shot.mjs: could not write the report: ${e.message}`); }
  console.log(a.json ? JSON.stringify(report, null, 1) : text);
  process.exit(code);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(() => finish()).catch((e) => { report.fatal = String(e.message || e).split('\n')[0]; finish(1); });
}
