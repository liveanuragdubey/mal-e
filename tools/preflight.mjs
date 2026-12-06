#!/usr/bin/env node
// preflight.mjs: checks a folder before anything in it leaves the Mac. Standard library only.
// Run: node tools/preflight.mjs <folder> [--public] [--json]   (node tools/preflight.mjs --help)
//
// Every file in the folder is read as bytes, whatever its extension. Text files get every check.
// Binary files are read for terms, addresses and secrets: image, video, audio and font metadata in
// full (JPEG APP segments, PNG text chunks, WebP EXIF/XMP, MP4/MOV/HEIC boxes outside mdat, ID3, WOFF
// and WOFF2 tables), the rest as printable runs. .gz, .br and zip-family files (.zip, .apk, .jar ...)
// are unpacked and read; other archives cannot be read and always fail. Archives and backup files
// fail unless .vibe/preflight-allow.txt lists them.
// Encoded forms: terms and blocked addresses are also looked for after decoding \uXXXX, \xXX, HTML
// entities and %XX escapes, inside base64 (data: URIs decoded, and the base64 spelling of each term
// at all three alignments), and in UTF-16 text. THIS CANNOT BE COMPLETE: rot13, a custom cipher, a
// term split across strings ("Mir" + "ela"), an image of the name, or a compression format it does
// not unpack all pass. Treat a PASS as "nothing obvious", and keep private words out of the source.
import { readFileSync, readdirSync, statSync, lstatSync, existsSync, realpathSync } from 'node:fs';
import zlib from 'node:zlib';
import { join, relative, resolve, dirname, basename, extname, posix } from 'node:path';
import { homedir, platform } from 'node:os';
import { execFileSync } from 'node:child_process';

const HELP = `preflight.mjs <folder> [options]

Checks the folder that is about to be uploaded. Exits 1 when anything fails.

Fails on:
  private terms        from .vibe/private-terms.txt (found beside or above the folder) and
                       blocked_terms in ~/.claude/vibe-app/config.json
  email addresses      any address not on the allow-list (config allowed_emails, --allow-email,
                       example.com/org/net, GitHub no-reply); blocked_email_domains always fail
  secrets              private-key blocks, cloud and API tokens, .env / key / keystore files
  local links          localhost, 127.0.0.1, 0.0.0.0, LAN addresses, *.local
  placeholders         unreplaced {{...}} fields (upper-case names)
  noindex missing      unlisted app without a robots noindex (meta tag or vercel.json header)
  manifest             icons missing, wrong pixel size, no 192 and 512 icon
  service worker       registered from a sub-folder (scope does not cover the app) or missing
  archives, backups    .zip .gz .br .apk .tar ..., .bak .orig .old .swp name~ ... unless listed in
                       .vibe/preflight-allow.txt (one path or glob per line); their contents are
                       still read. Archives it cannot unpack (.7z .rar .xz .bz2 .zst ...) always fail
  unreadable           a file or link it could not read: nothing it has not read may be uploaded
Private terms match case-insensitively anywhere in a word ("mirelaBirthday", "MirelaPhoto.jpg"),
in file and folder names too, and in common encoded forms (see the header of this file; that
cannot be complete). Terms shorter than 4 characters match whole words only.
Warns on: large files, source maps, phone numbers, public-by-design keys (Firebase, Supabase anon).

Options:
  --public             stricter mode for anything that goes on the portfolio: a term list is
                       required, warnings about maps, phone numbers, photo GPS and tokens become
                       failures; noindex is not required
  --json               print one JSON object, for other programs
  --app <dir>          app folder holding .vibe/ (default: the folder or the nearest parent with .vibe/)
  --config <file>      kit config (default ~/.claude/vibe-app/config.json or $VIBE_CONFIG)
  --allow-email <a>    allow one more address (repeatable)
  --warn-mb <n>        size warning per file, in MB (default 5)
  --no-icloud          do not fetch evicted iCloud files first
  -h, --help           this text

A line holding the words "preflight: allow" is skipped (for a deliberate exception).`;

// ---------- arguments ----------
const argv = process.argv.slice(2);
const opt = { public: false, json: false, app: null, config: null, allowEmails: [], warnMb: 5, icloud: true, folder: null };
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '-h' || a === '--help') { console.log(HELP); process.exit(0); }
  else if (a === '--public') opt.public = true;
  else if (a === '--json') opt.json = true;
  else if (a === '--app') opt.app = argv[++i];
  else if (a === '--config') opt.config = argv[++i];
  else if (a === '--allow-email') opt.allowEmails.push(String(argv[++i] || '').toLowerCase());
  else if (a === '--warn-mb') opt.warnMb = Number(argv[++i]);
  else if (a === '--no-icloud') opt.icloud = false;
  else if (a.startsWith('-')) { console.error(`preflight: unknown option ${a} (see --help)`); process.exit(2); }
  else if (!opt.folder) opt.folder = a;
  else { console.error(`preflight: one folder only (got ${a})`); process.exit(2); }
}
if (!opt.folder) { console.error('preflight: give the folder to check (see --help)'); process.exit(2); }
const expand = (p) => (p && p.startsWith('~') ? join(homedir(), p.slice(1)) : p);
const ROOT = resolve(expand(opt.folder));
if (!existsSync(ROOT) || !statSync(ROOT).isDirectory()) { console.error(`preflight: not a folder: ${ROOT}`); process.exit(2); }

const failures = [];
const warnings = [];
const notes = [];
const fail = (check, file, line, detail) => failures.push({ check, file, line, detail });
const warn = (check, file, line, detail) => (opt.public && STRICT_IN_PUBLIC.has(check) ? failures : warnings).push({ check, file, line, detail });
const STRICT_IN_PUBLIC = new Set(['source-map', 'phone', 'photo-gps', 'token', 'vibe-folder']);

// ---------- iCloud: fetch evicted files first ----------
function fetchEvicted(dir) {
  if (platform() !== 'darwin' || !opt.icloud) return;
  let list = [];
  try {
    list = execFileSync('find', [dir, '-flags', '+dataless', '-not', '-path', '*/node_modules/*'], { encoding: 'utf8', timeout: 30000 })
      .split('\n').filter(Boolean);
  } catch (e) { return; }
  if (!list.length) return;
  notes.push(`fetched ${list.length} evicted iCloud file(s) first`);
  for (const f of list) { try { execFileSync('brctl', ['download', f], { timeout: 15000 }); } catch (e) { /* retried below */ } }
  const until = Date.now() + 90000;
  while (Date.now() < until) {
    let left = [];
    try { left = execFileSync('find', [dir, '-flags', '+dataless', '-not', '-path', '*/node_modules/*'], { encoding: 'utf8' }).split('\n').filter(Boolean); } catch (e) { break; }
    if (!left.length) return;
    execFileSync('sleep', ['2']);
  }
  fail('icloud', relative(ROOT, dir) || '.', 0, 'some files are still evicted from iCloud after 90 s; run brctl download on the folder and retry');
}
fetchEvicted(ROOT);

// ---------- config and term lists ----------
function readJson(p) { try { return JSON.parse(readFileSync(p, 'utf8')); } catch (e) { return null; } }
const configPath = expand(opt.config || process.env.VIBE_CONFIG || '~/.claude/vibe-app/config.json');
const config = readJson(configPath) || {};
if (!existsSync(configPath)) notes.push(`no kit config at ${configPath}; using only the app's own term list`);

function findApp() {
  if (opt.app) return resolve(expand(opt.app));
  let d = ROOT;
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(d, '.vibe'))) return d;
    const up = dirname(d);
    if (up === d) break;
    d = up;
  }
  return null;
}
const APP = findApp();
const termsFile = APP ? join(APP, '.vibe', 'private-terms.txt') : null;
const terms = [];
function addTerms(list, source) {
  for (let t of list) {
    t = String(t).trim();
    if (!t || t.startsWith('#') || t.length < 2) continue;
    terms.push({ term: t, source, re: termRegex(t), b64: [...t].length >= 4 ? base64Forms(t) : [] });
  }
}
// Terms of 4+ characters match as case-insensitive substrings, with any of space, _, . or - (or
// nothing) between their words; shorter ones keep whole-word matching, or every "Ana" would hit "banana".
function termRegex(t) {
  const words = t.split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if ([...t.replace(/\s+/g, '')].length >= 4) return new RegExp(words.join('[\\s_.\\-]*'), 'giu');
  const esc = words.join('\\s+');
  const pre = /^[\p{L}\p{N}]/u.test(t) ? '(?<![\\p{L}\\p{N}])' : '';
  const post = /[\p{L}\p{N}]$/u.test(t) ? '(?![\\p{L}\\p{N}])' : '';
  return new RegExp(pre + esc + post, 'giu');
}
// The base64 spellings of a term at each of the three byte alignments, for the spellings people use
// (as written, lower, upper, capitalised), standard and URL-safe alphabets.
function base64Forms(t) {
  const out = new Set();
  const spellings = new Set([t, t.toLowerCase(), t.toUpperCase(), t[0].toUpperCase() + t.slice(1).toLowerCase(), t.replace(/\s+/g, '')]);
  for (const sp of spellings) {
    const raw = Buffer.from(sp, 'utf8');
    for (let k = 0; k < 3; k++) {
      const enc = Buffer.concat([Buffer.alloc(k), raw]).toString('base64');
      const from = Math.ceil((8 * k) / 6), to = Math.floor((8 * (k + raw.length)) / 6);
      const part = enc.slice(from, to);
      if (part.length >= 5) { out.add(part); out.add(part.replace(/\+/g, '-').replace(/\//g, '_')); }
    }
  }
  return [...out];
}
if (termsFile && existsSync(termsFile)) addTerms(readFileSync(termsFile, 'utf8').split('\n'), 'private-terms.txt');
if (Array.isArray(config.blocked_terms)) addTerms(config.blocked_terms, 'config blocked_terms');
if (opt.public && !(termsFile && existsSync(termsFile))) fail('terms', '.vibe/private-terms.txt', 0, 'public mode needs the app\'s private term list; none found (use --app)');
const mask = (t) => (t.length <= 3 ? t[0] + '…' : t.slice(0, 2) + '…' + ` (${t.length} chars)`);

const blockedDomains = (config.blocked_email_domains || []).map((d) => String(d).toLowerCase().replace(/^@/, ''));
const blockedB64 = blockedDomains.filter((d) => d.length >= 4).map((d) => ({ domain: d, forms: base64Forms(d) }));
// .vibe/preflight-allow.txt: archives and backup files the owner means to ship (one path or glob per line).
const allowFile = APP ? join(APP, '.vibe', 'preflight-allow.txt') : null;
const allowGlobs = (allowFile && existsSync(allowFile) ? readFileSync(allowFile, 'utf8').split('\n') : [])
  .map((l) => l.replace(/#.*/, '').trim()).filter(Boolean)
  .map((g) => new RegExp('^' + g.replace(/^\.?\//, '').replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '.*') + '$'));
const allowListed = (r) => allowGlobs.some((re) => re.test(r));
const allowEmails = new Set([...(config.allowed_emails || []).map((e) => String(e).toLowerCase()), ...opt.allowEmails]);
const ALLOW_DOMAINS = [/(^|\.)example\.(com|org|net)$/, /\.example$/, /\.test$/, /\.invalid$/, /(^|\.)users\.noreply\.github\.com$/];
const FILE_TLDS = new Set(['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'avif', 'js', 'mjs', 'css', 'json', 'html', 'ico', 'woff', 'woff2', 'mp4', 'webm', 'map', 'ts', 'tsx']);

// ---------- walk ----------
// Skipped folders never reach the upload: deploy-vercel.sh leaves .git and .vibe out of the staged
// copy and writes .vercel itself. node_modules is not skipped: a site that holds one fails.
const SKIP_DIRS = new Set(['.git', '.vercel', '.vibe']);
const files = [];
const dirs = [];
function walk(dir) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch (e) { fail('unreadable', relative(ROOT, dir), 0, `cannot read the folder: ${e.code || e.message}`); return; }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) {
        if (e.name === '.vibe') warn('vibe-folder', relative(ROOT, p), 0, '.vibe/ sits inside the checked folder; it was not scanned and must never be uploaded');
        if (e.name === '.git') warn('vibe-folder', relative(ROOT, p), 0, '.git/ sits inside the checked folder; it was not scanned and must never be uploaded');
        continue;
      }
      if (e.name === 'node_modules') { fail('folder', relative(ROOT, p), 0, 'node_modules/ in the output; a site never ships it'); continue; }
      dirs.push(p);
      walk(p);
    } else if (e.isSymbolicLink()) {
      let st = null; try { st = statSync(p); } catch (err) { /* broken */ }
      if (!st) fail('unreadable', relative(ROOT, p), 0, 'broken symbolic link');
      else if (st.isDirectory()) fail('unreadable', relative(ROOT, p), 0, 'symbolic link to a folder; preflight does not follow it, so it may not be uploaded');
      else files.push(p);
    } else if (e.isFile()) {
      files.push(p);
    } else {
      fail('unreadable', relative(ROOT, p), 0, 'not a regular file');
    }
  }
}
walk(ROOT);
const rel = (p) => relative(ROOT, p).split('\\').join('/');

// ---------- file-name checks ----------
const SECRET_FILES = [
  [/^\.env(\..+)?$/i, '.env file'], [/\.(pem|key|p12|pfx|keystore|jks|mobileprovision|p8)$/i, 'key or keystore file'],
  [/^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i, 'SSH key'], [/^credentials(\.json)?$/i, 'credentials file'],
  [/^service[-_]?account.*\.json$/i, 'service-account file'], [/^\.npmrc$/i, '.npmrc (may hold a token)'],
  [/^\.netrc$/i, '.netrc'], [/^\.DS_Store$/, '.DS_Store (lists folder contents)'],
];
const SECRET_FILE_OK = /^\.env\.(example|sample|template)$/i;
for (const p of files) {
  const name = basename(p);
  for (const [re, what] of SECRET_FILES) {
    if (re.test(name) && !SECRET_FILE_OK.test(name)) {
      if (name === '.DS_Store') warn('file', rel(p), 0, what);
      else fail('secret-file', rel(p), 0, `${what} in the output`);
      break;
    }
  }
  nameTerms(rel(p), 'file');
}
for (const d of dirs) nameTerms(rel(d), 'folder');
function nameTerms(r, what) {
  let dec = r; try { dec = decodeURIComponent(r); } catch (e) { /* not URL-encoded */ }
  for (const t of terms) {
    for (const s of new Set([r, dec])) {
      t.re.lastIndex = 0;
      if (t.re.test(s)) { fail('private-term', r, 0, `${what} name holds a private term ${mask(t.term)} [${t.source}]`); break; }
    }
  }
}
// Archives and backup files.
const ARCHIVE_READ = /\.(gz|tgz|br|zip|apk|aab|jar|war|ipa|xpi|tar)$/i;
const ARCHIVE_NOREAD = /\.(bz2|tbz2?|xz|txz|7z|rar|zst|lz|lzma|lz4|z|cab|dmg|iso|sit|sitx|cpio|arj)$/i;
const BACKUP = /(\.(bak|orig|old|rej|swp|swo|swn|tmp|temp|sav|backup|bk|copy|prev)$)|(~$)|(^#.*#$)|(^\.#)|(\.(bak|orig|old)\.[^.]+$)|( copy( \d+)?(\.[^.]+)?$)/i;
for (const p of files) {
  const r = rel(p), n = basename(p);
  if (ARCHIVE_NOREAD.test(n)) fail('archive', r, 0, 'an archive preflight cannot unpack, so it cannot be checked; unpack it or leave it out');
  else if (ARCHIVE_READ.test(n) && !allowListed(r)) fail('archive', r, 0, 'archive in the output; list it in .vibe/preflight-allow.txt if it is meant to ship (its contents are still checked)');
  else if (BACKUP.test(n) && !allowListed(r)) fail('backup', r, 0, 'backup or editor copy in the output; delete it, or list it in .vibe/preflight-allow.txt');
}

// ---------- content patterns ----------
const SECRET_RES = [
  [/-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----/g, 'private-key block'],
  [/\bAKIA[0-9A-Z]{16}\b/g, 'AWS access key id'],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,}\b/g, 'GitHub token'],
  [/\bgithub_pat_[A-Za-z0-9_]{22,}\b/g, 'GitHub token'],
  [/\bglpat-[A-Za-z0-9_-]{20,}\b/g, 'GitLab token'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, 'Slack token'],
  [/\b(?:sk|rk)_live_[0-9a-zA-Z]{16,}\b/g, 'Stripe secret key'],
  [/\bsk-ant-[A-Za-z0-9_-]{20,}/g, 'Anthropic API key'],
  [/\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/g, 'OpenAI-style API key'],
  [/\bnpm_[A-Za-z0-9]{36}\b/g, 'npm token'],
  [/\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}/g, 'SendGrid key'],
  [/\b(?:vercel|vc)_[A-Za-z0-9]{24,}\b/g, 'Vercel token'],
  [/https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/]+/g, 'Slack webhook'],
  [/https:\/\/discord(?:app)?\.com\/api\/webhooks\/[0-9]+\/[A-Za-z0-9_-]+/g, 'Discord webhook'],
  [/(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis):\/\/[^\s:'"@/]+:[^\s'"@/]+@/g, 'database URL with a password'],
];
const GENERIC_SECRET = /["']?\b([A-Za-z_]*(?:secret|passwd|password|api_?key|apikey|private_?key|access_?token|auth_?token|client_?secret)[A-Za-z_]*)["']?\s*[:=]\s*["']([^"'\s]{16,})["']/gi;
const PUBLIC_KEYS = [[/\bAIza[0-9A-Za-z_-]{35}\b/g, 'Google/Firebase browser API key (public by design; restrict it by HTTP referrer)']];
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.(eyJ[A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]{16,}/g;
const EMAIL = /[A-Za-z0-9._%+-]+@([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*\.([A-Za-z]{2,24}))\b/g;
const LOCAL = /\b(?:https?|wss?):\/\/(?:localhost|127\.\d{1,3}\.\d{1,3}\.\d{1,3}|0\.0\.0\.0|\[::1\]|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}|169\.254\.\d{1,3}\.\d{1,3}|[A-Za-z0-9-]+\.local)(?=[:/'"\s)?#]|$)/gi;
const PLACEHOLDER = /\{\{[A-Z][A-Z0-9_]*\}\}/g;
const PHONE = /(?<![\d+])(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/g;

function lineOf(text, idx) { let n = 1; for (let i = text.indexOf('\n'); i !== -1 && i < idx; i = text.indexOf('\n', i + 1)) n++; return n; }
function allowedLine(text, idx) {
  const s = text.lastIndexOf('\n', idx) + 1; let e = text.indexOf('\n', idx); if (e === -1) e = text.length;
  return e - s < 2000 && /preflight: allow/.test(text.slice(s, e));
}
function each(re, text, fn) { re.lastIndex = 0; let m; while ((m = re.exec(text))) { if (!allowedLine(text, m.index)) fn(m); if (m[0].length === 0) re.lastIndex++; } }
function snippet(s) { s = s.replace(/\s+/g, ' '); return s.length > 60 ? s.slice(0, 57) + '...' : s; }
function redact(s) { return s.length > 10 ? s.slice(0, 6) + '…' + s.slice(-2) : s.slice(0, 3) + '…'; }

const texts = new Map();
const bytes = (p) => { try { return readFileSync(p); } catch (e) { return null; } };
const seen = new Set();
const failOnce = (check, file, line, detail) => { const k = `${check}|${file}|${line}|${detail}`; if (!seen.has(k)) { seen.add(k); fail(check, file, line, detail); } };

// ---------- reading bytes ----------
// scanBuffer reads one file (or one member of an archive, or one data: URI) as bytes.
// top: a real file in the folder, which gets every text check; members and data: URIs get the
// terms, addresses and secrets checks.
function scanBuffer(r, b, ext, depth, top) {
  if (depth > 4) { failOnce('unreadable', r, 0, 'archives nested more than four deep; not read'); return; }
  const n = r.split('/').pop().toLowerCase();
  // gzip and brotli: read what is inside.
  if (b.length > 2 && b[0] === 0x1f && b[1] === 0x8b) {
    let inner; try { inner = zlib.gunzipSync(b, { maxOutputLength: 1024 * 1048576 }); } catch (e) { failOnce('unreadable', r, 0, 'gzip data that does not unpack; cannot be checked'); return; }
    return scanBuffer(r + '!', inner, extname(n.replace(/\.t?gz$/, n.endsWith('.tgz') ? '.tar' : '')), depth + 1, false);
  }
  if (/\.br$/.test(n)) {
    let inner; try { inner = zlib.brotliDecompressSync(b, { maxOutputLength: 1024 * 1048576 }); } catch (e) { failOnce('unreadable', r, 0, 'brotli data that does not unpack; cannot be checked'); return; }
    return scanBuffer(r + '!', inner, extname(n.slice(0, -3)), depth + 1, false);
  }
  if (b.length > 4 && b.readUInt32LE(0) === 0x04034b50) return scanZip(r, b, depth);
  if (b.length === 0) return;
  const text = asText(b);
  if (text !== null) {
    if (top) texts.set(join(ROOT, r), text);
    checkText(r, text, ext, top);
    return;
  }
  // Binary: metadata regions read in full, payload (pixels, audio, video) as printable runs.
  const { meta, payload } = regions(r, b);
  for (const [s, e] of meta) strictScan(r, b.subarray(s, e));
  for (const [s, e] of payload) runScan(r, b.subarray(s, e), 16);
}

// UTF-8 text (no NUL early on), or UTF-16 with a BOM or the NUL-every-other-byte pattern.
function asText(b) {
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return b.subarray(2).toString('utf16le');
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return swap16(b.subarray(2)).toString('utf16le');
  const head = b.subarray(0, 8000);
  if (!head.includes(0)) return b.toString('utf8');
  let evenZero = 0, oddZero = 0;
  const m = Math.min(head.length & ~1, 4000);
  for (let i = 0; i < m; i += 2) { if (head[i] === 0) evenZero++; if (head[i + 1] === 0) oddZero++; }
  const half = m / 2;
  if (half >= 2 && oddZero / half > 0.6 && evenZero / half < 0.1) return b.toString('utf16le');
  if (half >= 2 && evenZero / half > 0.6 && oddZero / half < 0.1) return swap16(b).toString('utf16le');
  return null;
}
function swap16(b) { const c = Buffer.from(b.subarray(0, b.length & ~1)); c.swap16(); return c; }

// Metadata and payload byte ranges of the binary formats a site ships.
function regions(r, b) {
  const meta = [], payload = [];
  const L = b.length;
  try {
    if (b[0] === 0xff && b[1] === 0xd8) {                                   // JPEG: segments up to the first scan
      let i = 2;
      while (i + 4 <= L && b[i] === 0xff) {
        const mk = b[i + 1];
        if (mk === 0xd8 || mk === 0x01 || (mk >= 0xd0 && mk <= 0xd7)) { i += 2; continue; }
        if (mk === 0xda || mk === 0xd9) break;
        i += 2 + b.readUInt16BE(i + 2);
      }
      meta.push([0, Math.min(i, L)]); payload.push([Math.min(i, L), L]);
      return { meta, payload };
    }
    if (L > 8 && b.readUInt32BE(0) === 0x89504e47) {                         // PNG: every chunk but the pixels
      let i = 8;
      while (i + 8 <= L) {
        const len = b.readUInt32BE(i), type = b.subarray(i + 4, i + 8).toString('latin1');
        const s = i + 8, e = Math.min(s + len, L);
        if (type === 'IDAT' || type === 'fdAT') payload.push([s, e]);
        else { meta.push([s, e]); if (/^(zTXt|iTXt|iCCP)$/.test(type)) inflateInside(r, b.subarray(s, e)); }
        i = e + 4;
      }
      return { meta, payload };
    }
    if (L > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') {
      let i = 12;
      while (i + 8 <= L) {
        const type = b.subarray(i, i + 4).toString('latin1'), len = b.readUInt32LE(i + 4);
        const s = i + 8, e = Math.min(s + len, L);
        (/^(VP8 |VP8L|ALPH|ANMF)$/.test(type) ? payload : meta).push([s, e]);
        i = e + (len & 1);
      }
      return { meta, payload };
    }
    if (L > 12 && b.subarray(4, 8).toString('latin1') === 'ftyp') {          // MP4, MOV, M4A, HEIC, AVIF
      let i = 0;
      while (i + 8 <= L) {
        let size = b.readUInt32BE(i), head = 8;
        const type = b.subarray(i + 4, i + 8).toString('latin1');
        if (size === 1) { size = Number(b.readBigUInt64BE(i + 8)); head = 16; } else if (size === 0) size = L - i;
        if (size < head) { meta.push([i, L]); break; }
        const e = Math.min(i + size, L);
        (type === 'mdat' ? payload : meta).push([i, e]);
        i = e;
      }
      return { meta, payload };
    }
    if (L > 10 && b.subarray(0, 3).toString('latin1') === 'ID3') {          // MP3: the ID3 tag, then audio
      const size = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
      const e = Math.min(10 + size, L);
      meta.push([0, e]);
      if (L - 128 > e && b.subarray(L - 128, L - 125).toString('latin1') === 'TAG') { payload.push([e, L - 128]); meta.push([L - 128, L]); } else payload.push([e, L]);
      return { meta, payload };
    }
    if (L > 44 && b.subarray(0, 4).toString('latin1') === 'wOFF') {         // WOFF: zlib per table
      const num = b.readUInt16BE(12);
      for (let t = 0; t < num; t++) {
        const o = 44 + t * 20, off = b.readUInt32BE(o + 4), comp = b.readUInt32BE(o + 8), orig = b.readUInt32BE(o + 12);
        const data = b.subarray(off, off + comp);
        let tbl = data;
        if (comp !== orig) { try { tbl = zlib.inflateSync(data); } catch (e) { /* stored as is */ } }
        strictScan(r, tbl);
      }
      const mo = b.readUInt32BE(24), ml = b.readUInt32BE(28);
      if (ml) strictScan(r, zlib.inflateSync(b.subarray(mo, mo + ml)));
      return { meta, payload };
    }
    if (L > 48 && b.subarray(0, 4).toString('latin1') === 'wOF2') {         // WOFF2: one brotli stream
      strictScan(r, woff2Tables(b));
      const mo = b.readUInt32BE(28), ml = b.readUInt32BE(32);
      if (ml) strictScan(r, zlib.brotliDecompressSync(b.subarray(mo, mo + ml)));
      return { meta, payload };
    }
  } catch (e) {
    failOnce('unreadable', r, 0, `could not parse this file's format (${e.message}); not checked`);
    return { meta, payload };
  }
  // Anything else: read it all in full when small, as printable runs when large.
  if (L <= 2 * 1048576) meta.push([0, L]); else runScan(r, b, 6);
  return { meta, payload };
}
function woff2Tables(b) {
  const num = b.readUInt16BE(12), compressed = b.readUInt32BE(20), flavor = b.readUInt32BE(4);
  let o = 48;
  const base128 = () => { let v = 0; for (let k = 0; k < 5; k++) { const c = b[o++]; v = v * 128 + (c & 0x7f); if (!(c & 0x80)) return v; } throw new Error('bad UIntBase128'); };
  const u255 = () => { const c = b[o++]; if (c === 253) { const v = b.readUInt16BE(o); o += 2; return v; } if (c === 255) return b[o++] + 253; if (c === 254) return b[o++] + 506; return c; };
  for (let t = 0; t < num; t++) {
    const flags = b[o++], tag = flags & 0x3f, xf = (flags >> 6) & 3;
    if (tag === 63) o += 4;
    base128();
    const glyfLoca = tag === 10 || tag === 11;
    if ((glyfLoca && xf === 0) || (!glyfLoca && xf !== 0)) base128();
  }
  if (flavor === 0x74746366) { o += 4; const fonts = u255(); for (let f = 0; f < fonts; f++) { const nt = u255(); o += 4; for (let k = 0; k < nt; k++) u255(); } }
  return zlib.brotliDecompressSync(b.subarray(o, o + compressed));
}
// Compressed text inside PNG zTXt / iTXt / iCCP chunks: try each zlib header in the first bytes.
function inflateInside(r, chunk) {
  for (let i = 0; i + 2 < chunk.length && i < 300; i++) {
    if (chunk[i] !== 0x78 || ((chunk[i] << 8) | chunk[i + 1]) % 31) continue;
    try { strictScan(r, zlib.inflateSync(chunk.subarray(i))); return; } catch (e) { /* not here */ }
  }
}
// Zip family (.zip, .apk, .jar, .aab ...): every member is read.
function scanZip(r, b, depth) {
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (b.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return failOnce('unreadable', r, 0, 'zip file without a central directory; cannot be checked');
  const count = b.readUInt16LE(eocd + 10), cd = b.readUInt32LE(eocd + 16);
  if (count === 0xffff || cd === 0xffffffff) return failOnce('unreadable', r, 0, 'zip64 archive; preflight cannot read it');
  let o = cd, out = 0;
  for (let k = 0; k < count; k++) {
    if (b.readUInt32LE(o) !== 0x02014b50) return failOnce('unreadable', r, 0, 'damaged zip directory; cannot be checked');
    const flags = b.readUInt16LE(o + 8), method = b.readUInt16LE(o + 10), csize = b.readUInt32LE(o + 20);
    const nl = b.readUInt16LE(o + 28), xl = b.readUInt16LE(o + 30), cl = b.readUInt16LE(o + 32), lho = b.readUInt32LE(o + 42);
    const name = b.subarray(o + 46, o + 46 + nl).toString('utf8');
    o += 46 + nl + xl + cl;
    if (name.endsWith('/')) { nameTerms(`${r}!/${name}`, 'folder'); continue; }
    const mr = `${r}!/${name}`;
    nameTerms(mr, 'file');
    if (flags & 1) { failOnce('unreadable', mr, 0, 'encrypted zip member; cannot be checked'); continue; }
    const start = lho + 30 + b.readUInt16LE(lho + 26) + b.readUInt16LE(lho + 28);
    const raw = b.subarray(start, start + csize);
    let data;
    try { data = method === 0 ? raw : method === 8 ? zlib.inflateRawSync(raw, { maxOutputLength: 1024 * 1048576 }) : null; } catch (e) { data = null; }
    if (!data) { failOnce('unreadable', mr, 0, `zip member stored with method ${method}; cannot be checked`); continue; }
    out += data.length;
    if (out > 2048 * 1048576) return failOnce('unreadable', r, 0, 'unpacks to more than 2 GB; not read');
    scanBuffer(mr, data, extname(name).toLowerCase(), depth + 1, false);
  }
}

// ---------- the checks ----------
// Escapes people and tools put text in: \uXXXX, \u{...}, \xXX, HTML entities, %XX. Two passes
// catch one level of double encoding.
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', commat: '@', period: '.', lowbar: '_', hyphen: '-', dash: '-', sol: '/', colon: ':', num: '#', percnt: '%', plus: '+', equals: '=' };
function decodeEscapes(s) {
  for (let pass = 0; pass < 2; pass++) {
    const before = s;
    s = s.replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, (m, h) => cp(parseInt(h, 16), m))
      .replace(/\\u([0-9a-fA-F]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/\\x([0-9a-fA-F]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16)))
      .replace(/&#[xX]([0-9a-fA-F]{1,6});?/g, (m, h) => cp(parseInt(h, 16), m))
      .replace(/&#(\d{1,7});?/g, (m, d) => cp(parseInt(d, 10), m))
      .replace(/&([a-zA-Z]+);/g, (m, k) => (NAMED[k] !== undefined ? NAMED[k] : m))
      .replace(/(?:%[0-9a-fA-F]{2})+/g, (m) => { try { return decodeURIComponent(m); } catch (e) { return Buffer.from(m.replace(/%/g, ''), 'hex').toString('latin1'); } });
    if (s === before) break;
  }
  return s;
}
function cp(n, m) { try { return String.fromCodePoint(n); } catch (e) { return m; } }

function emailCheck(r, text, lineFn, encoded, found) {
  each(EMAIL, text, (m) => {
    const addr = m[0].toLowerCase(); const domain = m[1].toLowerCase(); const tld = m[2].toLowerCase();
    if (found && found.has(addr)) return;
    if (FILE_TLDS.has(tld)) return;                                     // icon@2x.png and friends
    if (/^[0-9.]+$/.test(addr.split('@')[0]) && /^\d/.test(domain)) return; // version strings like 1.2@3.4
    if (found) found.add(addr);
    const how = encoded ? ' (in an encoded form)' : '';
    if (blockedDomains.some((d) => domain === d || domain.endsWith('.' + d))) return failOnce('email', r, lineFn(m.index), `address on a blocked domain${how}: ${redact(addr)}@…`);
    if (allowEmails.has(addr) || ALLOW_DOMAINS.some((re) => re.test(domain))) return;
    failOnce('email', r, lineFn(m.index), `email address not on the allow-list${how}: ${redact(addr.split('@')[0])}@${domain}`);
  });
}
function countMatches(re, text) { re.lastIndex = 0; let n = 0; let m; while ((m = re.exec(text))) { if (!allowedLine(text, m.index)) n++; if (m[0].length === 0) re.lastIndex++; } return n; }

// Terms, addresses and secrets in one decoded string, plus their encoded forms.
function coreChecks(r, text, lineFn) {
  for (const t of terms) each(t.re, text, (m) => failOnce('private-term', r, lineFn(m.index), `private term ${mask(t.term)} [${t.source}]`));
  const found = new Set();
  emailCheck(r, text, lineFn, false, found);
  for (const [re, what] of SECRET_RES) each(re, text, (m) => failOnce('secret', r, lineFn(m.index), `${what}: ${redact(m[0])}`));
  // Encoded forms: escapes and entities.
  if (/\\u|\\x|&#|&[a-zA-Z]+;|%[0-9a-fA-F]{2}/.test(text)) {
    const dec = decodeEscapes(text);
    if (dec !== text) {
      for (const t of terms) if (countMatches(t.re, dec) > countMatches(t.re, text)) failOnce('private-term', r, 0, `private term ${mask(t.term)} in an escaped form (\\u, \\x, &#, %XX) [${t.source}]`);
      emailCheck(r, dec, () => 0, true, found);
    }
  }
  // Encoded forms: base64 spellings of each term and blocked domain.
  for (const t of terms) for (const f of t.b64) { const i = text.indexOf(f); if (i >= 0 && !allowedLine(text, i)) { failOnce('private-term', r, lineFn(i), `private term ${mask(t.term)} in base64 [${t.source}]`); break; } }
  for (const d of blockedB64) for (const f of d.forms) { const i = text.indexOf(f); if (i >= 0 && !allowedLine(text, i)) { failOnce('email', r, lineFn(i), `blocked email domain ${d.domain.slice(0, 2)}… in base64`); break; } }
}
// Base64 data: URIs are unpacked and read like files.
function dataUris(r, text, depth) {
  const re = /data:([a-z0-9.+\/-]*)[^,"'\s]*;base64,([A-Za-z0-9+\/=_-]{8,})/gi;
  let m, k = 0;
  while ((m = re.exec(text))) {
    let buf; try { buf = Buffer.from(m[2], 'base64'); } catch (e) { continue; }
    scanBuffer(`${r}#data-uri-${++k}`, buf, '', depth + 1, false);
  }
}

// A text file: every check. A member of an archive or a data: URI: terms, addresses and secrets.
function checkText(r, text, ext, top) {
  const lineFn = (i) => lineOf(text, i);
  coreChecks(r, text, lineFn);
  if (/data:[^,]*;base64,/i.test(text)) dataUris(r, text, 0);
  if (!top) return;
  each(GENERIC_SECRET, text, (m) => {
    const v = m[2];
    if (!/[0-9]/.test(v) || !/[A-Za-z]/.test(v) || /^(?:https?:|\/|\.|\$\{|process\.env|import\.meta)/.test(v) || /[{}()<>]/.test(v)) return;
    warn('token', r, lineOf(text, m.index), `"${m[1]}" is set to a literal value (${redact(v)}); move it out of the browser code or mark the line`);
  });
  for (const [re, what] of PUBLIC_KEYS) each(re, text, (m) => warnings.push({ check: 'public-key', file: r, line: lineOf(text, m.index), detail: what }));
  each(JWT, text, (m) => {
    let payload = {};
    try { payload = JSON.parse(Buffer.from(m[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); } catch (e) { /* not JSON */ }
    if (payload.role === 'service_role' || payload.role === 'supabase_admin') fail('secret', r, lineOf(text, m.index), `server-side JWT (role ${payload.role}) in browser files`);
    else if (payload.role === 'anon') warnings.push({ check: 'public-key', file: r, line: lineOf(text, m.index), detail: 'Supabase anon key (public by design; keep row-level security on)' });
    else warn('token', r, lineOf(text, m.index), `JWT in the output: ${redact(m[0])}`);
  });
  each(LOCAL, text, (m) => fail('local-link', r, lineOf(text, m.index), `link to a local address: ${snippet(m[0])}`));
  if (ext !== '.md') each(PLACEHOLDER, text, (m) => fail('placeholder', r, lineOf(text, m.index), `unreplaced ${m[0]}`));
  if (['.html', '.htm', '.json', '.txt', '.md', '.srt', '.vtt', '.csv', '.svg'].includes(ext)) {
    each(PHONE, text, (m) => warn('phone', r, lineOf(text, m.index), `looks like a phone number: ${m[0].slice(0, 3)}…`));
  }
}
// Metadata bytes: read as Latin-1, UTF-8 and UTF-16 (both byte orders, both alignments).
function strictScan(r, b) {
  if (!b || !b.length) return;
  const views = [b.toString('latin1'), b.toString('utf8'), b.toString('utf16le'), b.subarray(1).toString('utf16le'), swap16(b).toString('utf16le'), swap16(b.subarray(1)).toString('utf16le')];
  for (const v of views) coreChecks(r, v, () => 0);
}
// Payload bytes: only runs of at least `min` printable ASCII characters (and the same in UTF-16LE),
// so pixel and audio data do not throw up chance matches.
function runScan(r, b, min) {
  const runs = [];
  let s = -1;
  for (let i = 0; i <= b.length; i++) {
    const c = i < b.length ? b[i] : 0;
    const ok = (c >= 0x20 && c < 0x7f) || c === 9 || c === 10 || c === 13;
    if (ok) { if (s < 0) s = i; } else if (s >= 0) { if (i - s >= min) runs.push(b.toString('latin1', s, i)); s = -1; }
  }
  let w = '';
  for (let i = 0; i + 1 < b.length; i += 2) {
    const c = b[i], z = b[i + 1];
    if (z === 0 && c >= 0x20 && c < 0x7f) w += String.fromCharCode(c);
    else { if (w.length >= min) runs.push(w); w = ''; }
  }
  if (w.length >= min) runs.push(w);
  if (runs.length) coreChecks(r, runs.join('\n'), () => 0);
}

// ---------- read every file ----------
let total = 0;
for (const p of files) {
  let st; try { st = statSync(p); } catch (e) { fail('unreadable', rel(p), 0, `cannot stat: ${e.code || e.message}`); continue; }
  total += st.size;
  if (st.size > opt.warnMb * 1024 * 1024) warn('size', rel(p), 0, `${(st.size / 1048576).toFixed(1)} MB; heavy on mobile data`);
  const ext = extname(p).toLowerCase();
  if (ext === '.map') warn('source-map', rel(p), 0, 'source map ships your original source and comments');
  if (st.size > 1024 * 1048576) { fail('unreadable', rel(p), 0, 'over 1 GB; too big to read, so it cannot be checked'); continue; }
  const b = bytes(p);
  if (!b) { fail('unreadable', rel(p), 0, 'cannot read the file, so it cannot be checked'); continue; }
  if ((ext === '.jpg' || ext === '.jpeg') && hasGps(b)) warn('photo-gps', rel(p), 0, 'photo carries GPS location in its EXIF data');
  scanBuffer(rel(p), b, ext, 0, true);
}
if (total > 50 * 1048576) warn('size', '.', 0, `folder holds ${(total / 1048576).toFixed(0)} MB in all`);

function hasGps(b) {
  // Look for the Exif GPS IFD pointer tag (0x8825) inside the first APP1 segment.
  if (b[0] !== 0xff || b[1] !== 0xd8) return false;
  let i = 2;
  while (i + 4 < b.length && b[i] === 0xff) {
    const marker = b[i + 1]; const len = b.readUInt16BE(i + 2);
    if (marker === 0xe1 && b.subarray(i + 4, i + 10).toString('latin1') === 'Exif\0\0') {
      const seg = b.subarray(i + 10, i + 2 + len);
      const le = seg[0] === 0x49;
      for (let k = 0; k + 1 < seg.length; k++) {
        const tag = le ? seg[k] | (seg[k + 1] << 8) : (seg[k] << 8) | seg[k + 1];
        if (tag === 0x8825) return true;
      }
      return false;
    }
    if (marker === 0xda) break;
    i += 2 + len;
  }
  return false;
}

// ---------- noindex ----------
const htmlFiles = files.filter((p) => /\.html?$/i.test(p));
const vercelPath = join(ROOT, 'vercel.json');
const vercel = existsSync(vercelPath) ? readJson(vercelPath) : null;
if (existsSync(vercelPath) && !vercel) fail('vercel-json', 'vercel.json', 0, 'not valid JSON');
const headerNoindex = !!(vercel && Array.isArray(vercel.headers) && vercel.headers.some((h) =>
  /^\/\(\.\*\)$|^\/:path\*$|^\/\(\.\*\)\?$/.test(h.source || '') &&
  (h.headers || []).some((x) => /^x-robots-tag$/i.test(x.key || '') && /noindex/i.test(x.value || ''))));
const metaNoindex = (t) => /<meta[^>]+name=["']?robots["']?[^>]*content=["'][^"']*noindex/i.test(t) || /<meta[^>]+content=["'][^"']*noindex[^"']*["'][^>]*name=["']?robots/i.test(t);
if (!opt.public) {
  const missing = htmlFiles.filter((p) => !metaNoindex(texts.get(p) || ''));
  if (!headerNoindex && missing.length) {
    for (const p of missing.slice(0, 10)) fail('noindex', rel(p), 0, 'unlisted app: no <meta name="robots" content="noindex"> and no X-Robots-Tag noindex header in vercel.json');
    if (missing.length > 10) fail('noindex', '.', 0, `${missing.length - 10} more pages without noindex`);
  }
  if (!htmlFiles.length) warn('noindex', '.', 0, 'no HTML pages found');
} else {
  for (const p of htmlFiles) if (metaNoindex(texts.get(p) || '')) notes.push(`${rel(p)} carries noindex (fine for public, but it will not show in search)`);
}

// ---------- manifest and icons ----------
function urlToFile(ref, fromFile) {
  if (!ref || /^(?:[a-z]+:)?\/\//i.test(ref) || ref.startsWith('data:')) return null;
  const clean = ref.split(/[?#]/)[0];
  if (clean.startsWith('/')) return join(ROOT, decodeURIComponent(clean));
  return join(dirname(fromFile), decodeURIComponent(clean));
}
function imageSize(p) {
  const b = bytes(p); if (!b || b.length < 24) return null;
  if (b.readUInt32BE(0) === 0x89504e47) return { type: 'png', w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const m = b[i + 1]; const len = b.readUInt16BE(i + 2);
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { type: 'jpeg', w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
      i += 2 + len;
    }
    return null;
  }
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return { type: 'webp', w: 0, h: 0 };
  if (/<svg[\s>]/i.test(b.subarray(0, 2000).toString('utf8'))) return { type: 'svg', w: 0, h: 0 };
  return null;
}
const manifestRefs = new Map();
for (const p of htmlFiles) {
  const t = texts.get(p) || '';
  for (const m of t.matchAll(/<link[^>]+rel=["']?manifest["']?[^>]*>/gi)) {
    const href = (m[0].match(/href=["']?([^"'\s>]+)/i) || [])[1];
    const f = urlToFile(href, p);
    if (!f) continue;
    if (!existsSync(f)) fail('manifest', rel(p), lineOf(t, m.index), `links a manifest that is not in the folder: ${href}`);
    else manifestRefs.set(f, p);
  }
  for (const m of t.matchAll(/<link[^>]+rel=["']?apple-touch-icon["']?[^>]*>/gi)) {
    const href = (m[0].match(/href=["']?([^"'\s>]+)/i) || [])[1];
    const f = urlToFile(href, p);
    if (!f) continue;
    if (!existsSync(f)) fail('icon', rel(p), lineOf(t, m.index), `apple-touch-icon is missing: ${href}`);
    else { const s = imageSize(f); if (s && s.type === 'png' && (s.w !== 180 || s.h !== 180)) warn('icon', rel(f), 0, `apple-touch-icon is ${s.w}x${s.h}; 180x180 is what iPhones use`); }
  }
}
for (const p of files) if (/\.webmanifest$|(^|\/)manifest\.json$/i.test(rel(p)) && !manifestRefs.has(p)) {
  if (/\.webmanifest$/i.test(p)) manifestRefs.set(p, null);
}
if (htmlFiles.length && !manifestRefs.size) notes.push('no web app manifest linked; fine for a plain page, needed for an Android install');
for (const [mf] of manifestRefs) {
  const r = rel(mf);
  const m = readJson(mf);
  if (!m) { fail('manifest', r, 0, 'not valid JSON'); continue; }
  if (!m.name && !m.short_name) fail('manifest', r, 0, 'needs name or short_name');
  if (!m.start_url) fail('manifest', r, 0, 'needs start_url');
  if (!m.display) warn('manifest', r, 0, 'no display mode; "standalone" makes it open like an app');
  if (m.prefer_related_applications === true) fail('manifest', r, 0, 'prefer_related_applications is true; Chrome will not offer the install');
  const icons = Array.isArray(m.icons) ? m.icons : [];
  if (!icons.length) { fail('manifest', r, 0, 'no icons'); continue; }
  const have = new Set();
  let maskable = false;
  for (const ic of icons) {
    const f = ic.src && (ic.src.startsWith('/') ? join(ROOT, ic.src.split(/[?#]/)[0]) : join(dirname(mf), ic.src.split(/[?#]/)[0]));
    if (!f || !existsSync(f)) { fail('manifest', r, 0, `icon file missing: ${ic.src}`); continue; }
    if (String(ic.purpose || '').includes('maskable')) maskable = true;
    const s = imageSize(f);
    if (!s) { fail('manifest', rel(f), 0, 'icon is not a readable PNG, JPEG, WebP or SVG'); continue; }
    const declared = String(ic.sizes || '').split(/\s+/).filter(Boolean);
    if (s.type === 'png' || s.type === 'jpeg') {
      if (s.w !== s.h) fail('manifest', rel(f), 0, `icon is not square: ${s.w}x${s.h}`);
      if (declared.length && !declared.includes(`${s.w}x${s.h}`)) fail('manifest', rel(f), 0, `icon is ${s.w}x${s.h} but the manifest says ${ic.sizes}`);
      have.add(s.w);
    } else if (s.type === 'svg' && declared.includes('any')) {
      have.add('any');
    } else {
      for (const d of declared) { const n = parseInt(d, 10); if (n) have.add(n); }
    }
  }
  if (!have.has(192)) fail('manifest', r, 0, 'needs a 192x192 icon (Android install)');
  if (!have.has(512)) fail('manifest', r, 0, 'needs a 512x512 icon (Android install and splash)');
  if (!maskable) warn('manifest', r, 0, 'no maskable icon; Android will shrink the icon onto a white disc');
}

// ---------- service worker ----------
const swRegs = [];
for (const p of files) {
  const t = texts.get(p); if (!t || !/\.(html?|m?js)$/i.test(p)) continue;
  for (const m of t.matchAll(/serviceWorker\s*\.\s*register\(\s*(["'`])([^"'`]+)\1\s*(?:,\s*\{([^}]*)\})?/g)) {
    swRegs.push({ from: p, src: m[2], opts: m[3] || '', line: lineOf(t, m.index) });
  }
}
// The Service-Worker-Allowed value vercel.json sends for one path, or null. Vercel sources are
// path-to-regexp patterns; ":name*", ":name+" and ":name" become regex, the rest is read as regex.
function swAllowed(path) {
  let val = null;
  for (const h of (vercel && Array.isArray(vercel.headers) ? vercel.headers : [])) {
    let re;
    try { re = new RegExp('^' + String(h.source || '').replace(/:[A-Za-z_]\w*\*/g, '.*').replace(/:[A-Za-z_]\w*\+/g, '.+').replace(/:[A-Za-z_]\w*/g, '[^/]+') + '$'); } catch (e) { continue; }
    if (!re.test(path)) continue;
    for (const x of h.headers || []) if (/^service-worker-allowed$/i.test(x.key || '')) val = String(x.value || '');
  }
  return val;
}
for (const s of swRegs) {
  const r = rel(s.from);
  // A page script's relative URL resolves against the page, so assume the site root for scripts.
  const base = /\.html?$/i.test(s.from) ? '/' + rel(s.from) : '/index.html';
  const url = s.src.startsWith('/') ? s.src : posix.join(posix.dirname(base), s.src);
  const dir = posix.dirname(url.split(/[?#]/)[0]);
  const file = join(ROOT, url.split(/[?#]/)[0]);
  if (!existsSync(file)) fail('service-worker', r, s.line, `registers ${s.src} but ${url} is not in the folder`);
  const scope = (s.opts.match(/scope\s*:\s*["'`]([^"'`]+)/) || [])[1];
  if (dir !== '/') {
    // A worker in a sub-folder controls only that folder, unless the registration asks for a wider
    // scope AND a Service-Worker-Allowed header on that very file permits it.
    const scopePath = scope ? (scope.startsWith('/') ? scope : posix.join(posix.dirname(base), scope)) : null;
    const allowedBy = swAllowed(url.split(/[?#]/)[0]);
    if (!scopePath || scopePath.startsWith(dir + '/')) fail('service-worker', r, s.line, `worker at ${url} can only control ${dir}/; serve it from the site root`);
    else if (allowedBy === null) fail('service-worker', r, s.line, `worker at ${url} asks for scope ${scope}, but no Service-Worker-Allowed header in vercel.json applies to ${url}`);
    else if (!scopePath.startsWith(allowedBy)) fail('service-worker', r, s.line, `worker at ${url} asks for scope ${scope}; its Service-Worker-Allowed header permits only ${allowedBy}`);
  }
  if (scope && scope !== '/' && scope !== './' && !scope.startsWith('/?')) warn('service-worker', r, s.line, `scope is ${scope}; pages outside it get no offline copy`);
}
for (const p of files) {
  const n = basename(p);
  if (/^(sw|service-worker)\.js$/.test(n) && dirname(p) !== ROOT && !swRegs.some((s) => join(ROOT, s.src.replace(/^\.?\//, '')) === p)) {
    warn('service-worker', rel(p), 0, 'service worker file outside the site root (not registered from there)');
  }
}

// ---------- report ----------
const result = {
  ok: failures.length === 0, folder: ROOT, mode: opt.public ? 'public' : 'unlisted', app: APP,
  terms: { file: termsFile && existsSync(termsFile) ? termsFile : null, count: terms.length },
  scanned_files: files.length, failures, warnings, notes,
};
if (opt.json) {
  console.log(JSON.stringify(result, null, 2));
} else {
  const where = (x) => `${x.file}${x.line ? ':' + x.line : ''}`;
  console.log(`preflight ${result.ok ? 'PASS' : 'FAIL'}: ${files.length} files, ${failures.length} failure(s), ${warnings.length} warning(s) [${result.mode}] ${ROOT}`);
  console.log(`  terms: ${terms.length} (${result.terms.file ? 'app list found' : 'no app list'}${config.blocked_terms ? ' + config' : ''})`);
  for (const x of failures.slice(0, 60)) console.log(`  FAIL ${x.check.padEnd(15)} ${where(x)}  ${x.detail}`);
  if (failures.length > 60) console.log(`  ... ${failures.length - 60} more failures (use --json)`);
  for (const x of warnings.slice(0, 30)) console.log(`  warn ${x.check.padEnd(15)} ${where(x)}  ${x.detail}`);
  if (warnings.length > 30) console.log(`  ... ${warnings.length - 30} more warnings (use --json)`);
  for (const n of notes) console.log(`  note ${n}`);
}
process.exit(result.ok ? 0 : 1);
