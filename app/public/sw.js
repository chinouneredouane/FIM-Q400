// FIM Q400 service worker: keeps the app usable with no network.
// Network first (so updates arrive), cache as fallback.
const CACHE = 'fim-q400-v6';
const KEEP = ['fim-q400-schem'];
const SHELL = ['./', './index.html', './demo.json', './favicon.svg', './manifest.webmanifest', './apple-touch-icon.png', './icon-192.png', './icon-512.png', './icon-maskable-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await c.addAll(SHELL);
    // every built file (list written at build time), incl. the PDF reader and the station file
    try {
      const list = await (await fetch('./precache.json', { cache: 'no-cache' })).json();
      await c.addAll(list);
    } catch (e) {
      const html = await (await fetch('./index.html', { cache: 'no-cache' })).text();
      await c.addAll([...html.matchAll(/(?:src|href)="(\.\/assets\/[^"]+)"/g)].map((m) => m[1]));
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE && !KEEP.includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    fetch(req)
      .then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      })
      .catch(async () => (await caches.match(req, { ignoreSearch: true, ignoreVary: true })) || (await caches.match('./index.html', { ignoreVary: true }))),
  );
});
