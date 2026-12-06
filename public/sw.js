/* vibe-app service worker. Copy to the site root (it must be served from "/" so its scope covers the app).
 *
 * Trade-offs, in short:
 * - Pages are network first (with a 4 s timeout), so a phone online always gets the newest HTML.
 *   The price is one network round trip per open; offline it falls back to the last copy.
 * - Hashed assets (/assets/name-abc123.js) are cache first. Their names change when their content
 *   does, so a cached copy is never stale. Other same-origin files (icons, manifest) are served from
 *   the cache and refreshed in the background.
 * - A new version installs quietly and waits. register-sw.js lets it take over only on a fresh open
 *   before the person has touched or typed anything, then reloads once and tells the page. Coming
 *   back to the app from another app is not an open: the page is told an update is waiting and
 *   nothing reloads. A stale copy cannot trap anyone: the HTML is always fresh.
 * - Range requests (video, audio, APK resume) go straight to the network and are never cached:
 *   the Cache API cannot store a 206.
 * - The query string is part of the cache key, so /data.json?v=2 never gets the copy saved for ?v=1.
 * - Kill switch: deploy this file with KILL = true and put data-vibe-sw="off" on each page's <html>.
 *   Every phone that opens the app drops all caches, unregisters the worker and reloads from the
 *   network. For one phone only, open any page with ?sw=off.
 * - Cross-origin requests and anything other than GET are left alone.
 *
 * deploy-vercel.sh rewrites the VERSION line on every deploy. A changed byte makes the browser
 * install the new worker; the old caches are deleted when it activates.
 */
const VERSION = 'v-dev';
const KILL = false;

const PREFIX = 'vibe-';
const PAGES = PREFIX + 'pages-' + VERSION;
const ASSETS = PREFIX + 'assets-' + VERSION;
const STATIC = PREFIX + 'static-' + VERSION;
const KEEP = [PAGES, ASSETS, STATIC];

// Files fetched at install so the app opens offline after one visit. Missing ones are skipped.
const PRECACHE = [
  '/',
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
  '/favicon-48.png',
];

const NETWORK_TIMEOUT_MS = 4000;
// Hashed: anything under /assets/ (Vite's output), or a name like app.3f9a1c2b.js / index-BXr3a9Qd.css
// (a run of 8+ letters and digits holding at least one digit, just before the extension).
const HASHED = /^\/assets\/|[.-](?=[0-9a-zA-Z_]*[0-9])[0-9a-zA-Z_]{8,}\.(?:js|mjs|css|woff2?|png|jpe?g|webp|avif|svg|gif|mp4|webm|json|wasm)$/;

self.addEventListener('install', (event) => {
  if (KILL) {
    self.skipWaiting();
    return;
  }
  event.waitUntil((async () => {
    const pages = await caches.open(PAGES);
    const statics = await caches.open(STATIC);
    const assets = await caches.open(ASSETS);
    const put = async (url) => {
      try {
        const res = await fetch(new Request(url, { cache: 'reload' }));
        if (!res.ok) return null;
        const path = new URL(url, self.location.href).pathname;
        const cache = url === '/' || path.endsWith('.html') ? pages : HASHED.test(path) ? assets : statics;
        await cache.put(url, res.clone());
        return res;
      } catch (e) { return null; /* offline at install: skip this file */ }
    };
    const results = await Promise.all(PRECACHE.map(put));
    // Also save what the start page itself loads (its scripts, styles, images), so the first
    // visit is enough to open offline. Lazy-loaded chunks are saved the first time they are used.
    const start = results[0];
    if (start) {
      const html = await start.text();
      const refs = new Set();
      for (const m of html.matchAll(/(?:src|href)\s*=\s*["']([^"'#]+)["']/g)) {
        const u = new URL(m[1], self.location.origin + '/');
        if (u.origin === self.location.origin && /\.(?:m?js|css|png|jpe?g|webp|avif|svg|ico|woff2?|webmanifest|json)$/.test(u.pathname) &&
            u.pathname !== '/sw.js' && !PRECACHE.includes(u.pathname)) refs.add(u.pathname + u.search);
      }
      await Promise.all([...refs].map(put));
    }
  })());
  // No skipWaiting here: the page decides when the new version takes over (see register-sw.js).
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    if (KILL) {
      await Promise.all(names.filter((n) => n.startsWith(PREFIX)).map((n) => caches.delete(n)));
      await self.registration.unregister();
      const list = await self.clients.matchAll({ type: 'window' });
      for (const c of list) {
        c.postMessage({ type: 'vibe-sw-killed' });
        try { c.navigate(c.url); } catch (e) { /* some browsers refuse; the page reloads itself */ }
      }
      return;
    }
    await Promise.all(names.filter((n) => n.startsWith(PREFIX) && !KEEP.includes(n)).map((n) => caches.delete(n)));
    await self.clients.claim();
    const list = await self.clients.matchAll({ type: 'window' });
    for (const c of list) c.postMessage({ type: 'vibe-sw-activated', version: VERSION });
  })());
});

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'vibe-sw-skip-waiting') self.skipWaiting();
  if (data.type === 'vibe-sw-version' && event.source) event.source.postMessage({ type: 'vibe-sw-version', version: VERSION });
});

self.addEventListener('fetch', (event) => {
  if (KILL) return;
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/__/')) return;   // function and auth proxy: network only
  if (url.pathname === '/sw.js' || url.pathname === '/register-sw.js') return;
  if (url.searchParams.get('sw') === 'off') return;
  if (req.headers.has('range')) return;          // media and resumable downloads: network only

  if (req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html')) {
    event.respondWith(networkFirst(event, req));
  } else if (HASHED.test(url.pathname)) {
    event.respondWith(cacheFirst(req));
  } else {
    event.respondWith(staleWhileRevalidate(event, req));
  }
});

async function networkFirst(event, req) {
  const cache = await caches.open(PAGES);
  const network = fetch(req).then((res) => {
    if (res.ok && res.type === 'basic') {
      const copy = res.clone();
      event.waitUntil(cache.put(req, copy));
    }
    return res;
  });
  try {
    return await Promise.race([
      network,
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), NETWORK_TIMEOUT_MS)),
    ]);
  } catch (e) {
    const hit = (await cache.match(req, { ignoreSearch: true })) || (await cache.match('/'));
    if (hit) return hit;
    try { return await network; } catch (e2) {
      return new Response('<!doctype html><meta name="viewport" content="width=device-width"><title>Offline</title>' +
        '<p style="font:17px system-ui;padding:24px">You are offline and this page has not been saved yet. Try again when you have a connection.</p>',
        { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    }
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(ASSETS);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.status === 200 && res.type === 'basic') await cache.put(req, res.clone()).catch(() => {});
  return res;
}

async function staleWhileRevalidate(event, req) {
  const cache = await caches.open(STATIC);
  // The query string counts: a cache-busting ?v=2 must not get the copy stored for ?v=1.
  const hit = await cache.match(req);
  const network = fetch(req).then((res) => {
    if (res.status === 200 && res.type === 'basic') return cache.put(req, res.clone()).then(() => res, () => res);
    return res;
  });
  if (hit) {
    event.waitUntil(network.catch(() => {}));
    return hit;
  }
  return network;
}
