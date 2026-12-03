// Offline cache for the app shell only. Photos and prices live in IndexedDB, never here.
// Bump VERSION (here and APP_VERSION in app.js) with every release.
const VERSION = 'v10';
const CACHE = `pricesnap-${VERSION}`;
const ASSETS = [
  './', 'index.html', 'styles.css', 'app.js', 'sync.js', 'manifest.webmanifest',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'fonts/josefin-sans-latin.woff2', 'fonts/josefin-sans-latin-ext.woff2', 'fonts/josefin-sans-vietnamese.woff2',
];

// cache: 'reload' skips the browser's HTTP cache (GitHub Pages keeps files for 10 minutes),
// so a new release always installs the files just uploaded.
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

// Network first, always revalidating with the server (no stale HTTP cache);
// fall back to the offline copy when there is no connection.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req.url, { cache: 'no-cache' })
      .then(res => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy));
        }
        return res;
      })
      .catch(() =>
        caches.match(req, { ignoreSearch: true })
          .then(r => r || (req.mode === 'navigate' ? caches.match('index.html') : undefined))),
  );
});
