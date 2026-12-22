/* Audiolibro · Service Worker de la demo pública (GitHub Pages)
   Cachea el shell y los datos ligeros para abrir la interfaz sin conexión.
   El audio por capítulos y las exportaciones grandes van siempre a la red. */
const CACHE_NAME = 'audiolibro-demo-v4';
const SCOPE = self.registration.scope;
const abs = (rel) => new URL(rel, SCOPE).href;

const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './static/styles.css',
  './static/demo.css',
  './static/js/demo-adapter.js',
  './static/js/util.js',
  './static/js/player.js',
  './static/js/library.js',
  './static/js/book.js',
  './static/js/modals.js',
  './static/js/misc.js',
  './static/js/boot.js',
  './static/js/demo-ui.js',
  './static/js/demo-reader.js',
  './static/icons/favicon-32.png',
  './static/icons/icon-192.png',
  './static/icons/icon-512.png',
  './static/icons/icon-maskable-512.png',
  './static/icons/apple-touch-icon.png',
  './static/fonts/dm-sans-latin.woff2',
  './static/fonts/playfair-display-latin.woff2',
  './static/fonts/jetbrains-mono-latin.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      // cache:'reload' evita que el shell nuevo se llene con copias viejas de la caché HTTP
      .then((cache) => cache.addAll(SHELL.map((rel) => new Request(abs(rel), { cache: 'reload' }))))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isHeavyAsset(url) {
  return url.pathname.includes('/data/audio/') || url.pathname.includes('/data/exports/');
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Lectores externos (PDF.js y JSZip desde CDN): caché primero para poder
  // importar también sin conexión una vez descargados.
  if (url.hostname === 'cdnjs.cloudflare.com' && /pdf\.js|pdf\.worker|jszip/i.test(url.pathname)) {
    event.respondWith(
      caches.match(req).then((cached) => cached || fetch(req).then((res) => {
        if (res && (res.ok || res.type === 'opaque')) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      }))
    );
    return;
  }

  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(new URL(SCOPE).pathname)) return; // fuera del ámbito de la demo
  if (url.pathname.startsWith(new URL(SCOPE).pathname + 'api/')) return; // el adaptador responde en cliente; nunca debe llegar a red
  if (isHeavyAsset(url)) {
    // Audio y exportaciones: red directa (con Range y caché HTTP del navegador), sin pasar por la caché del SW
    event.respondWith(fetch(req));
    return;
  }

  // Navegación: red primero y, si no hay conexión, index.html cacheado
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(abs('./index.html'), copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match(abs('./index.html')).then((hit) => hit || caches.match(abs('./'))))
    );
    return;
  }

  // Estáticos y datos ligeros: stale-while-revalidate
  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => cached || new Response('', { status: 504, statusText: 'Sin conexión' }));
      return cached || network;
    })
  );
});
