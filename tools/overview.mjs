#!/usr/bin/env node
// overview.mjs: turn a storyboard into a captioned 30-second demo video of the app at phone size.
//
//   node tools/overview.mjs --storyboard showcase/storyboard.json --dir dist --out showcase/
//   node tools/overview.mjs --storyboard showcase/storyboard.json --url https://app.example.com --out showcase/
//
// Writes into --out: overview.mp4 (1080x1920 portrait, H.264, yuv420p, fast start, about 30 s, aim
// under 4 MB), poster.jpg, captions.srt and script.md (the captions and a ~75-word spoken version).
//
// How it records: frame by frame. Each beat's steps run on a real phone-sized page (iPhone 390x844
// @3x in WebKit by default); before every tap it takes a 3x screenshot with a marker where the tap
// lands, and one more after the beat's steps. The stills are placed inside a 9:16 frame on a plain
// background, the caption goes in a band above or below the screen (never over the app), and ffmpeg
// joins them with cross-fades. This was chosen over Playwright's screen recording by test: the
// recording is soft (VP8 at a low bit rate, encoded twice), the stills keep text sharp. See
// tools/README.md, section "overview.mjs".
//
// The storyboard format is in templates/showcase/storyboard.example.json.
//
// Tested on the fixture (tools/overview/fixture) with --dir, iPhone/WebKit, steps goto, tap, fill, scroll, wait.
// Untested: --url, --device android (Chromium), the press, eval and shot steps, "seed", a dark scheme.
//
// Refuses (exit 3, nothing written to --out) when the storyboard or any captured page holds a term
// from the app's .vibe/private-terms.txt (found beside or above the storyboard, or --terms <file>),
// or from blocked_terms in ~/.claude/vibe-app/config.json.
//
// Exit codes: 0 done, 1 a step or the encode failed, 2 bad arguments or storyboard, 3 private term
// found, 75 the heavy-job lock stayed busy.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs, DEVICES, resolveEngines, contextOptions, launch, heavyLock } from './lib/pw.mjs';
import { emulateSafeArea } from './lib/layout.mjs';
import { createServer, listen } from './serve.mjs';

const HELP = `overview.mjs: storyboard -> captioned 30-second demo video (no voice).

  node tools/overview.mjs --storyboard showcase/storyboard.json (--url <link> | --dir <build>) --out showcase/

  --storyboard <file>   the storyboard (format: templates/showcase/storyboard.example.json)
  --url <link>          record a running or deployed app
  --dir <folder>        record a build folder (served on 127.0.0.1 for the run)
  --out <folder>        where overview.mp4, poster.jpg, captions.srt and script.md go (default showcase/)
  --device <name>       iphone (default) or android; overrides the storyboard
  --engine <name>       auto (WebKit for iPhone, Chromium for Android), chromium or webkit
  --seconds <n>         fit the video to this length (default: storyboard "seconds", else 30; 0 = as written)
  --terms <file>        private term list (default: .vibe/private-terms.txt beside or above the storyboard)
  --crf <n>             H.264 quality, lower is better and bigger (default 24; raised once if over 4 MB)
  --work <folder>       keep the stills and composed frames here (default: a temp folder, removed)
  --no-lock             skip the heavy-job lock (only when nothing else heavy can run)
  --json                print the report as JSON

The ffmpeg used is VIBE_FFMPEG, else ~/.claude/tools/render/node_modules/@ffmpeg-installer/darwin-arm64/ffmpeg,
else ffmpeg on PATH. Exit 0 done, 1 failed, 2 bad arguments, 3 private term found, 75 lock busy.`;

// ---- frame geometry (1080x1920) --------------------------------------------
export const FRAME = { w: 1080, h: 1920 };
const BAND = 190; // caption band above and below the screen
const FADE_BEAT = 0.45; // cross-fade between beats and cards
const FADE_TAP = 0.25; // cross-fade inside a beat (tap marker -> result)
const TAP_HOLD = 0.8; // how long the tap marker shows
const MAX_BYTES = 4 * 1024 * 1024;

export function screenRect(dev) {
  const h = FRAME.h - BAND * 2;
  const w = Math.round((h * dev.width) / dev.height);
  return { x: Math.round((FRAME.w - w) / 2), y: BAND, w, h, scale: w / dev.width };
}

// ---- small helpers ----------------------------------------------------------
const expand = (p) => String(p).replace(/^~(?=\/|$)/, os.homedir());
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const words = (s) => String(s || '').trim().split(/\s+/).filter(Boolean).length;
const r3 = (n) => Math.round(n * 1000) / 1000;

export function findFfmpeg() {
  const c = [];
  if (process.env.VIBE_FFMPEG) c.push(expand(process.env.VIBE_FFMPEG));
  c.push(path.join(os.homedir(), '.claude/tools/render/node_modules/@ffmpeg-installer/darwin-arm64/ffmpeg'));
  for (const p of c) if (fs.existsSync(p)) return p;
  const w = spawnSync('/bin/sh', ['-c', 'command -v ffmpeg'], { encoding: 'utf8' });
  if (w.status === 0 && w.stdout.trim()) return w.stdout.trim();
  const e = new Error('ffmpeg not found. Looked at VIBE_FFMPEG, ' + c.join(', ') + ' and PATH.');
  e.code = 'NO_FFMPEG';
  throw e;
}

// ---- private terms (same matching as templates/ship/preflight.mjs) ---------
// Terms of 4+ characters match as case-insensitive substrings ("mirelaBirthday"), with space, _, .
// or - (or nothing) between their words; shorter ones match whole words only. The text is also read
// after decoding \uXXXX, \xXX, HTML entities and %XX, and each 4+ character term is looked for in
// its base64 spellings. That cannot be complete; record with sample data only.
export function termRegex(t) {
  const words = t.split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if ([...t.replace(/\s+/g, '')].length >= 4) return new RegExp(words.join('[\\s_.\\-]*'), 'iu');
  const pre = /^[\p{L}\p{N}]/u.test(t) ? '(?<![\\p{L}\\p{N}])' : '';
  const post = /[\p{L}\p{N}]$/u.test(t) ? '(?![\\p{L}\\p{N}])' : '';
  return new RegExp(pre + words.join('\\s+') + post, 'iu');
}
function base64Forms(t) {
  const out = new Set();
  for (const sp of new Set([t, t.toLowerCase(), t.toUpperCase(), t[0].toUpperCase() + t.slice(1).toLowerCase(), t.replace(/\s+/g, '')])) {
    const raw = Buffer.from(sp, 'utf8');
    for (let k = 0; k < 3; k++) {
      const enc = Buffer.concat([Buffer.alloc(k), raw]).toString('base64');
      const part = enc.slice(Math.ceil((8 * k) / 6), Math.floor((8 * (k + raw.length)) / 6));
      if (part.length >= 5) { out.add(part); out.add(part.replace(/\+/g, '-').replace(/\//g, '_')); }
    }
  }
  return [...out];
}
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', commat: '@', period: '.', lowbar: '_', hyphen: '-', dash: '-' };
function decodeEscapes(s) {
  const cp = (n, m) => { try { return String.fromCodePoint(n); } catch { return m; } };
  for (let pass = 0; pass < 2; pass++) {
    const before = s;
    s = s.replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (m, h) => cp(parseInt(h, 16), m))
      .replace(/\\u([0-9a-fA-F]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\\x([0-9a-fA-F]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/&#[xX]([0-9a-fA-F]{1,6});?/g, (m, h) => cp(parseInt(h, 16), m))
      .replace(/&#(\d{1,7});?/g, (m, d) => cp(parseInt(d, 10), m))
      .replace(/&([a-zA-Z]+);/g, (m, k) => (NAMED[k] !== undefined ? NAMED[k] : m))
      .replace(/(?:%[0-9a-fA-F]{2})+/g, (m) => { try { return decodeURIComponent(m); } catch { return m; } });
    if (s === before) break;
  }
  return s;
}
export function loadTerms({ termsFile, from }) {
  const terms = [];
  const add = (list, source) => {
    for (let t of list) {
      t = String(t).trim();
      if (!t || t.startsWith('#') || t.length < 2) continue;
      terms.push({ term: t, source, re: termRegex(t), b64: [...t].length >= 4 ? base64Forms(t) : [] });
    }
  };
  let file = termsFile ? path.resolve(expand(termsFile)) : null;
  if (!file) {
    let d = path.resolve(from);
    for (let i = 0; i < 8; i++) {
      const f = path.join(d, '.vibe', 'private-terms.txt');
      if (fs.existsSync(f)) { file = f; break; }
      const up = path.dirname(d);
      if (up === d) break;
      d = up;
    }
  }
  if (file) {
    if (!fs.existsSync(file)) throw Object.assign(new Error(`term list not found: ${file}`), { code: 'ARGS' });
    add(fs.readFileSync(file, 'utf8').split('\n'), file);
  }
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.claude/vibe-app/config.json'), 'utf8'));
    if (Array.isArray(cfg.blocked_terms)) add(cfg.blocked_terms, 'config blocked_terms');
  } catch { /* no config */ }
  return { terms, file };
}
const mask = (t) => (t.length <= 3 ? t[0] + '…' : t.slice(0, 2) + '…' + ` (${t.length} chars)`);
export function scanTerms(terms, text, where) {
  const decoded = decodeEscapes(text);
  for (const t of terms) if (t.re.test(text) || t.re.test(decoded) || t.b64.some((f) => text.indexOf(f) >= 0)) {
    const e = new Error(`private term "${mask(t.term)}" from ${t.source === 'config blocked_terms' ? t.source : 'private-terms.txt'} found in ${where}. Nothing was written. Use sample data (P12) and run again.`);
    e.code = 'PRIVATE';
    throw e;
  }
}

// ---- storyboard -------------------------------------------------------------
export function readStoryboard(file) {
  let sb;
  try { sb = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { throw Object.assign(new Error(`cannot read storyboard ${file}: ${e.message}`), { code: 'ARGS' }); }
  const errs = [];
  const warn = [];
  if (!sb.app) errs.push('"app" (the app name) is missing');
  if (!sb.pitch) errs.push('"pitch" (one line) is missing');
  if (!Array.isArray(sb.beats) || !sb.beats.length) errs.push('"beats" is missing or empty');
  else {
    if (sb.beats.length < 5 || sb.beats.length > 7) warn.push(`${sb.beats.length} beats; the format asks for 5 to 7`);
    sb.beats.forEach((b, i) => {
      const n = b.id || `beat ${i + 1}`;
      if (!b.caption) errs.push(`${n}: no caption`);
      else if (words(b.caption) < 2 || words(b.caption) > 5) warn.push(`${n}: caption "${b.caption}" has ${words(b.caption)} words; aim for 3 to 4`);
      if (b.steps && !Array.isArray(b.steps)) errs.push(`${n}: steps must be a list`);
      for (const s of b.steps || []) {
        const k = Object.keys(s).filter((x) => !['note', 'timeout', 'in', 'text', 'hold'].includes(x));
        if (!k.length || !['goto', 'tap', 'fill', 'press', 'scroll', 'wait', 'eval', 'shot'].includes(k[0])) errs.push(`${n}: unknown step ${JSON.stringify(s)}`);
        if (s.fill !== undefined && s.text === undefined) errs.push(`${n}: fill needs "text"`);
      }
      if (b.captions && !['top', 'bottom', 'auto'].includes(b.captions)) errs.push(`${n}: captions must be top, bottom or auto`);
    });
  }
  if (!sb.end || !sb.end.line) errs.push('"end.line" is missing');
  if (errs.length) throw Object.assign(new Error('storyboard problems:\n  ' + errs.join('\n  ')), { code: 'ARGS' });
  return { sb, warn };
}

// ---- capture ----------------------------------------------------------------
async function runSteps(page, beat, base, shots, dev, terms, opt) {
  const tapShot = async (loc, label) => {
    await loc.scrollIntoViewIfNeeded({ timeout: 5000 });
    const box = await loc.boundingBox();
    if (box) {
      const png = await page.screenshot({ animations: 'disabled' });
      await scan(page, terms, `beat "${beat.id}" (${label})`);
      shots.push({ png, kind: 'tap', marker: { x: box.x + box.width / 2, y: box.y + box.height / 2 } });
    }
  };
  for (const s of beat.steps || []) {
    const timeout = s.timeout || 8000;
    if (s.goto !== undefined) {
      await page.goto(new URL(s.goto, base).href, { waitUntil: 'load', timeout: 20000 });
      await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
      await emulateSafeArea(page, dev.safe);
    } else if (s.tap !== undefined) {
      const loc = page.locator(s.tap).first();
      await loc.waitFor({ state: 'visible', timeout });
      await tapShot(loc, `tap ${s.tap}`);
      if (dev.mobile) await loc.tap({ timeout }); else await loc.click({ timeout });
      await page.waitForTimeout(opt.settle);
    } else if (s.fill !== undefined) {
      await page.locator(s.fill).first().fill(String(s.text), { timeout });
      await page.waitForTimeout(150);
    } else if (s.press !== undefined) {
      await page.keyboard.press(s.press);
      await page.waitForTimeout(opt.settle);
    } else if (s.scroll !== undefined) {
      if (typeof s.scroll === 'number') {
        await page.evaluate(([dy, sel]) => {
          const el = sel ? document.querySelector(sel) : null;
          (el || window).scrollBy({ top: dy, behavior: 'instant' });
        }, [s.scroll, s.in || null]);
      } else {
        await page.locator(s.scroll).first().scrollIntoViewIfNeeded({ timeout });
      }
      await page.waitForTimeout(200);
    } else if (s.wait !== undefined) {
      if (typeof s.wait === 'number') await page.waitForTimeout(s.wait);
      else await page.locator(s.wait).first().waitFor({ state: 'visible', timeout });
    } else if (s.eval !== undefined) {
      await page.evaluate(s.eval);
      await page.waitForTimeout(150);
    } else if (s.shot !== undefined) {
      const png = await page.screenshot({ animations: 'disabled' });
      await scan(page, terms, `beat "${beat.id}" (shot)`);
      shots.push({ png, kind: 'mid', hold: s.hold || 1 });
    }
  }
}

async function scan(page, terms, where) {
  if (!terms.length) return;
  const text = await page.evaluate(() => [document.title, document.body ? document.body.innerText : '',
    ...[...document.querySelectorAll('input, textarea, select')].map((e) => e.value || ''),
    ...[...document.querySelectorAll('img[alt], [aria-label]')].map((e) => e.getAttribute('alt') || e.getAttribute('aria-label') || '')].join('\n'));
  scanTerms(terms, text, `the page at ${where}`);
}

async function focusOf(page, beat, lastTap, dev) {
  // Which half of the screen the beat is about: its "focus" selector, else the last tap.
  let y = null;
  if (beat.focus) {
    const box = await page.locator(beat.focus).first().boundingBox().catch(() => null);
    if (box) y = Math.min(Math.max(box.y, 0), dev.height) / 2 + Math.min(Math.max(box.y + box.height, 0), dev.height) / 2;
  }
  if (y === null && lastTap) y = lastTap.y;
  return y === null ? null : y / dev.height;
}

// ---- composing --------------------------------------------------------------
function pageCss(theme) {
  return `*{box-sizing:border-box}html,body{margin:0;width:${FRAME.w}px;height:${FRAME.h}px;overflow:hidden;background:${theme.background};
  font-family:"Helvetica Neue",-apple-system,system-ui,sans-serif;color:${theme.ink};-webkit-font-smoothing:antialiased}`;
}

function beatHtml({ theme, rect, imgUri, caption, band, marker }) {
  const capY = band === 'top' ? `top:${Math.round(BAND / 2)}px` : `top:${FRAME.h - Math.round(BAND / 2)}px`;
  const m = marker ? `<div class="tap" style="left:${rect.x + marker.x * rect.scale}px;top:${rect.y + marker.y * rect.scale}px"></div>` : '';
  return `<!doctype html><html><head><meta charset="utf-8"><style>${pageCss(theme)}
  .screen{position:absolute;left:${rect.x}px;top:${rect.y}px;width:${rect.w}px;height:${rect.h}px;border-radius:44px;overflow:hidden;
    box-shadow:0 0 0 3px rgba(255,255,255,.14),0 30px 80px rgba(0,0,0,.45);background:#fff}
  .screen img{display:block;width:100%;height:100%}
  .cap{position:absolute;left:50%;${capY};transform:translate(-50%,-50%);white-space:nowrap;font-weight:700;font-size:56px;letter-spacing:-.3px;
    color:${theme.caption};background:rgba(0,0,0,.55);padding:16px 34px;border-radius:999px}
  .tap{position:absolute;width:96px;height:96px;margin:-48px 0 0 -48px;border-radius:50%;border:7px solid ${theme.caption};
    background:color-mix(in srgb, ${theme.caption} 30%, transparent);box-shadow:0 0 0 4px rgba(0,0,0,.35)}
  </style></head><body><div class="screen"><img src="${imgUri}"></div>${m}${caption ? `<div class="cap">${esc(caption)}</div>` : ''}</body></html>`;
}

function titleHtml({ theme, name, pitch }) {
  return `<!doctype html><html><head><meta charset="utf-8"><style>${pageCss(theme)}
  .wrap{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:0 110px}
  .bar{width:120px;height:14px;border-radius:7px;background:${theme.caption};margin-bottom:56px}
  h1{font-size:150px;line-height:1;margin:0 0 40px;letter-spacing:-3px}
  p{font-size:64px;line-height:1.2;margin:0;opacity:.88;font-weight:500}
  </style></head><body><div class="wrap"><div class="bar"></div><h1>${esc(name)}</h1><p>${esc(pitch)}</p></div></body></html>`;
}

function endHtml({ theme, line, link, qrSvg }) {
  const shown = String(link || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
  return `<!doctype html><html><head><meta charset="utf-8"><style>${pageCss(theme)}
  .wrap{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;align-items:center;text-align:center;padding:0 90px}
  h2{font-size:92px;line-height:1.1;margin:0 0 44px;letter-spacing:-1.5px}
  .link{font-size:50px;font-weight:700;color:${theme.caption};word-break:break-all}
  .qr{margin-top:80px;width:420px;height:420px;border-radius:28px;overflow:hidden;background:#fff;padding:22px}
  .qr svg{width:100%;height:100%;display:block}
  </style></head><body><div class="wrap"><h2>${esc(line)}</h2>${shown ? `<div class="link">${esc(shown)}</div>` : ''}${qrSvg ? `<div class="qr">${qrSvg}</div>` : ''}</div></body></html>`;
}

async function qrFor(link) {
  if (!link || !/^https?:\/\//.test(link)) return '';
  try {
    const { encode, toSvg } = await import('./qr.mjs');
    return toSvg(encode(link, 'M'), { border: 1, scale: 8 });
  } catch { return ''; }
}

// ---- timeline and encode ----------------------------------------------------
// segments: [{ file, dur, fadeIn, beat? }]. A segment's own fade overlaps the end of the one before.
export function timeline(segs) {
  let t = 0;
  const out = [];
  segs.forEach((s, i) => {
    const fade = i === 0 ? 0 : s.fadeIn;
    const start = i === 0 ? 0 : t - fade; // when this segment starts fading in
    out.push({ ...s, fade, start });
    t = start + s.dur;
  });
  return { segs: out, total: t };
}

export function fitDurations(segs, target) {
  // Stretch or squeeze beat segments (never the cards) so the video lasts `target` seconds.
  const { total } = timeline(segs);
  const beatSum = segs.filter((s) => s.beat).reduce((a, s) => a + s.dur, 0);
  if (!target || !beatSum) return { segs, factor: 1 };
  const factor = (beatSum + (target - total)) / beatSum;
  return { segs: segs.map((s) => (s.beat ? { ...s, dur: Math.max(s.fadeIn + 0.3, s.dur * factor) } : s)), factor };
}

function encode(ffmpeg, segs, outFile, { crf = 24, fps = 30 } = {}) {
  const args = ['-hide_banner', '-loglevel', 'error', '-y'];
  segs.forEach((s) => args.push('-loop', '1', '-framerate', String(fps), '-t', String(r3(s.dur)), '-i', s.file));
  const f = [];
  segs.forEach((_, i) => f.push(`[${i}:v]scale=${FRAME.w}:${FRAME.h}:out_color_matrix=bt709:out_range=tv,format=yuv420p,setsar=1,settb=AVTB[s${i}]`));
  let prev = 's0';
  let len = segs[0].dur;
  for (let i = 1; i < segs.length; i++) {
    const fade = segs[i].fade;
    const offset = len - fade;
    const name = i === segs.length - 1 ? 'vout' : `x${i}`;
    f.push(`[${prev}][s${i}]xfade=transition=fade:duration=${r3(fade)}:offset=${r3(offset)}[${name}]`);
    prev = name;
    len = offset + segs[i].dur;
  }
  if (segs.length === 1) f.push('[s0]null[vout]');
  args.push('-filter_complex', f.join(';'), '-map', '[vout]', '-r', String(fps),
    '-c:v', 'libx264', '-preset', 'medium', '-tune', 'stillimage', '-crf', String(crf), '-pix_fmt', 'yuv420p',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-g', String(fps * 2), '-movflags', '+faststart', '-an', outFile);
  const r = spawnSync(ffmpeg, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (r.status !== 0) throw Object.assign(new Error('ffmpeg failed:\n' + (r.stderr || '').slice(-1500)), { code: 'ENCODE' });
}

export function probeDuration(ffmpeg, file) {
  const r = spawnSync(ffmpeg, ['-hide_banner', '-i', file], { encoding: 'utf8' });
  const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(r.stderr || '');
  const v = /Stream.*Video:\s*(\w+).*?(yuv\w+)?[,(].*?(\d{3,4})x(\d{3,4})/.exec(r.stderr || '');
  return { seconds: m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null, codec: v ? v[1] : null, size: v ? `${v[3]}x${v[4]}` : null, pix: /yuv420p/.test(r.stderr || '') ? 'yuv420p' : null };
}

function srtTime(t) {
  const ms = Math.max(0, Math.round(t * 1000));
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(ms / 3600000))}:${p(Math.floor(ms / 60000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
}

// ---- main -------------------------------------------------------------------
export async function run(argv) {
  const t0 = Date.now();
  const opt = parseArgs(argv, { bool: ['json', 'no-lock', 'help'] });
  if (opt.help || argv.length === 0) return { help: true };
  if (!opt.storyboard) throw Object.assign(new Error('--storyboard is required'), { code: 'ARGS' });
  if (!opt.url && !opt.dir) throw Object.assign(new Error('give --url <link> or --dir <build folder>'), { code: 'ARGS' });
  const sbFile = path.resolve(expand(opt.storyboard));
  const { sb, warn } = readStoryboard(sbFile);
  const outDir = path.resolve(expand(opt.out || 'showcase'));
  const devName = opt.device || sb.device || 'iphone';
  const dev = DEVICES[devName];
  if (!dev || !dev.mobile) throw Object.assign(new Error(`device must be iphone or android, not "${devName}"`), { code: 'ARGS' });
  const engine = resolveEngines(opt.engine || sb.engine || 'auto', devName)[0];
  const target = opt.seconds !== undefined ? Number(opt.seconds) : (sb.seconds !== undefined ? Number(sb.seconds) : 30);
  const theme = { background: '#111827', caption: '#FFE600', ink: '#FFFFFF', ...(sb.theme || {}) };
  const settle = Number(sb.settle || 400);

  // 1. privacy, before anything runs
  const { terms, file: termsFile } = loadTerms({ termsFile: opt.terms, from: path.dirname(sbFile) });
  const sbText = JSON.stringify(Object.fromEntries(Object.entries(sb).filter(([k]) => !k.startsWith('_'))));
  scanTerms(terms, sbText, 'the storyboard');
  if (!terms.length) warn.push('no private term list found (.vibe/private-terms.txt); nothing was scanned');

  const ffmpeg = findFfmpeg();
  const work = opt.work ? path.resolve(expand(opt.work)) : fs.mkdtempSync(path.join(os.tmpdir(), 'vibe-overview-'));
  fs.mkdirSync(work, { recursive: true });
  const keepWork = !!opt.work;

  let server, browser;
  const release = await heavyLock({ skip: !!opt['no-lock'] });
  try {
    let base = opt.url;
    if (opt.dir) {
      const dir = path.resolve(expand(opt.dir));
      if (!fs.existsSync(dir)) throw Object.assign(new Error(`no folder ${dir}`), { code: 'ARGS' });
      server = createServer({ dir });
      base = `http://127.0.0.1:${await listen(server, 0)}`;
    }
    const startUrl = new URL(sb.start || '/', base).href;

    // 2. capture
    browser = await launch(engine);
    const ctx = await browser.newContext(contextOptions(devName, { scheme: sb.scheme || 'light', engine }));
    if (sb.seed && typeof sb.seed === 'object') {
      await ctx.addInitScript((seed) => { try { for (const [k, v] of Object.entries(seed)) if (localStorage.getItem(k) === null) localStorage.setItem(k, typeof v === 'string' ? v : JSON.stringify(v)); } catch { /* no storage */ } }, sb.seed);
    }
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e.message || e).slice(0, 200)));
    await page.goto(startUrl, { waitUntil: 'load', timeout: 20000 });
    await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
    await emulateSafeArea(page, dev.safe);

    const beats = [];
    for (const [i, b] of sb.beats.entries()) {
      const beat = { ...b, id: b.id || `beat${i + 1}` };
      const shots = [];
      try {
        await runSteps(page, beat, base, shots, dev, terms, { settle });
      } catch (e) {
        if (e.code === 'PRIVATE') throw e;
        const png = path.join(work, `failed-${beat.id}.png`);
        await page.screenshot({ path: png }).catch(() => {});
        throw Object.assign(new Error(`beat "${beat.id}" failed: ${String(e.message).split('\n')[0]}\n  picture of that moment: ${png}`), { code: 'STEP' });
      }
      const lastTap = [...shots].reverse().find((s) => s.kind === 'tap');
      const fy = await focusOf(page, beat, lastTap && lastTap.marker, dev);
      shots.push({ png: await page.screenshot({ animations: 'disabled' }), kind: 'final' });
      await scan(page, terms, `beat "${beat.id}"`);
      let band = beat.captions && beat.captions !== 'auto' ? beat.captions : (fy !== null && fy < 0.5 ? 'bottom' : 'top');
      beats.push({ beat, shots, band, focusY: fy });
    }
    await ctx.close();

    // 3. compose
    const cctx = await browser.newContext({ viewport: { width: FRAME.w, height: FRAME.h }, deviceScaleFactor: 1 });
    const cpage = await cctx.newPage();
    const rect = screenRect(dev);
    const shoot = async (html, file, type = 'png') => {
      await cpage.setContent(html, { waitUntil: 'load' });
      await cpage.evaluate(() => Promise.all([...document.images].map((im) => (im.decode ? im.decode().catch(() => {}) : null))));
      await cpage.screenshot({ path: file, type, ...(type === 'jpeg' ? { quality: 86 } : {}) });
      return file;
    };
    const segs = [];
    segs.push({ file: await shoot(titleHtml({ theme, name: sb.app, pitch: sb.pitch }), path.join(work, '00-title.png')), dur: Number((sb.title && sb.title.hold) || 3), fadeIn: FADE_BEAT, card: 'title' });
    let posterHtml = null;
    for (const [bi, B] of beats.entries()) {
      const hold = Number(B.beat.hold || 4);
      const fixed = B.shots.reduce((a, s) => a + (s.kind === 'tap' ? TAP_HOLD : s.kind === 'mid' ? s.hold : 0), 0);
      const finalDur = Math.max(1.2, hold - fixed);
      for (const [si, s] of B.shots.entries()) {
        const uri = 'data:image/png;base64,' + s.png.toString('base64');
        const html = beatHtml({ theme, rect, imgUri: uri, caption: B.beat.caption, band: B.band, marker: s.kind === 'tap' ? s.marker : null });
        const file = path.join(work, `${String(bi + 1).padStart(2, '0')}-${B.beat.id}-${si}-${s.kind}.png`);
        fs.writeFileSync(file.replace(/\.png$/, '.raw.png'), s.png);
        await shoot(html, file);
        if (s.kind === 'final' && (B.beat.poster || (!posterHtml && bi === Math.min(1, beats.length - 1)))) posterHtml = html;
        segs.push({ file, dur: s.kind === 'tap' ? TAP_HOLD : s.kind === 'mid' ? s.hold : finalDur, fadeIn: si === 0 ? FADE_BEAT : FADE_TAP, beat: B.beat.id, beatIndex: bi, first: si === 0 });
      }
    }
    if (beats.some((B) => B.beat.poster)) {
      const B = beats.find((x) => x.beat.poster);
      posterHtml = beatHtml({ theme, rect, imgUri: 'data:image/png;base64,' + B.shots[B.shots.length - 1].png.toString('base64'), caption: B.beat.caption, band: B.band });
    }
    const qrSvg = await qrFor(sb.end.link);
    segs.push({ file: await shoot(endHtml({ theme, line: sb.end.line, link: sb.end.link, qrSvg }), path.join(work, '99-end.png')), dur: Number(sb.end.hold || 3.5), fadeIn: FADE_BEAT, card: 'end' });
    const posterFile = await shoot(posterHtml, path.join(work, 'poster.jpg'), 'jpeg');
    await cctx.close();
    await browser.close();
    browser = null;
    if (server) { server.close(); server = null; }

    // 4. timeline, encode
    const fitted = fitDurations(segs, target);
    if (fitted.factor < 0.6 || fitted.factor > 1.6) warn.push(`beat holds were scaled by ${fitted.factor.toFixed(2)} to reach ${target}s; adjust the holds in the storyboard`);
    const tl = timeline(fitted.segs);
    const mp4 = path.join(work, 'overview.mp4');
    let crf = Number(opt.crf || 24);
    encode(ffmpeg, tl.segs, mp4, { crf });
    let bytes = fs.statSync(mp4).size;
    if (bytes > MAX_BYTES) { crf += 5; encode(ffmpeg, tl.segs, mp4, { crf }); bytes = fs.statSync(mp4).size; }
    if (bytes > MAX_BYTES) warn.push(`overview.mp4 is ${(bytes / 1048576).toFixed(1)} MB, over the 4 MB aim`);
    release();
    const probe = probeDuration(ffmpeg, mp4);

    // 5. captions.srt and script.md (times from the same timeline the encoder used)
    const cues = [];
    const beatSegs = tl.segs.filter((s) => s.beat);
    for (const [bi, B] of beats.entries()) {
      const mine = beatSegs.filter((s) => s.beatIndex === bi);
      const first = mine[0];
      const last = mine[mine.length - 1];
      const nextIdx = tl.segs.indexOf(last) + 1;
      const next = tl.segs[nextIdx];
      const start = first.start + first.fade / 2;
      const end = next ? next.start + next.fade / 2 : tl.total;
      cues.push({ i: bi + 1, start, end, text: B.beat.caption, id: B.beat.id, band: B.band });
    }
    const srt = cues.map((c) => `${c.i}\n${srtTime(c.start)} --> ${srtTime(c.end)}\n${c.text}\n`).join('\n');
    fs.writeFileSync(path.join(work, 'captions.srt'), srt);
    const narration = sb.narration ? String(sb.narration).trim() : null;
    const draft = `${sb.app}: ${sb.pitch}. ` + sb.beats.map((b) => b.caption.replace(/[.!]?$/, '.')).join(' ') + ` ${sb.end.line}${sb.end.link ? ' at ' + sb.end.link.replace(/^https?:\/\//, '') : ''}.`;
    const spoken = narration || draft;
    const nw = words(spoken);
    if (!narration) warn.push('no "narration" in the storyboard; script.md has a rough draft built from the captions');
    else if (nw < 60 || nw > 90) warn.push(`narration is ${nw} words; aim for about 75 (30 seconds read aloud)`);
    const md = [
      `# ${sb.app}: 30-second overview`, '',
      `${sb.pitch}`, '',
      `Video: \`overview.mp4\`, ${probe.seconds ? probe.seconds.toFixed(1) : tl.total.toFixed(1)} s, ${(bytes / 1048576).toFixed(2)} MB, no voice.`, '',
      '## Captions', '',
      '| Time | Caption | Where |', '|---|---|---|',
      `| 0:00 | (title) ${sb.app} | card |`,
      ...cues.map((c) => `| ${c.start.toFixed(1)} s | ${c.text} | ${c.band} band |`),
      `| ${(tl.total - tl.segs[tl.segs.length - 1].dur + tl.segs[tl.segs.length - 1].fade / 2).toFixed(1)} s | (end) ${sb.end.line} | card |`, '',
      `## To read aloud (${nw} words${narration ? '' : ', rough draft: rewrite before using'})`, '',
      spoken, '',
    ].join('\n');
    fs.writeFileSync(path.join(work, 'script.md'), md);

    // 6. publish to --out only now that everything passed
    fs.mkdirSync(outDir, { recursive: true });
    for (const f of ['overview.mp4', 'captions.srt', 'script.md']) fs.copyFileSync(path.join(work, f), path.join(outDir, f));
    fs.copyFileSync(posterFile, path.join(outDir, 'poster.jpg'));

    const report = {
      ok: true, out: outDir, seconds: probe.seconds, bytes, crf, size: probe.size, codec: probe.codec, pix: probe.pix,
      device: devName, engine, beats: beats.map((B, i) => ({ id: B.beat.id, caption: B.beat.caption, band: B.band, shots: B.shots.length, start: r3(cues[i].start), end: r3(cues[i].end) })),
      stills: segs.length, fitFactor: r3(fitted.factor), termsFile: termsFile || null, terms: terms.length, pageErrors: errors,
      warnings: warn, work: keepWork ? work : null, elapsedSec: Math.round((Date.now() - t0) / 1000),
    };
    if (!keepWork) fs.rmSync(work, { recursive: true, force: true });
    return report;
  } catch (e) {
    if (!keepWork && e.code !== 'STEP') fs.rmSync(work, { recursive: true, force: true });
    throw e;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (server) server.close();
    release();
  }
}

async function main() {
  const argv = process.argv.slice(2);
  let json = argv.includes('--json');
  try {
    const r = await run(argv);
    if (r.help) { console.log(HELP); process.exit(argv.length ? 0 : 2); }
    if (json) { console.log(JSON.stringify(r, null, 2)); return; }
    console.log(`overview: ${r.out}/overview.mp4  ${r.seconds ? r.seconds.toFixed(1) : '?'} s  ${(r.bytes / 1048576).toFixed(2)} MB  ${r.size} ${r.codec} ${r.pix || ''}  (${r.elapsedSec} s)`);
    for (const b of r.beats) console.log(`  ${b.start.toFixed(1).padStart(5)}-${b.end.toFixed(1).padEnd(5)} ${b.caption}  [${b.band}]`);
    console.log(`  also: poster.jpg, captions.srt, script.md   terms checked: ${r.terms}`);
    for (const w of r.warnings) console.log(`  note: ${w}`);
  } catch (e) {
    const code = { ARGS: 2, PRIVATE: 3, LOCK_BUSY: 75, NO_PLAYWRIGHT: 1, NO_FFMPEG: 1 }[e.code] || 1;
    if (json) console.log(JSON.stringify({ ok: false, code: e.code || 'ERROR', error: e.message }));
    else console.error(`overview: ${e.message}`);
    process.exit(code);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
