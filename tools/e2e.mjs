#!/usr/bin/env node
// e2e.mjs: run a user journey on a phone-sized page with real taps.
//
//   node tools/e2e.mjs e2e/main.json                       iPhone size in WebKit (the journey can say otherwise)
//   node tools/e2e.mjs e2e/main.json --dir dist --engine both
//   node tools/e2e.mjs e2e/*.json --url http://127.0.0.1:5173 --json
//
// A journey is a JSON file, or a .mjs file whose default export is the same object:
//   {
//     "name": "add-an-item",
//     "dir": "../dist",               or "url": "http://127.0.0.1:5173"   (--dir / --url override; dir is relative to the file)
//     "device": "iphone",             iphone | android | landscape | desktop
//     "engine": "auto",               auto (WebKit for iPhone) | chromium | webkit | both
//     "scheme": "light",              light | dark
//     "clock": "2026-11-30T09:00:00+05:30",   the page's clock starts here (Playwright clock)
//     "blockExternal": true,          abort requests that leave the machine (still listed)
//     "localOnly": false,             fail when any request leaves the machine
//     "allowConsoleErrors": false,    console errors fail the journey unless this is true
//     "timeout": 5000,                per step, milliseconds
//     "steps": [
//       { "goto": "/" },
//       { "tap": "role=button[name=\"Add\"]" },        a real tap (click on desktop); Playwright selectors
//       { "fill": "#item", "text": "Milk" },
//       { "press": "Enter" },
//       { "expect": "Milk", "in": "#list" },           text shows (optionally inside a selector)
//       { "expectNot": "Error" },                      text does not show
//       { "expectSelector": "#list li", "count": 1 },  a selector shows (optionally an exact count)
//       { "expectUrl": "/about" },                     the path (or full URL) matches
//       { "noConsoleErrors": true },                   no console error or page error so far
//       { "shot": "item-added", "check": true },       a picture; "check" also runs the layout checker
//       { "clock": "+3h5m" }  or  { "clock": "2026-12-01T08:00:00+05:30" },   jump the clock
//       { "wait": 500 }  or  { "wait": "#toast" },
//       { "reload": true },
//       { "eval": "localStorage.setItem('k', '1')" }
//     ]
//   }
// Any step can carry "note" (shown in the summary) and "timeout".
//
// Exit 0 when every journey passes, 1 when one fails (with the failing step, a readable reason and a
// picture of the screen at that moment), 2 for bad arguments, 75 when the heavy-job lock stays busy.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  parseArgs, findPlaywright, DEVICES, resolveEngines, contextOptions, launch, instrument, heavyLock,
  slug, defaultOutDir, parseDuration,
} from './lib/pw.mjs';
import { emulateSafeArea, checkLayout, drawFaults, clearFaults } from './lib/layout.mjs';
import { createServer, listen } from './serve.mjs';

const HELP = `e2e.mjs: run a journey (JSON or .mjs) on a phone-sized page with real taps.

  node tools/e2e.mjs <journey.json> [more journeys] [options]

  --url <link> | --dir <folder>   what to test (overrides the journey's own url or dir)
  --device <name>                 iphone, android, landscape, desktop (overrides the journey)
  --engine <name>                 auto, chromium, webkit, both (overrides the journey)
  --dark | --light                colour scheme (overrides the journey)
  --block-external                abort requests that leave the machine
  --local-only                    fail when a request leaves the machine
  --out <folder>                  pictures, report.json, summary.txt (default .vibe/e2e/<time> or e2e/<time>)
  --json                          print report.json instead of the summary
  --no-lock                       skip the heavy-job lock (only under something that holds it)
  --headed                        show the browser

Step types: goto, tap, fill+text, press, expect(+in), expectNot, expectSelector(+count), expectUrl,
noConsoleErrors, shot(+check), clock, wait, reload, eval. See the top of this file for the format.`;

const a = (() => {
  try {
    return parseArgs(process.argv.slice(2), { bool: ['json', 'headed', 'help', 'block-external', 'local-only', 'no-lock', 'dark', 'light'] });
  } catch (e) { console.error(`e2e.mjs: ${e.message}`); process.exit(2); }
})();
if (a.help || a._.includes('-h')) { console.log(HELP); process.exit(0); }
if (!a._.length) { console.error('e2e.mjs: give a journey file (see --help)'); process.exit(2); }
try { findPlaywright(); } catch (e) { console.error(`e2e.mjs: ${e.message}`); process.exit(2); }

const outDir = path.resolve(a.out || defaultOutDir('e2e'));
const report = { tool: 'e2e', startedAt: new Date().toISOString(), out: outDir, ok: false, journeys: [] };
const browsers = new Map();
const servers = new Map();
let release = () => {};

async function loadJourney(file) {
  const abs = path.resolve(file);
  if (!fs.existsSync(abs)) throw new Error(`no such journey file ${abs}`);
  let j;
  if (/\.(mjs|js)$/.test(abs)) j = (await import(pathToFileURL(abs).href)).default;
  else {
    try { j = JSON.parse(fs.readFileSync(abs, 'utf8')); } catch (e) { throw new Error(`${path.basename(abs)} is not valid JSON: ${e.message}`); }
  }
  if (Array.isArray(j)) j = { steps: j };
  if (!j || !Array.isArray(j.steps) || !j.steps.length) throw new Error(`${path.basename(abs)} has no "steps" list`);
  j.name = j.name || path.basename(abs).replace(/\.[^.]+$/, '');
  j.file = abs;
  return j;
}

async function baseFor(j) {
  if (a.url) return a.url.replace(/\/+$/, '');
  const dir = a.dir ? path.resolve(a.dir) : j.dir ? path.resolve(path.dirname(j.file), j.dir) : null;
  if (!dir) {
    if (j.url) return j.url.replace(/\/+$/, '');
    throw new Error('the journey has no "url" or "dir"; pass --url or --dir');
  }
  if (!fs.existsSync(dir)) throw new Error(`no such folder ${dir}`);
  if (!servers.has(dir)) {
    const s = createServer({ dir });
    const port = await listen(s, 0);
    servers.set(dir, { s, base: `http://127.0.0.1:${port}` });
  }
  return servers.get(dir).base;
}

function describe(step) {
  const k = Object.keys(step).find((x) => !['note', 'timeout', 'text', 'in', 'count', 'check'].includes(x)) || '?';
  let d = `${k}${step[k] === true ? '' : ` ${JSON.stringify(step[k])}`}`;
  if (k === 'fill') d += ` with ${JSON.stringify(step.text ?? '')}`;
  if (step.in) d += ` in ${step.in}`;
  if (step.count !== undefined) d += ` x${step.count}`;
  return step.note ? `${d} (${step.note})` : d;
}

async function visibleText(page) {
  try { return (await page.evaluate(() => document.body ? document.body.innerText : '')).replace(/\s+/g, ' ').trim().slice(0, 240); } catch { return ''; }
}

class StepFail extends Error {}

async function runStep(ctx, step) {
  const { page, j, base, d, rec } = ctx;
  const timeout = Number(step.timeout || j.timeout || 5000);
  const secs = `${timeout / 1000} s`;
  const scope = (s) => (s ? page.locator(s).first() : page);
  if ('goto' in step) {
    const resp = await page.goto(/^https?:/.test(step.goto) ? step.goto : base + step.goto, { waitUntil: 'load', timeout: Math.max(timeout, 30000) });
    if (resp && resp.status() >= 400) throw new StepFail(`the page answered HTTP ${resp.status()}`);
    await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
    ctx.sa = await emulateSafeArea(page, d.safe);
    return;
  }
  if ('tap' in step || 'click' in step) {
    const l = page.locator(step.tap || step.click).first();
    if (d.mobile && 'tap' in step) await l.tap({ timeout }); else await l.click({ timeout });
    return;
  }
  if ('fill' in step) { await page.locator(step.fill).first().fill(String(step.text ?? ''), { timeout }); return; }
  if ('press' in step) { await page.keyboard.press(step.press); return; }
  if ('expect' in step) {
    const where = scope(step.in);
    try {
      await where.getByText(String(step.expect)).first().waitFor({ state: 'visible', timeout });
    } catch {
      const shown = step.in ? await page.locator(step.in).first().innerText({ timeout: 500 }).catch(() => '(not found)') : await visibleText(page);
      throw new StepFail(`expected to see "${step.expect}"${step.in ? ` in ${step.in}` : ''} within ${secs}. ${step.in ? `${step.in} shows` : 'The page shows'}: "${String(shown).replace(/\s+/g, ' ').trim().slice(0, 240)}"`);
    }
    return;
  }
  if ('expectNot' in step) {
    const n = await scope(step.in).getByText(String(step.expectNot)).count();
    if (n) {
      const vis = await scope(step.in).getByText(String(step.expectNot)).first().isVisible().catch(() => false);
      if (vis) throw new StepFail(`"${step.expectNot}" is on the screen and should not be`);
    }
    return;
  }
  if ('expectSelector' in step) {
    const l = page.locator(step.expectSelector);
    try { await l.first().waitFor({ state: 'visible', timeout }); } catch {
      throw new StepFail(`nothing matching ${step.expectSelector} showed within ${secs}`);
    }
    if (step.count !== undefined) {
      const deadline = Date.now() + timeout;
      let n = await l.count();
      while (n !== step.count && Date.now() < deadline) { await page.waitForTimeout(100); n = await l.count(); }
      if (n !== step.count) throw new StepFail(`expected ${step.count} of ${step.expectSelector}, found ${n}`);
    }
    return;
  }
  if ('expectUrl' in step) {
    const want = String(step.expectUrl);
    const match = () => { const u = new URL(page.url()); return want.startsWith('http') ? page.url() === want : u.pathname + u.search + u.hash === want || u.pathname === want; };
    const deadline = Date.now() + timeout;
    while (!match() && Date.now() < deadline) await page.waitForTimeout(100);
    if (!match()) throw new StepFail(`expected the address ${want}, it is ${page.url().replace(base, '')}`);
    return;
  }
  if ('noConsoleErrors' in step) {
    const errs = rec.console.filter((m) => m.type === 'error').map((m) => m.text).concat(rec.pageErrors);
    if (errs.length) throw new StepFail(`${errs.length} console or page error(s), first: ${errs[0].split('\n')[0].slice(0, 200)}`);
    return;
  }
  if ('shot' in step) {
    const file = path.join(outDir, `${ctx.prefix}-${String(++ctx.shotN).padStart(2, '0')}-${slug(step.shot)}.png`);
    await page.screenshot({ path: file, fullPage: !!step.full });
    ctx.run.shots.push(file);
    if (step.check) {
      const res = await checkLayout(page, { tapMin: Number(step.tapMin || 44), mobile: d.mobile, safe: ctx.sa && ctx.sa.applied ? d.safe : null });
      ctx.run.warnings.push(...res.warnings.map((w) => ({ ...w, at: step.shot })));
      if (res.faults.length) {
        ctx.run.faults.push(...res.faults.map((f) => ({ ...f, at: step.shot })));
        await drawFaults(page, res);
        const marked = file.replace(/\.png$/, '.check.png');
        await page.screenshot({ path: marked, fullPage: true });
        await clearFaults(page);
        ctx.run.shots.push(marked);
        throw new StepFail(`layout check found ${res.faults.length} fault(s): ` + res.faults.slice(0, 3).map((f) => `${f.kind} ${f.sel}${f.text ? ` "${f.text}"` : ''}`).join('; '));
      }
    }
    return;
  }
  if ('clock' in step) {
    const v = String(step.clock);
    if (/^\+/.test(v) || /^\d+(ms|s|m|h|d)/.test(v)) await page.clock.fastForward(parseDuration(v));
    else await page.clock.setSystemTime(new Date(v));
    await page.waitForTimeout(1100); // let a once-a-second interval paint
    return;
  }
  if ('wait' in step) {
    if (typeof step.wait === 'number' || /^\d+$/.test(step.wait)) await page.waitForTimeout(Number(step.wait));
    else try { await page.locator(step.wait).first().waitFor({ state: 'visible', timeout }); } catch { throw new StepFail(`${step.wait} did not show within ${secs}`); }
    return;
  }
  if ('reload' in step) {
    await page.reload({ waitUntil: 'load' });
    await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
    ctx.sa = await emulateSafeArea(page, d.safe);
    return;
  }
  if ('eval' in step) { await page.evaluate(`(async () => { ${step.eval} })()`); return; }
  throw new StepFail(`unknown step ${JSON.stringify(step).slice(0, 80)} (see --help)`);
}

async function runJourney(j, engine, deviceName, base) {
  const d = DEVICES[deviceName];
  const scheme = a.dark ? 'dark' : a.light ? 'light' : j.scheme || 'light';
  const blockExternal = a['block-external'] || !!j.blockExternal;
  const localOnly = a['local-only'] || !!j.localOnly;
  const run = { journey: j.name, file: j.file, engine, device: deviceName, scheme, base, ok: false, steps: [], shots: [], faults: [], warnings: [] };
  const t0 = Date.now();
  if (!browsers.has(engine)) browsers.set(engine, await launch(engine, { headed: a.headed }));
  const context = await browsers.get(engine).newContext(contextOptions(deviceName, { scheme, engine }));
  const page = await context.newPage();
  const rec = await instrument(context, page, base, { blockExternal });
  if (j.clock) await context.clock.install({ time: new Date(j.clock) });
  const ctx = { page, j, base, d, rec, run, shotN: 0, prefix: `${slug(j.name)}-${engine}-${deviceName}` };
  let i = 0;
  try {
    for (i = 0; i < j.steps.length; i++) {
      const step = j.steps[i];
      const s0 = Date.now();
      await runStep(ctx, step);
      run.steps.push({ n: i + 1, step: describe(step), ok: true, ms: Date.now() - s0 });
    }
    const errs = rec.console.filter((m) => m.type === 'error');
    if (!j.allowConsoleErrors && (errs.length || rec.pageErrors.length)) {
      run.failure = { step: 'end', reason: `console or page errors during the journey: ${(errs[0] ? errs[0].text : rec.pageErrors[0]).split('\n')[0].slice(0, 200)}` };
    } else if (localOnly && rec.external.length) {
      run.failure = { step: 'end', reason: `${rec.external.length} request(s) left the machine, first: ${rec.external[0].url}` };
    } else run.ok = true;
  } catch (e) {
    const step = j.steps[i];
    const reason = e instanceof StepFail ? e.message : String(e.message || e).split('\n').filter((l) => l.trim() && !/^\s*-\s|Call log/.test(l))[0];
    run.steps.push({ n: i + 1, step: describe(step), ok: false, reason });
    run.failure = { step: i + 1, of: j.steps.length, what: describe(step), reason };
  }
  if (!run.ok) {
    const file = path.join(outDir, `${ctx.prefix}-FAIL-step${run.failure.step}.png`);
    try { await page.screenshot({ path: file }); run.failure.shot = file; run.shots.push(file); } catch { /* page gone */ }
  }
  run.console = rec.console;
  run.pageErrors = rec.pageErrors;
  run.failedRequests = rec.failedRequests;
  run.external = rec.external;
  run.ms = Date.now() - t0;
  await context.close().catch(() => {});
  return run;
}

function summary() {
  const L = [];
  const runs = report.journeys;
  const bad = runs.filter((r) => !r.ok).length;
  L.push(`e2e: ${runs.length} journey run${runs.length === 1 ? '' : 's'}, ${runs.length - bad} passed, ${bad} failed. Pictures and report.json in ${outDir}`);
  if (report.fatal) L.push(`FATAL ${report.fatal}`);
  for (const r of runs) {
    L.push(`${r.ok ? 'PASS' : 'FAIL'} ${r.journey} (${r.engine}, ${r.device}, ${r.scheme}) ${r.steps.filter((s) => s.ok).length}/${r.total ?? r.steps.length} steps, ${(r.ms / 1000).toFixed(1)} s`);
    if (r.error) L.push(`     error: ${r.error}`);
    if (r.failure) {
      L.push(`     step ${r.failure.step}${r.failure.of ? ` of ${r.failure.of}` : ''}${r.failure.what ? `: ${r.failure.what}` : ''}`);
      L.push(`     ${r.failure.reason}`);
      if (r.failure.shot) L.push(`     screen at failure: ${r.failure.shot}`);
    }
    for (const m of (r.console || []).filter((x) => x.type === 'error').slice(0, 3)) L.push(`     console error: ${m.text.split('\n')[0].slice(0, 160)}`);
    for (const x of (r.external || []).slice(0, 5)) L.push(`     leaves the machine${x.blocked ? ' (blocked)' : ''}: ${x.method} ${x.url.slice(0, 120)}`);
    for (const w of (r.warnings || []).slice(0, 3)) L.push(`     warn ${w.kind}: ${w.sel}: ${w.msg}`);
  }
  return L.join('\n');
}

async function main() {
  const journeys = [];
  for (const f of a._) {
    try { journeys.push(await loadJourney(f)); } catch (e) { console.error(`e2e.mjs: ${e.message}`); process.exit(2); }
  }
  try { release = await heavyLock({ skip: a['no-lock'] }); } catch (e) { console.error(`e2e.mjs: ${e.message}`); process.exit(e.code === 'LOCK_BUSY' ? 75 : 1); }
  fs.mkdirSync(outDir, { recursive: true });
  for (const j of journeys) {
    const deviceName = a.device || j.device || 'iphone';
    if (!DEVICES[deviceName]) { report.journeys.push({ journey: j.name, ok: false, steps: [], ms: 0, error: `unknown device ${deviceName}` }); continue; }
    let base;
    try { base = await baseFor(j); } catch (e) { report.journeys.push({ journey: j.name, engine: '-', device: deviceName, scheme: '-', ok: false, steps: [], ms: 0, error: e.message }); continue; }
    for (const engine of resolveEngines(a.engine || j.engine || 'auto', deviceName)) {
      try {
        const r = await runJourney(j, engine, deviceName, base);
        r.total = j.steps.length;
        report.journeys.push(r);
      } catch (e) {
        report.journeys.push({ journey: j.name, engine, device: deviceName, scheme: '-', ok: false, steps: [], ms: 0, error: String(e.message || e).split('\n')[0] });
      }
    }
  }
}

let done = false;
async function finish(code) {
  if (done) return;
  done = true;
  clearTimeout(hard);
  for (const b of browsers.values()) await b.close().catch(() => {});
  for (const { s } of servers.values()) s.close();
  release();
  report.finishedAt = new Date().toISOString();
  if (code === undefined) code = report.journeys.length && report.journeys.every((r) => r.ok) && !report.fatal ? 0 : 1;
  report.ok = code === 0;
  const text = summary();
  try {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 1));
    fs.writeFileSync(path.join(outDir, 'summary.txt'), text + '\n');
  } catch (e) { console.error(`e2e.mjs: could not write the report: ${e.message}`); }
  console.log(a.json ? JSON.stringify(report, null, 1) : text);
  process.exit(code);
}
const hard = setTimeout(() => { report.fatal = 'hard timeout (10 min)'; finish(1); }, 600000);

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(() => finish()).catch((e) => { report.fatal = String(e.message || e).split('\n')[0]; finish(1); });
}
