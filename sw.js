const CACHE_NAME = 'spectra-os-v2';

const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './styles/tokens.css',
  './styles/base.css',
  './styles/hud.css',
  './styles/panels.css',
  './styles/visual-intelligence.css',
  './src/main.js',
  './src/core/event-bus.js',
  './src/core/storage.js',
  './src/core/runtime.js',
  './src/hal/interfaces.js',
  './src/hal/web-camera.js',
  './src/hal/web-display.js',
  './src/hal/web-sensors.js',
  './src/hal/web-audio.js',
  './src/hal/web-voice.js',
  './src/hal/ai-registry.js',
  './src/hal/remote-ai-provider.js',
  './src/vision/target-analyzer.js',
  './src/modules/module-manager.js',
  './src/modules/horizon-module.js',
  './src/modules/reticle-module.js',
  './src/modules/visual-intelligence-module.js',
  './src/modules/future-stubs.js',
  './src/ui/controls.js',
  './src/ui/permissions.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

// Network-first for static assets; never cache /api/ Visual Intelligence requests.
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.status === 200) {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() => caches.match(event.request))
  );
});
