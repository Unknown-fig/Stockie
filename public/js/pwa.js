/* Stockie — PWA support shared by the landing page, guide and terminal.
 *
 * Registers the service worker, keeps the browser chrome colour in step with
 * the theme, and exposes small install/offline checks. The terminal adds the
 * install prompt and app sheet on top of these primitives.
 */

export const SW_PATH = '/sw.js';
export const SHELL_CACHE = 'stockie-shell-v2';
export const DATA_CACHE = 'stockie-data-v1';

export function isStandalone() {
  try {
    if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true;
  } catch (_) { /* older browsers */ }
  return navigator.standalone === true;
}

export function isIos() {
  const ua = String(navigator.userAgent || '');
  if (/iphone|ipad|ipod/i.test(ua)) return true;
  return /Macintosh/i.test(ua) && Number(navigator.maxTouchPoints) > 1;
}

export function swSupported() {
  return 'serviceWorker' in navigator && (window.isSecureContext !== false);
}

export function updateThemeColor() {
  const meta = document.querySelector('meta[name="theme-color"]');
  if (!meta) return;
  try {
    const value = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    if (value) meta.setAttribute('content', value);
  } catch (_) { /* keep the static colour */ }
}

export async function registerServiceWorker() {
  if (!swSupported()) return null;
  try {
    const registration = await navigator.serviceWorker.register(SW_PATH, { scope: '/' });
    if (registration.waiting) {
      try { registration.waiting.postMessage('SKIP_WAITING'); } catch (_) { }
    }
    return registration;
  } catch (_) {
    return null;
  }
}

export async function offlineCacheInfo() {
  const info = {
    supported: swSupported(),
    controller: false,
    shell: false,
    board: false,
    cachedAt: null,
    entries: 0,
    standalone: isStandalone(),
    ios: isIos(),
  };
  try { info.controller = !!navigator.serviceWorker.controller; } catch (_) { }
  if (!('caches' in window)) return info;
  try {
    const names = await caches.keys();
    info.shell = names.includes(SHELL_CACHE);
    if (!names.includes(DATA_CACHE)) return info;
    const cache = await caches.open(DATA_CACHE);
    const keys = await cache.keys();
    info.entries = keys.length;
    const board = await cache.match('/api/board');
    if (board) {
      info.board = true;
      info.cachedAt = board.headers.get('X-Stockie-Cached-At');
    }
  } catch (_) { /* private mode or storage denied */ }
  return info;
}

if (typeof window !== 'undefined') {
  if (document.readyState === 'complete') registerServiceWorker();
  else window.addEventListener('load', registerServiceWorker, { once: true });
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', updateThemeColor, { once: true });
  } else {
    updateThemeColor();
  }
  window.addEventListener('stockie:theme', updateThemeColor);
}
