// C++ AI Studio — Offline PWA Service Worker
// Strict CSP-safe: no eval, no cross-origin caching, never caches /api/* or /ws/*.

const CACHE_VERSION = 'cpp-ai-studio-v1';
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const RUNTIME_CACHE = `${CACHE_VERSION}-runtime`;

const APP_SHELL_URLS = ['/', '/manifest.json', '/theme-init.js'];

const IMMUTABLE_ASSET_RE =
  /^\/assets\/.+\.(?:js|css|woff2?|ttf|wasm|svg|png|webp|ico)$/i;
const STATIC_FILE_RE =
  /\.(?:woff2?|wasm|png|svg|ico|webp)$/i;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(APP_SHELL_URLS))
      .catch(() => {
        // Best-effort precache; runtime caching handles misses cleanly
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  const expectedCaches = new Set([STATIC_CACHE, RUNTIME_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => !expectedCaches.has(key))
            .map((staleKey) => caches.delete(staleKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

function shouldBypassRequest(request, url) {
  // Never intercept non-GET requests (POST compile, PUT workspace, etc.)
  if (request.method !== 'GET') return true;

  // Strictly ignore non-HTTP(S) schemes (chrome-extension://, capacitor://, data:, blob:)
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;

  // Strictly bypass cross-origin endpoints (Firebase Auth, Firestore, AI APIs, CDNs)
  if (url.origin !== self.location.origin) return true;

  // Strictly bypass backend API, SSE streams, WebSockets, and the SW script itself
  if (
    url.pathname === '/api' ||
    url.pathname.startsWith('/api/') ||
    url.pathname === '/ws' ||
    url.pathname.startsWith('/ws/') ||
    url.pathname === '/sw.js'
  ) {
    return true;
  }

  return false;
}

async function networkFirstNavigation(request) {
  try {
    const response = await fetch(request);
    if (response && response.ok && response.type === 'basic') {
      const cache = await caches.open(STATIC_CACHE);
      cache.put('/', response.clone()).catch(() => {});
    }
    return response;
  } catch {
    const cachedRoot = await caches.match('/');
    if (cachedRoot) return cachedRoot;
    return new Response(
      '<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><title>Offline — C++ AI Studio</title></head><body style="font-family:system-ui,sans-serif;padding:32px;background:#0F1216;color:#E6EBF2;"><h1>You are offline</h1><p>Reconnect once to load the C++ AI Studio shell, then offline runtimes (JS/TS/SQL/Pseudocode) work without a network.</p></body></html>',
      {
        status: 503,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }
    );
  }
}

async function cacheFirstImmutable(request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response && response.ok && response.type === 'basic') {
    const cache = await caches.open(RUNTIME_CACHE);
    cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

async function staleWhileRevalidateShellAsset(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  const networkPromise = fetch(request)
    .then((response) => {
      if (response && response.ok && response.type === 'basic') {
        cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
    .catch(() => null);

  if (cached) {
    return cached;
  }
  const fresh = await networkPromise;
  return fresh || new Response('', { status: 504 });
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (shouldBypassRequest(request, url)) {
    return;
  }

  // Network-first for HTML navigations with cached '/' fallback
  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(request));
    return;
  }

  // Cache-first for Vite hashed /assets/*, bundled @fontsource fonts, Monaco workers, and .wasm
  if (IMMUTABLE_ASSET_RE.test(url.pathname) || STATIC_FILE_RE.test(url.pathname)) {
    event.respondWith(cacheFirstImmutable(request));
    return;
  }

  // Stale-while-revalidate for lightweight shell metadata (/manifest.json, /theme-init.js)
  if (APP_SHELL_URLS.includes(url.pathname)) {
    event.respondWith(staleWhileRevalidateShellAsset(request));
  }
});
