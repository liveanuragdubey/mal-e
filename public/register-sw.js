/* vibe-app: registers /sw.js and handles updates. Load it on every page: <script src="/register-sw.js" defer></script>
 *
 * How an update reaches a phone:
 * 1. Each open (and each return to the front) asks the server for a new sw.js.
 * 2. A new worker installs in the background and waits.
 * 3. A new version never reloads a page the person is using. It takes over only on a fresh open
 *    (page loaded in the last few seconds) while nothing has been touched or typed; then the page
 *    reloads one time. Coming back from another app is not an open. In every other case the page
 *    gets a "vibe-sw" event {type: 'update-waiting'} (show a notice if you like) and the new
 *    version waits for the next open. Nobody loses what they were typing.
 * 4. After the takeover the page gets a "vibe-sw" event ({type: 'updated', version}) and a small light
 *    "Updated" note shows for 3 s. Turn the note off with <html data-vibe-sw-toast="off">.
 *
 * Escape hatch: open any page with ?sw=off to drop the worker and every cache on that phone.
 * Site-wide: <html data-vibe-sw="off"> (with KILL = true in sw.js) stops registering and clears old workers.
 * Page code can call window.vibeSW.version(), .update(), .off(), .waiting() and .takeUpdate().
 * Mal-E (s47): the shell listens for update-waiting and shows "A new version is ready" with Reload,
 * which calls takeUpdate() and then reloads; a resume after more than an hour away reloads by itself.
 */
(function () {
  'use strict';
  if (!('serviceWorker' in navigator)) return;

  var FRESH_MS = 8000;      // how long after an open an update may still reload the page
  var CHECK_EVERY_MS = 60000;
  var openedAt = Date.now();
  var lastCheck = 0;
  var hadController = !!navigator.serviceWorker.controller;
  var reg = null;
  var touched = false;      // any tap, key or input since this page loaded
  ['pointerdown', 'touchstart', 'keydown', 'input', 'change'].forEach(function (t) {
    document.addEventListener(t, function () { touched = true; }, { capture: true, passive: true });
  });

  function emit(detail) {
    try { window.dispatchEvent(new CustomEvent('vibe-sw', { detail: detail })); } catch (e) { /* old browser */ }
  }
  function ss(get, key, value) {
    try { return get ? sessionStorage.getItem(key) : sessionStorage.setItem(key, value); } catch (e) { return null; }
  }
  // A page counts as freshly opened only within FRESH_MS of loading and before any input.
  function fresh() { return !touched && Date.now() - openedAt < FRESH_MS; }

  function toast(text) {
    if (document.documentElement.getAttribute('data-vibe-sw-toast') === 'off') return;
    var el = document.createElement('div');
    el.setAttribute('role', 'status');
    el.textContent = text;
    // A light card in the app's own tokens (fallbacks for pages without them), above the tab bar.
    el.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);' +
      'bottom:calc(12px + var(--tabbar-h, 0px) + env(safe-area-inset-bottom));max-width:calc(100vw - 32px);' +
      'z-index:2147483647;padding:10px 16px;border-radius:14px;font:600 15px/1.3 var(--font, -apple-system, system-ui, sans-serif);' +
      'background:var(--surface, #fff);color:var(--ink, #17402C);border:1px solid var(--line, #D7EADD);' +
      'box-shadow:0 6px 20px rgba(23,64,44,.14);pointer-events:none';
    (document.body || document.documentElement).appendChild(el);
    setTimeout(function () { el.remove(); }, 3000);
  }

  function off() {
    var jobs = [];
    jobs.push(navigator.serviceWorker.getRegistrations().then(function (rs) {
      return Promise.all(rs.map(function (r) { return r.unregister(); }));
    }));
    if (window.caches) {
      jobs.push(caches.keys().then(function (ks) {
        return Promise.all(ks.filter(function (k) { return k.indexOf('vibe-') === 0; }).map(function (k) { return caches.delete(k); }));
      }));
    }
    return Promise.all(jobs);
  }

  // <html data-vibe-sw="off">: the site-wide kill switch, paired with KILL = true in sw.js.
  // Pages carrying it never register a worker and clear any old one with its caches.
  if (document.documentElement.getAttribute('data-vibe-sw') === 'off') { off(); return; }

  // ?sw=off: kill switch on this phone only.
  if (/[?&]sw=off\b/.test(location.search)) {
    off().then(function () {
      var url = location.pathname + location.search.replace(/([?&])sw=off(&|$)/, '$1').replace(/[?&]$/, '') + location.hash;
      location.replace(url);
    });
    return;
  }

  // After a reload caused by an update, say so once.
  var justUpdated = ss(true, 'vibe-sw-updated');
  if (justUpdated) {
    try { sessionStorage.removeItem('vibe-sw-updated'); } catch (e) { /* ignore */ }
    window.addEventListener('load', function () {
      emit({ type: 'updated', version: justUpdated });
      toast('Updated to the latest version');
    });
  }

  function activate(worker) {
    if (worker) worker.postMessage({ type: 'vibe-sw-skip-waiting' });
  }

  function onWaiting(worker) {
    if (!worker || !hadController) return;   // first install: nothing to replace
    if (fresh()) activate(worker);
    else emit({ type: 'update-waiting' });    // takes over on the next open
  }

  function check() {
    if (!reg || Date.now() - lastCheck < CHECK_EVERY_MS / 6) return;
    lastCheck = Date.now();
    reg.update().catch(function () { /* offline */ });
  }

  navigator.serviceWorker.addEventListener('message', function (e) {
    var d = e.data || {};
    if (d.type === 'vibe-sw-activated' && hadController) {
      var last = Number(ss(true, 'vibe-sw-reloaded-at') || 0);
      if (fresh() && Date.now() - last > 30000) {
        ss(false, 'vibe-sw-reloaded-at', String(Date.now()));
        ss(false, 'vibe-sw-updated', d.version || 'new');
        location.reload();
      } else {
        emit({ type: 'updated', version: d.version });
      }
    }
    if (d.type === 'vibe-sw-killed') {
      var lastK = Number(ss(true, 'vibe-sw-killed-at') || 0);
      if (Date.now() - lastK > 30000) { ss(false, 'vibe-sw-killed-at', String(Date.now())); location.reload(); }
    }
  });

  // When a worker first controls this page, hand it the hashed files the page loaded before
  // that (on the first visit those requests bypassed it), so photos already shown are kept for
  // offline use. The worker decides what to keep and takes them from the HTTP cache where it can.
  function sendSeen() {
    var c = navigator.serviceWorker.controller;
    if (!c || !window.performance || !performance.getEntriesByType) return;
    var urls = [];
    performance.getEntriesByType('resource').forEach(function (e) {
      try {
        var u = new URL(e.name, location.href);
        if (u.origin === location.origin && u.pathname.indexOf('/assets/') === 0 && urls.indexOf(u.pathname) < 0) urls.push(u.pathname);
      } catch (err) { /* not a URL */ }
    });
    if (urls.length) c.postMessage({ type: 'vibe-sw-keep', urls: urls });
  }
  navigator.serviceWorker.addEventListener('controllerchange', sendSeen);

  // Coming back to the front is not an open: the person may be half-way through something.
  // Look for an update, and if one is waiting, tell the page; never take over or reload here.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') return;
    hadController = !!navigator.serviceWorker.controller || hadController;
    if (reg && reg.waiting && hadController) emit({ type: 'update-waiting' });
    check();
  });

  function start() {
    navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).then(function (r) {
      reg = r;
      if (r.waiting) onWaiting(r.waiting);
      r.addEventListener('updatefound', function () {
        var w = r.installing;
        if (!w) return;
        w.addEventListener('statechange', function () {
          if (w.state === 'installed') onWaiting(w);
        });
      });
      lastCheck = Date.now();
    }).catch(function (e) { emit({ type: 'error', message: String(e && e.message || e) }); });
  }

  window.vibeSW = {
    version: function () {
      return new Promise(function (resolve) {
        var c = navigator.serviceWorker.controller;
        if (!c) return resolve(null);
        navigator.serviceWorker.addEventListener('message', function h(e) {
          if (e.data && e.data.type === 'vibe-sw-version') { navigator.serviceWorker.removeEventListener('message', h); resolve(e.data.version); }
        });
        c.postMessage({ type: 'vibe-sw-version' });
        setTimeout(function () { resolve(null); }, 2000);
      });
    },
    update: function () { lastCheck = 0; check(); },
    off: off,
    // True while a new version has installed and waits (the app shows "A new version is ready").
    waiting: function () { return !!(reg && reg.waiting && hadController); },
    // Reload in the app's notice: ask the waiting worker to take over. Resolves true once it controls
    // the page (or after 3 s), false when nothing waits. The caller reloads; the reload then shows the
    // "Updated" note, and the activated message above does not reload a second time.
    takeUpdate: function () {
      var w = reg && reg.waiting;
      if (!w) return Promise.resolve(false);
      ss(false, 'vibe-sw-reloaded-at', String(Date.now()));
      ss(false, 'vibe-sw-updated', 'new');
      return new Promise(function (resolve) {
        var done = false;
        function finish() { if (done) return; done = true; navigator.serviceWorker.removeEventListener('controllerchange', finish); resolve(true); }
        navigator.serviceWorker.addEventListener('controllerchange', finish);
        setTimeout(finish, 3000);
        activate(w);
      });
    },
  };

  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start);
})();
