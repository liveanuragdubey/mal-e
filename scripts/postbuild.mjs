// Runs after `vite build`: bundles the server function into dist/api, writes dist/vercel.json,
// and adds every built asset except the catalogue photos to the precache list of dist/sw.js.
import { build } from 'esbuild';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { loadEnv } from 'vite';

const dist = 'dist';
if (!existsSync(dist)) { console.error('postbuild: dist/ missing, run vite build first'); process.exit(1); }

// 1. The server functions: /api/vision (Photo help) and /api/feedback (Settings, Feedback).
// Two public service addresses must ship inside the feedback function: Google's token-signing account (its
// key address) and Resend's test sender (the default From). They are nobody's personal address, so their
// lines carry preflight's own exception marker; any other address in a bundle still fails preflight.
const PUBLIC_SERVICE_ADDRESSES = ['securetoken@system.gserviceaccount.com', 'onboarding@resend.dev'];
function markPublicAddresses(file) {
  const lines = readFileSync(file, 'utf8').split('\n');
  const marked = lines.map((l) => (PUBLIC_SERVICE_ADDRESSES.some((a) => l.includes(a)) ? `${l} // preflight: allow (public service address)` : l));
  writeFileSync(file, marked.join('\n'));
}
for (const name of ['vision', 'feedback']) {
  if (existsSync(`api-src/${name}.ts`)) {
    mkdirSync(join(dist, 'api'), { recursive: true });
    await build({
      entryPoints: [`api-src/${name}.ts`],
      outfile: join(dist, `api/${name}.mjs`),
      bundle: true, format: 'esm', platform: 'node', target: 'node22',
    });
    markPublicAddresses(join(dist, `api/${name}.mjs`));
    console.log(`postbuild: bundled dist/api/${name}.mjs`);
  } else {
    console.log(`postbuild: no api-src/${name}.ts, function skipped`);
  }
}

// 2. vercel.json: the kit's file (copied here so the build does not depend on the kit folder) plus rewrites.
const base = {
  framework: null,
  cleanUrls: false,
  trailingSlash: false,
  headers: [
    { source: '/(.*)', headers: [
      { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'Referrer-Policy', value: 'same-origin' },
    ] },
    { source: '/((?!assets/).*)', headers: [{ key: 'Cache-Control', value: 'no-cache' }] },
    { source: '/assets/(.*)', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
    { source: '/sw.js', headers: [
      { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
      { key: 'Service-Worker-Allowed', value: '/' },
    ] },
    { source: '/(.*)\\.webmanifest', headers: [
      { key: 'Content-Type', value: 'application/manifest+json' },
      { key: 'Cache-Control', value: 'no-cache' },
    ] },
    { source: '/(.*)\\.apk', headers: [
      { key: 'Content-Type', value: 'application/vnd.android.package-archive' },
      { key: 'Content-Disposition', value: 'attachment' },
      { key: 'Cache-Control', value: 'no-cache' },
    ] },
  ],
};
const rewrites = [];
// Same source as `vite build`: .env, .env.local, .env.production(.local); a variable set in the shell wins.
const projectId = (loadEnv('production', process.cwd(), 'VITE_').VITE_FIREBASE_PROJECT_ID || '').trim();
if (projectId) {
  rewrites.push({ source: '/__/auth/:path*', destination: `https://${projectId}.firebaseapp.com/__/auth/:path*` });
}
rewrites.push({ source: '/((?!api/|assets/|__/|.*\\.[a-zA-Z0-9]+$).*)', destination: '/index.html' });
writeFileSync(join(dist, 'vercel.json'), JSON.stringify({ ...base, rewrites }, null, 2) + '\n');
console.log(`postbuild: wrote dist/vercel.json (${rewrites.length} rewrites)`);

// 3. Precache every built asset in dist/sw.js (public/sw.js keeps the kit's list), except the
// catalogue photos: the worker saves each photo the first time it is shown, so a first visit
// fetches the app's code and no photo. A built file is a catalogue photo when its bytes equal a
// file in the photo folder (Vite copies them unchanged under a hashed name).
function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const PHOTO_DIR = 'src/catalog/photos/img';
const digest = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const photoHashes = new Set(existsSync(PHOTO_DIR) ? walk(PHOTO_DIR).map(digest) : []);
const assetsDir = join(dist, 'assets');
const built = existsSync(assetsDir) ? walk(assetsDir) : [];
const toUrl = (p) => '/' + p.slice(dist.length + 1).split('\\').join('/');
const photos = built.filter((p) => photoHashes.has(digest(p)));
const files = built.filter((p) => !photos.includes(p)).map(toUrl).sort();
const swPath = join(dist, 'sw.js');
let sw = readFileSync(swPath, 'utf8');
sw = sw.replace(/^ {2}"\/assets\/[^\n]*\n/gm, '');   // idempotent: drop entries from an earlier run
const marker = 'const PRECACHE = [\n';
if (!sw.includes(marker)) { console.error('postbuild: PRECACHE array not found in dist/sw.js'); process.exit(1); }
sw = sw.replace(marker, marker + files.map((f) => `  ${JSON.stringify(f)},\n`).join(''));
writeFileSync(swPath, sw);
console.log(`postbuild: ${files.length} assets added to the precache list, ${photos.length} catalogue photos left to the photo cache`);
