// FIREADER Service Worker
const CACHE_NAME = 'fireader-v8';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './css/base.css',
  './css/app.css',
  './js/db.js',
  './js/highlighter.js',
  './js/wikipedia.js',
  './js/markdown.js',
  './js/sync.js',
  './js/1999wiki-list.js',
  './js/pixel-loader.js',
  './js/app.js',
  './icons/icon.svg',
  './icons/apple-touch-icon.png',
  'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@300;400;500;600;700&family=Inter:wght@300;400;500;600&display=swap',
  'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js'
];

// Never cache these: always hit the network so the wiki list and article text stay current.
const NETWORK_ONLY_HOSTS = new Set([
  'api.github.com',
  'raw.githubusercontent.com'
]);

// Article text changes over time, so these are network-first. The cache is only
// a fallback for offline reading, never the source of truth.
function isLiveContentHost(hostname) {
  return hostname === 'wikipedia.org' || hostname.endsWith('.wikipedia.org');
}

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return Promise.allSettled(ASSETS.map(url => cache.add(url).catch(() => {})));
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

function putInCache(request, response) {
  if (!response || !response.ok) return;
  const clone = response.clone();
  caches.open(CACHE_NAME)
    .then(cache => cache.put(request, clone))
    .catch(() => {});
}

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;

  const url = new URL(e.request.url);

  // GitHub API / raw content: let the browser talk to the network directly.
  if (NETWORK_ONLY_HOSTS.has(url.hostname)) return;

  // App shell (HTML, JS, CSS) is network-first so a deploy takes effect immediately,
  // and falls back to the cache when offline.
  if (url.origin === self.location.origin) {
    e.respondWith(
      fetch(e.request)
        .then((response) => {
          putInCache(e.request, response);
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(e.request);
          if (cached) return cached;
          if (e.request.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return Response.error();
        })
    );
    return;
  }

  // Wikipedia: network-first, cached copy only when offline.
  if (isLiveContentHost(url.hostname)) {
    e.respondWith(
      fetch(e.request)
        .then((response) => {
          putInCache(e.request, response);
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(e.request);
          if (cached) return cached;
          return new Response(JSON.stringify({ error: 'offline' }), {
            headers: { 'Content-Type': 'application/json' }
          });
        })
    );
    return;
  }

  // Cross-origin assets (fonts, jsDelivr/cdnjs) are cache-first: they are versioned.
  e.respondWith(
    caches.match(e.request).then((cached) => {
      if (cached) return cached;
      return fetch(e.request).then((response) => {
        putInCache(e.request, response);
        return response;
      });
    })
  );
});
