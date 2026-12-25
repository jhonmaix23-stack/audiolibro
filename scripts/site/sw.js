/* ═══════════════════════════════════════════════════════════════════════
   ReadFlow · Service Worker del sitio estático (GitHub Pages)
   Guarda el shell de la interfaz y los datos ligeros para abrir la app
   sin conexión. El audio por capítulos y las exportaciones grandes van
   siempre a la red (y a la caché HTTP del navegador).
   ═══════════════════════════════════════════════════════════════════════ */
const CACHE_NAME = 'readflow-v3';

const SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './static/css/site.css',
  './static/js/core.js',
  './static/js/library.js',
  './static/js/reader.js',
  './static/js/app.js',
  './static/vendor/pdf.min.js',
  './static/vendor/pdf.worker.min.js',
  './static/vendor/jszip.min.js',
  './static/icons/favicon-32.png',
  './static/icons/icon-192.png',
  './static/icons/icon-512.png',
  './static/icons/icon-maskable-512.png',
  './static/icons/apple-touch-icon.png',
  './static/fonts/dm-sans-latin.woff2',
  './static/fonts/playfair-display-latin.woff2',
  './static/fonts/jetbrains-mono-latin.woff2',
  './static/fonts/lora-latin.woff2',
  './static/fonts/lora-italic-latin.woff2',
  './data/content.json',
  './data/exports.json',
  './data/voices.json',
  './data/cover.jpg',
  './data/preview.wav',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.all(
        SHELL.map((url) => cache.add(new Request(url, { cache: 'reload' })).catch(() => {}))
      ))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key.startsWith('readflow-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch (_) { return; }
  if (url.origin !== self.location.origin) return;

  // Audio y exportaciones: siempre red (archivos grandes).
  if (/\/(data\/audio|data\/exports)\//.test(url.pathname)) return;

  // Navegación: red primero, con el shell en caché como respaldo sin conexión.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('./index.html', copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match('./index.html').then((hit) => hit || caches.match('./')))
    );
    return;
  }

  // Resto del shell y datos: caché primero y, si falta, red.
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res && res.ok && (url.pathname.endsWith('.js') || url.pathname.endsWith('.css') || url.pathname.endsWith('.json') || url.pathname.endsWith('.woff2'))) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});
