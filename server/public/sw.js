// server/public/sw.js
// Cache em duas camadas:
//  - SHELL: a própria página do viewer (network-first, cai pro cache offline).
//  - ASSETS: CSS/fontes/imagens do Foundry servidos via proxy (cache-first, imutáveis).
//  - SHEET: /api/sheet (network-first; offline usa a última ficha cacheada).
const SHELL_CACHE = 't20-shell-v15';
const ASSET_CACHE = 't20-assets-v15';
const SHEET_CACHE = 't20-sheet-v15';

const ASSET_PREFIXES = ['/css/', '/systems/', '/fonts/', '/ui/', '/tokenizer/', '/icons/', '/modules/', '/scripts/', '/sounds/', '/worlds/'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((c) => c.addAll(['/', '/index.html', '/sheet-mobile.css']))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((k) => ![SHELL_CACHE, ASSET_CACHE, SHEET_CACHE].includes(k)).map((k) => caches.delete(k))
    )).then(() => self.clients.claim())
  );
});

function isAsset(url) {
  return ASSET_PREFIXES.some((p) => url.pathname.startsWith(p));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // /api/stream nunca é cacheado (SSE).
  if (url.pathname === '/api/stream') return;

  // /api/sheet: network-first, cache de fallback.
  if (url.pathname === '/api/sheet') {
    event.respondWith(
      fetch(req).then((resp) => {
        const copy = resp.clone();
        caches.open(SHEET_CACHE).then((c) => c.put(req, copy));
        return resp;
      }).catch(() => caches.match(req))
    );
    return;
  }

  // Assets do Foundry: cache-first (imutáveis na prática).
  if (isAsset(url)) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((resp) => {
        if (resp.ok) { const copy = resp.clone(); caches.open(ASSET_CACHE).then((c) => c.put(req, copy)); }
        return resp;
      }).catch(() => hit))
    );
    return;
  }

  // Shell (a página): network-first, fallback cache.
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req).then((resp) => {
        const copy = resp.clone();
        caches.open(SHELL_CACHE).then((c) => c.put(req, copy));
        return resp;
      }).catch(() => caches.match(req).then((hit) => hit || caches.match('/')))
    );
  }
});
