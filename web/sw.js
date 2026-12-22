/* Audiolibro · Service Worker
   Cachea el shell de la aplicación para abrirla sin conexión.
   Las peticiones /api/ y el audio van siempre a la red (el audio soporta Range y es local). */
const CACHE_NAME = 'audiolibro-shell-v3';
const SHELL = [
  '/',
  '/static/styles.css',
  '/static/js/util.js',
  '/static/js/player.js',
  '/static/js/library.js',
  '/static/js/book.js',
  '/static/js/modals.js',
  '/static/js/misc.js',
  '/static/js/boot.js',
  '/manifest.webmanifest',
  '/static/icons/favicon-32.png',
  '/static/icons/icon-192.png',
  '/static/icons/icon-512.png',
  '/static/icons/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()).catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return; // API y audio: siempre red

  // Navegación: red primero, cache como respaldo
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE_NAME).then((c) => c.put('/', copy)).catch(() => {});
        return res;
      }).catch(() => caches.match('/'))
    );
    return;
  }

  // Estáticos: red primero (siempre al día), cache como respaldo sin conexión
  event.respondWith(
    fetch(req).then((res) => {
      if (res && res.ok && (url.pathname.startsWith('/static/') || url.pathname === '/manifest.webmanifest')) {
        const copy = res.clone();
        caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
      }
      return res;
    }).catch(() => caches.match(req).then((hit) => hit || new Response('', { status: 504, statusText: 'Sin conexión' })))
  );
});
