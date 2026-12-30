'use strict';
const CACHE_NAME = 'ofr-static-v1';
const OFFLINE_URL = '/hors-ligne';
const STATIC_ASSETS = [
  '/public/css/app.css',
  '/public/js/app.js',
  '/public/js/pwa.js',
  '/public/js/care.js',
  '/public/js/invoices.js',
  '/public/js/prescriptions.js',
  '/public/js/radiology.js',
  '/public/js/stats.js',
  '/public/odontogram3d.js',
  '/public/vendor/chart.umd.min.js',
  '/public/icons/icon-192.png',
  '/public/icons/icon-512.png',
  '/public/icons/icon-512-maskable.png',
  '/public/icons/apple-touch-icon.png'
];
const PRECACHE = [
  OFFLINE_URL, '/public/css/app.css', '/public/js/app.js', '/public/js/pwa.js',
  '/public/icons/icon-192.png', '/public/icons/apple-touch-icon.png'
];

function cacheable(url, response) {
  if (!response || response.status !== 200 || response.redirected || response.type === 'opaque') return false;
  const type = (response.headers.get('Content-Type') || '').toLowerCase();
  if (url === OFFLINE_URL) return type.includes('text/html');
  if (!STATIC_ASSETS.includes(url)) return false;
  if (url.endsWith('.css')) return type.includes('text/css');
  if (url.endsWith('.js')) return type.includes('javascript');
  if (url.endsWith('.png')) return type.includes('image/png');
  return false;
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(PRECACHE.map(async (url) => {
      const response = await fetch(url, { credentials: 'omit', cache: 'reload' });
      if (!cacheable(url, response)) throw new Error('Fichier statique indisponible');
      await cache.put(url, response);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith('ofr-') && key !== CACHE_NAME).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Les pages proviennent toujours du réseau et ne sont jamais mises en cache.
  if (request.mode === 'navigate' || (request.headers.get('Accept') || '').includes('text/html')) {
    event.respondWith((async () => {
      try {
        return await fetch(request);
      } catch (_error) {
        const cache = await caches.open(CACHE_NAME);
        const offline = await cache.match(OFFLINE_URL);
        return offline || new Response('Vous êtes hors connexion.', {
          status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' }
        });
      }
    })());
    return;
  }

  // Liste stricte : aucun dossier, fichier téléversé, API ou export n'est mis en cache.
  if (url.search || !STATIC_ASSETS.includes(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      const response = await fetch(url.pathname, { credentials: 'omit' });
      if (cacheable(url.pathname, response)) {
        try { await cache.put(url.pathname, response.clone()); } catch (_error) { /* Cache indisponible */ }
      }
      return response;
    } catch (error) {
      const cached = await cache.match(url.pathname);
      if (cached) return cached;
      throw error;
    }
  })());
});
