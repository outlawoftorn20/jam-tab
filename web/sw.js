/* Offline cache: app shell + vendor files. YouTube and the optional server are never cached. */
const V = 'jamtab-v1';
const FILES = ['./', 'index.html', 'manifest.webmanifest', 'icon.svg', 'css/app.css', 'js/core.js', 'js/demo.js', 'js/library.js', 'js/video.js', 'js/extras.js', 'js/player.js', 'js/app.js',
  'vendor/alphaTab.min.js', 'vendor/font/Bravura.woff2', 'vendor/font/Bravura.woff', 'vendor/soundfont/sonivox.sf2'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(V).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== V).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) { const c = r.clone(); caches.open(V).then((ca) => ca.put(e.request, c)); } return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
