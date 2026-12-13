const VERSION = "2.0.0";
const CACHE_NAME = "guitar-tabs-" + VERSION;
const ASSETS = [
  '/Tabs/index.html',
  '/Tabs/my-tabs.html',
  '/Tabs/common.js',
  '/Tabs/sync.js',
  '/Tabs/add.js',
  '/Tabs/library.js',
  '/Tabs/play.html',
  '/Tabs/play.js',
  '/Tabs/chords.js',
  '/Tabs/style.css',
  '/Tabs/manifest.json',
  '/Tabs/icon.svg',
  '/Tabs/icon-180.png',
  '/Tabs/icon-192.png',
  '/Tabs/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS).catch(() => {}))
  );
  // Do NOT skipWaiting automatically — wait for user confirmation.
});

self.addEventListener('message', (e) => {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((names) =>
        Promise.all(names.map((name) => name !== CACHE_NAME && caches.delete(name)))
      )
      .then(() => self.clients.claim())
      .then(() =>
        self.clients.matchAll({ includeUncontrolled: true }).then((clients) =>
          clients.forEach((c) => c.postMessage({ type: 'VERSION', version: VERSION }))
        )
      )
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;

  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(e.request, clone));
        }
        return res;
      })
      .catch(() => caches.match(e.request))
  );
});
