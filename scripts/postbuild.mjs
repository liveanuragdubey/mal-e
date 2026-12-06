// Runs after `vite build`: bundles the server function into dist/api, writes dist/vercel.json,
// and adds every built asset to the precache list of dist/sw.js.
import { build } from 'esbuild';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadEnv } from 'vite';

const dist = 'dist';
if (!existsSync(dist)) { console.error('postbuild: dist/ missing, run vite build first'); process.exit(1); }

// 1. The server function.
if (existsSync('api-src/vision.ts')) {
  mkdirSync(join(dist, 'api'), { recursive: true });
  await build({
    entryPoints: ['api-src/vision.ts'],
    outfile: join(dist, 'api/vision.mjs'),
    bundle: true, format: 'esm', platform: 'node', target: 'node22',
  });
  console.log('postbuild: bundled dist/api/vision.mjs');
} else {
  console.log('postbuild: no api-src/vision.ts, function skipped');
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

// 3. Precache every built asset in dist/sw.js (public/sw.js keeps the kit's list).
function walk(dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
const assetsDir = join(dist, 'assets');
const files = existsSync(assetsDir) ? walk(assetsDir).map((p) => '/' + p.slice(dist.length + 1).split('\\').join('/')).sort() : [];
const swPath = join(dist, 'sw.js');
let sw = readFileSync(swPath, 'utf8');
sw = sw.replace(/^ {2}"\/assets\/[^\n]*\n/gm, '');   // idempotent: drop entries from an earlier run
const marker = 'const PRECACHE = [\n';
if (!sw.includes(marker)) { console.error('postbuild: PRECACHE array not found in dist/sw.js'); process.exit(1); }
sw = sw.replace(marker, marker + files.map((f) => `  ${JSON.stringify(f)},\n`).join(''));
writeFileSync(swPath, sw);
console.log(`postbuild: ${files.length} assets added to the precache list`);
