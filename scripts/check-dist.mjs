// Checks dist/ after a build. Run: node scripts/check-dist.mjs
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { loadEnv } from 'vite';

let failed = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) failed++; };
const read = (p) => JSON.parse(readFileSync(p, 'utf8'));

for (const f of ['index.html', 'sw.js', 'manifest.webmanifest', 'install.html', 'vercel.json']) ok(existsSync(join('dist', f)), `dist/${f} exists`);

const v = read('dist/vercel.json');
const keys = (v.headers || []).flatMap((h) => h.headers.map((x) => x.key));
for (const k of ['X-Robots-Tag', 'X-Content-Type-Options', 'Referrer-Policy', 'Cache-Control', 'Service-Worker-Allowed']) ok(keys.includes(k), `vercel.json keeps header ${k}`);

function spaRule(j) { return (j.rewrites || []).find((r) => r.destination === '/index.html'); }
function matches(rule, path) { return new RegExp('^' + rule.source.replace(/\(\?!/g, '(?!') + '$').test(path); }
const spa = spaRule(v);
ok(!!spa, 'single-page rewrite present');
if (spa) {
  for (const p of ['/api/vision', '/assets/index-abc.js', '/__/auth/handler', '/icon-192.png', '/install.html', '/sw.js']) ok(!matches(spa, p), `fallback leaves ${p} alone`);
  for (const p of ['/garden', '/plants/monstera', '/garden/plant/abc123', '/']) ok(p === '/' || matches(spa, p), `fallback serves ${p}`);
}
// The build reads the project id the way vite does (.env files, the shell wins), so the check does too.
const builtId = (loadEnv('production', process.cwd(), 'VITE_').VITE_FIREBASE_PROJECT_ID || '').trim();
const builtProxy = (v.rewrites || []).find((r) => r.source.startsWith('/__/auth/'));
if (builtId) ok(!!builtProxy && builtProxy.destination === `https://${builtId}.firebaseapp.com/__/auth/:path*`, 'auth proxy present for the project id in the env files');
else ok(!builtProxy, 'no auth proxy without a project id');

// With a project id the build must add the auth proxy rewrite (runs postbuild.mjs into a scratch copy of the relevant files).
const probe = spawnSync(process.execPath, ['scripts/postbuild.mjs'], { env: { ...process.env, VITE_FIREBASE_PROJECT_ID: 'demo-x' }, encoding: 'utf8' });
ok(probe.status === 0, 'postbuild.mjs runs again with VITE_FIREBASE_PROJECT_ID=demo-x');
const v2 = read('dist/vercel.json');
const proxy = (v2.rewrites || [])[0];
ok(!!proxy && proxy.source === '/__/auth/:path*' && proxy.destination === 'https://demo-x.firebaseapp.com/__/auth/:path*', 'auth proxy rewrite is first when the project id is set');
ok((v2.rewrites || []).some((r) => r.destination === '/index.html'), 'single-page rewrite still present with the project id');
// Put the file back as the real build wrote it.
const restore = spawnSync(process.execPath, ['scripts/postbuild.mjs'], { env: { ...process.env }, encoding: 'utf8' });
ok(restore.status === 0 && JSON.stringify(read('dist/vercel.json')) === JSON.stringify(v), 'dist/vercel.json restored as the build wrote it');

// Every file in dist/assets/ is in the PRECACHE list.
const sw = readFileSync('dist/sw.js', 'utf8');
const m = sw.match(/const PRECACHE = \[([\s\S]*?)\];/);
const list = m ? [...m[1].matchAll(/'([^']+)'|"([^"]+)"/g)].map((x) => x[1] || x[2]) : [];
function walk(d) { return readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; }); }
const assets = existsSync('dist/assets') ? walk('dist/assets').map((p) => '/' + p.slice(5)) : [];
ok(assets.length > 0, `dist/assets has ${assets.length} files`);
const missing = assets.filter((a) => !list.includes(a));
ok(missing.length === 0, missing.length ? `missing from PRECACHE: ${missing.join(', ')}` : 'every file in dist/assets is in PRECACHE');
ok(/const VERSION = 'v-dev';/.test(sw), "dist/sw.js keeps const VERSION = 'v-dev';");

console.log(failed ? `\n${failed} check(s) failed` : '\nall checks passed');
process.exit(failed ? 1 : 0);
