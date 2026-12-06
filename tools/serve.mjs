#!/usr/bin/env node
// serve.mjs: static server for a built app, no dependencies.
//
//   node tools/serve.mjs --dir dist                 http://127.0.0.1:5170/ (next free port if taken)
//   node tools/serve.mjs --dir dist --lan           also on the Wi-Fi address, with a QR code for the phone
//   node tools/serve.mjs --dir dist --port 8080 --json
//
// Single-page-app fallback: a path with no file extension that matches no file gets /index.html.
// Never lists a folder, never serves dotfiles (except /.well-known/), never leaves the served folder.
// --lan never shares an app root: it needs dist/ or an explicit --dir, and when the folder it is given
// is an app root (it holds .vibe/ or CLAUDE.md) it serves only what deploy-vercel.sh would upload.
// Key, keystore and credential files are never served on the LAN.
// Content types cover .webmanifest and .apk. Range requests work (video, APK resume).
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.srt': 'text/plain; charset=utf-8',
  '.vtt': 'text/vtt; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
  '.zip': 'application/zip',
  '.apk': 'application/vnd.android.package-archive',
  '.aab': 'application/octet-stream',
};

// Files that are not part of a site: the same list deploy-vercel.sh leaves out of an app folder.
const NOT_SITE_DIRS = new Set(['node_modules', 'docs', 'tools', 'showcase', 'src', 'scripts', 'design', 'test', 'tests', 'android', 'ios']);
const NOT_SITE_FILE = /\.md$|^package(-lock)?\.json$|^tsconfig.*\.json$|\.config\.|\.(zip|log)$/i;
const SECRET_FILE = /\.(pem|key|p12|pfx|keystore|jks|mobileprovision|p8)$|^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$|^credentials(\.json)?$|^service[-_]?account.*\.json$/i;
export function isAppRoot(dir) { return fs.existsSync(path.join(dir, '.vibe')) || fs.existsSync(path.join(dir, 'CLAUDE.md')); }

export function createServer({ dir, spa = true, log = null, siteOnly = false, noSecrets = false } = {}) {
  const base = fs.realpathSync(path.resolve(dir));
  const inside = (p) => p === base || p.startsWith(base + path.sep);
  return http.createServer((req, res) => {
    const done = (code, headers, body) => {
      res.writeHead(code, headers);
      res.end(req.method === 'HEAD' ? undefined : body);
      if (log) log(code, req.method, req.url);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') return done(405, { allow: 'GET, HEAD' }, 'method not allowed');
    let rel;
    try {
      rel = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch {
      return done(400, { 'content-type': 'text/plain' }, 'bad request');
    }
    if (rel.includes('\0')) return done(400, { 'content-type': 'text/plain' }, 'bad request');
    const segs = rel.split('/').filter(Boolean);
    if (segs.some((s) => s === '..')) return done(403, { 'content-type': 'text/plain' }, 'forbidden');
    // dotfiles (.env, .git, .vercel) are settings, not site content; /.well-known/ is the exception (assetlinks.json)
    if (segs.some((s, i) => s.startsWith('.') && !(i === 0 && s === '.well-known'))) return done(404, { 'content-type': 'text/plain' }, 'not found');
    if ((siteOnly || noSecrets) && segs.length && SECRET_FILE.test(segs[segs.length - 1])) return done(404, { 'content-type': 'text/plain' }, 'not found');
    if (siteOnly && segs.length && (NOT_SITE_DIRS.has(segs[0]) || segs.includes('node_modules') || (segs.length && NOT_SITE_FILE.test(segs[segs.length - 1])))) return done(404, { 'content-type': 'text/plain' }, 'not found');

    let file = path.join(base, ...segs);
    let st = statSafe(file);
    if (st && st.isDirectory()) {
      file = path.join(file, 'index.html');
      st = statSafe(file);
    }
    if (!st || !st.isFile()) {
      const last = segs[segs.length - 1] || '';
      if (spa && !path.extname(last)) {
        file = path.join(base, 'index.html');
        st = statSafe(file);
      }
      if (!st || !st.isFile()) return done(404, { 'content-type': 'text/plain' }, 'not found');
    }
    // symlinks must not lead out of the folder
    let real;
    try { real = fs.realpathSync(file); } catch { return done(404, { 'content-type': 'text/plain' }, 'not found'); }
    if (!inside(real)) return done(403, { 'content-type': 'text/plain' }, 'forbidden');

    const ext = path.extname(real).toLowerCase();
    const etag = `W/"${st.size}-${Math.round(st.mtimeMs)}"`;
    const headers = {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': 'no-cache',
      etag,
      'accept-ranges': 'bytes',
      'x-content-type-options': 'nosniff',
    };
    if (ext === '.apk') headers['content-disposition'] = `attachment; filename="${path.basename(real)}"`;
    if (req.headers['if-none-match'] === etag && !req.headers.range) {
      res.writeHead(304, { etag, 'cache-control': 'no-cache' }).end();
      if (log) log(304, req.method, req.url);
      return;
    }
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (range && (range[1] !== '' || range[2] !== '')) {
      let start = range[1] === '' ? st.size - Number(range[2]) : Number(range[1]);
      let end = range[1] !== '' && range[2] !== '' ? Number(range[2]) : st.size - 1;
      start = Math.max(0, start);
      end = Math.min(st.size - 1, end);
      if (start > end) return done(416, { 'content-range': `bytes */${st.size}` }, '');
      res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${st.size}`, 'content-length': end - start + 1 });
      if (log) log(206, req.method, req.url);
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(real, { start, end }).pipe(res);
      return;
    }
    res.writeHead(200, { ...headers, 'content-length': st.size });
    if (log) log(200, req.method, req.url);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(real).pipe(res);
  });
}

function statSafe(p) {
  try { return fs.statSync(p); } catch { return null; }
}

// Listen on `port`; when it is taken, try the next ones (up to 20), then any free port.
export function listen(server, port = 0, host = '127.0.0.1') {
  const tryPort = (p) => new Promise((resolve, reject) => {
    const onErr = (e) => { server.off('listening', onOk); reject(e); };
    const onOk = () => { server.off('error', onErr); resolve(server.address().port); };
    server.once('error', onErr);
    server.once('listening', onOk);
    server.listen(p, host);
  });
  return (async () => {
    if (!port) return tryPort(0);
    for (let p = port; p < port + 20; p++) {
      try { return await tryPort(p); } catch (e) { if (e.code !== 'EADDRINUSE' && e.code !== 'EACCES') throw e; }
    }
    return tryPort(0);
  })();
}

// The Wi-Fi (or wired) IPv4 address a phone on the same network can reach. Prefers en0.
export function lanAddress() {
  const ifs = os.networkInterfaces();
  const pick = [];
  for (const [name, list] of Object.entries(ifs)) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal) continue;
      if (/^169\.254\./.test(a.address)) continue;
      pick.push({ name, address: a.address });
    }
  }
  pick.sort((a, b) => rank(a.name) - rank(b.name));
  return pick[0] ? pick[0].address : null;
}
function rank(n) {
  if (n === 'en0') return 0;
  if (/^en\d/.test(n)) return 1;
  if (/^(bridge|utun|awdl|llw|vmnet|docker)/.test(n)) return 9;
  return 5;
}

const HELP = `serve.mjs: serve a built app folder.

  node tools/serve.mjs --dir <folder> [--port 5170] [--lan] [--no-spa] [--quiet] [--json]

  --dir     folder to serve (default: dist if it exists, else the current folder)
  --port    port to try first; the next free one is used when it is taken (default 5170)
  --lan     listen on every interface and print the Wi-Fi address with a QR code,
            so a phone on the same Wi-Fi can open the build. Needs dist/ or an explicit
            --dir; given an app root (with .vibe/ or CLAUDE.md) it serves only the site
            files deploy-vercel.sh would upload. Key and keystore files are never served
  --no-spa  answer 404 for unknown paths instead of falling back to /index.html
  --quiet   do not log each request
  --json    print one JSON line {url, lanUrl, port, dir} instead of the text banner

Stops with Ctrl-C.`;

async function main() {
  const { parseArgs } = await import('./lib/pw.mjs');
  let a;
  try { a = parseArgs(process.argv.slice(2), { bool: ['lan', 'no-spa', 'quiet', 'json', 'help'] }); } catch (e) { console.error(e.message); process.exit(2); }
  if (a.help || a._.includes('-h')) { console.log(HELP); return; }
  const explicit = a.dir || a._[0];
  if (a.lan && !explicit && !fs.existsSync('dist')) {
    console.error('serve.mjs: --lan shares the folder with everyone on this Wi-Fi, and there is no dist/ here.\n  Build first, or name the site folder: node tools/serve.mjs --lan --dir <site folder>');
    process.exit(2);
  }
  const dir = path.resolve(explicit || (fs.existsSync('dist') ? 'dist' : '.'));
  if (!statSafe(dir) || !statSafe(dir).isDirectory()) { console.error(`serve.mjs: no such folder ${dir}`); process.exit(2); }
  const quiet = a.quiet || a.json;
  const siteOnly = !!a.lan && isAppRoot(dir);
  if (siteOnly && !a.json) console.log('note: this is an app root; on the LAN only the site files are served (no docs/, tools/, src/, *.md, keys)');
  const server = createServer({ dir, spa: !a['no-spa'], siteOnly, noSecrets: !!a.lan, log: quiet ? null : (code, m, u) => console.log(code, m, u) });
  const host = a.lan ? '0.0.0.0' : '127.0.0.1';
  let port;
  try { port = await listen(server, Number(a.port || 5170), host); } catch (e) { console.error(`serve.mjs: ${e.message}`); process.exit(1); }
  const url = `http://127.0.0.1:${port}/`;
  const ip = a.lan ? lanAddress() : null;
  const lanUrl = ip ? `http://${ip}:${port}/` : null;
  if (a.json) {
    console.log(JSON.stringify({ url, lanUrl, port, dir }));
  } else {
    console.log(`Serving ${dir}`);
    console.log(`On this Mac:  ${url}`);
    if (a.lan) {
      if (!lanUrl) {
        console.log('No Wi-Fi address found. Is Wi-Fi on?');
      } else {
        console.log(`On the phone: ${lanUrl}   (same Wi-Fi; plain http, so no install prompt or service worker)`);
        const { encode, toTerminal } = await import('./qr.mjs');
        console.log(toTerminal(encode(lanUrl)));
      }
    }
    console.log('Ctrl-C to stop.');
  }
  const stop = () => server.close(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
