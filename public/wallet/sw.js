// ScryptScan Wallet service worker, scope /wallet/. Caches the app shell only; API calls
// (other origins) always go to the network and are never stored.
const V = '44c60d996a';
const CACHE = `ssw-shell-${V}`;
const SHELL = ['./', `./app.js?v=${V}`, `./wallet.css?v=${V}`, './wallet.webmanifest', '/logo.svg', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('ssw-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const inScope = url.pathname.startsWith('/wallet/') || ['/logo.svg', '/icon-192.png', '/icon-512.png'].includes(url.pathname);
  if (!inScope) return;
  if (e.request.mode === 'navigate') {
    // Network first for the page so updates land quickly; cached shell when offline.
    e.respondWith(
      fetch(e.request)
        .then((r) => {
          const copy = r.clone();
          if (r.ok && !r.redirected) caches.open(CACHE).then((c) => c.put('./', copy));
          return r;
        })
        .catch(() => caches.match('./').then((hit) => hit || Response.error())),
    );
    return;
  }
  e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request)));
});
