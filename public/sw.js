/* Stockie — service worker.
 *
 * The terminal is local-first already; this adds the installed-app shell and a
 * cached copy of the last successful scan. Static code stays network-first so
 * a local edit appears on the next load; the cache is the offline fallback.
 */

'use strict';

const SHELL_CACHE = 'stockie-shell-v2';
const DATA_CACHE = 'stockie-data-v1';
const CACHE_PREFIX = 'stockie-';
const NETWORK_TIMEOUT = 4500;

const SHELL = [
  '/',
  '/terminal',
  '/guide',
  '/css/base.css',
  '/css/app.css',
  '/css/landing.css',
  '/js/app.js',
  '/js/landing.js',
  '/js/guide.js',
  '/js/pwa.js',
  '/js/lib/ui.js',
  '/js/lib/chart.js',
  '/js/lib/journal.js',
  '/js/lib/watchlist.js',
  '/js/lib/timeframe.js',
  '/js/lib/paper.js',
  '/js/lib/screener.js',
  '/js/lib/export.js',
  '/js/lib/gestures.js',
  '/js/lib/moneyflow.js',
  '/icons.svg',
  '/favicon.svg',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
];

const CACHEABLE_API = new Set(['/api/board', '/api/universe', '/api/ledger']);
const STATIC_IMAGE = /\.(png|jpe?g|webp|gif|ico|svg|woff2?)$/i;

function offlineJson(message) {
  return new Response(JSON.stringify({ ok: false, error: message, offline: true }), {
    status: 503,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function offlinePage() {
  return new Response(`<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Offline · Stockie</title>
<style>
  :root { color-scheme: dark; }
  html,body { height:100%; margin:0; }
  body { display:grid; place-items:center; background:#030906; color:#d9ffe4; font:14px/1.6 ui-monospace,'Cascadia Mono',Consolas,monospace; }
  main { width:min(420px,calc(100vw - 40px)); text-align:center; }
  .mark { width:54px; height:54px; margin:0 auto 18px; display:grid; place-items:center; border-radius:9px; background:#45ff9a; color:#01140b; box-shadow:0 0 28px -6px rgba(69,255,154,.55); font:700 22px/1 monospace; }
  h1 { font-size:21px; margin:0 0 6px; letter-spacing:-.02em; }
  p { margin:0 0 18px; color:#a3d9b7; font-size:13px; }
  a { display:inline-block; padding:9px 14px; border:1px solid #1a4832; border-radius:4px; color:#d9ffe4; text-decoration:none; font-size:13px; }
</style></head>
<body><main><div class="mark">S</div><h1>You are offline</h1>
<p>Stockie needs one online visit to cache this browser. Reconnect, open the terminal, then try again.</p>
<a href="/terminal">Retry the terminal</a></main></body></html>`, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

function cleanHeaders(headers, cachedAt) {
  const copy = new Headers(headers);
  copy.delete('content-encoding');
  copy.delete('content-length');
  copy.delete('vary');
  if (cachedAt) copy.set('X-Stockie-Cached-At', cachedAt);
  return copy;
}

async function cacheBoard(request, response) {
  const cache = await caches.open(DATA_CACHE);
  const body = await response.clone().arrayBuffer();
  const pathname = new URL(request.url).pathname;
  try {
    const payload = JSON.parse(new TextDecoder().decode(body));
    if (!payload) return;
    // Never replace the last usable scan with a warming response. A cold server
    // can answer 200 with ready:false, and that payload must not become the
    // offline copy.
    if (pathname === '/api/board' && payload.ready !== true) return;
    if (pathname !== '/api/board' && payload.ok === false) return;
  } catch (_) {
    return;
  }
  const headers = cleanHeaders(response.headers, new Date().toISOString());
  await cache.put(new Request(new URL(request.url).origin + new URL(request.url).pathname),
    new Response(body, { status: 200, statusText: 'OK', headers }));
}

async function networkFirst(request, { data = false } = {}) {
  const cacheName = data ? DATA_CACHE : SHELL_CACHE;
  const cache = await caches.open(cacheName);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NETWORK_TIMEOUT);
  try {
    const response = await fetch(request, { signal: controller.signal });
    clearTimeout(timer);
    if (response && response.ok) {
      if (data) await cacheBoard(request, response);
      else {
        const body = await response.clone().arrayBuffer();
        await cache.put(request, new Response(body, {
          status: response.status,
          statusText: response.statusText,
          headers: cleanHeaders(response.headers),
        }));
      }
    }
    return response;
  } catch (_) {
    clearTimeout(timer);
    const cached = await cache.match(request, { ignoreSearch: true });
    if (!cached) {
      if (data) return offlineJson('Offline and no cached session is available.');
      throw _;
    }
    const headers = cleanHeaders(cached.headers);
    headers.set('X-Stockie-Stale', '1');
    return new Response(await cached.arrayBuffer(), {
      status: 200,
      statusText: 'OK',
      headers,
    });
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(SHELL_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) {
    const body = await response.arrayBuffer();
    await cache.put(request, new Response(body, {
      status: 200,
      statusText: 'OK',
      headers: cleanHeaders(response.headers),
    }));
  }
  return response;
}

async function handleNavigate(event) {
  try {
    const response = await fetch(event.request);
    if (response && response.ok) {
      const cache = await caches.open(SHELL_CACHE);
      const body = await response.clone().arrayBuffer();
      cache.put(event.request, new Response(body, {
        status: 200,
        statusText: 'OK',
        headers: cleanHeaders(response.headers),
      })).catch(() => { });
    }
    return response;
  } catch (_) {
    const url = new URL(event.request.url);
    const fallback = url.pathname.startsWith('/guide')
      ? '/guide'
      : url.pathname.startsWith('/terminal')
        ? '/terminal'
        : '/';
    const cached = await caches.match(fallback) || await caches.match('/terminal');
    return cached || offlinePage();
  }
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await Promise.all(SHELL.map(path =>
      cache.add(new Request(path, { cache: 'reload' })).catch(() => null)
    ));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter(name => name.startsWith(CACHE_PREFIX) && name !== SHELL_CACHE && name !== DATA_CACHE)
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let url;
  try { url = new URL(request.url); } catch (_) { return; }
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/sw.js') return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigate(event));
    return;
  }

  if (url.pathname === '/api/stream') return;
  if (url.pathname.startsWith('/api/')) {
    if (!CACHEABLE_API.has(url.pathname)) return;
    event.respondWith(networkFirst(request, { data: true }));
    return;
  }

  if (STATIC_IMAGE.test(url.pathname)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  event.respondWith(networkFirst(request));
});
