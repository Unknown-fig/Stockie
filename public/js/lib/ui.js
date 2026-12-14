/* Stockie — shared UI helpers: DOM, API, formatting, theme, toasts, sparklines. */

/* -------------------------------------------------------------------- DOM */
export function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, value] of Object.entries(attrs)) {
      if (value == null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'html') node.innerHTML = value;
      else if (key === 'text') node.textContent = value;
      else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else node.setAttribute(key, value);
    }
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function icon(name, cls = '') {
  return `<svg class="icon ${cls}" aria-hidden="true"><use href="/icons.svg#${name}"></use></svg>`;
}

/* --------------------------------------------------------------------- API */
async function request(url, options = {}) {
  const res = await fetch(url, {
    ...options,
    headers: { Accept: 'application/json', ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) },
  });
  let body = null;
  try { body = await res.json(); } catch (_) { /* empty body */ }
  if (!res.ok || (body && body.ok === false)) {
    const error = new Error((body && body.error) || `Request failed (${res.status})`);
    error.status = res.status;
    error.body = body;
    throw error;
  }
  if (body && typeof body === 'object') {
    // The service worker marks replayed cache responses with these headers.
    // Keep them off the serialised payload but available to the caller.
    Object.defineProperty(body, '__meta', {
      value: {
        stale: res.headers.get('X-Stockie-Stale') === '1',
        cachedAt: res.headers.get('X-Stockie-Cached-At') || null,
        status: res.status,
      },
      enumerable: false,
      configurable: true,
    });
  }
  return body;
}

export const api = {
  get: path => request(path),
  post: (path, data) => request(path, { method: 'POST', body: data ? JSON.stringify(data) : '{}' }),
};

/* --------------------------------------------------------------- formatting */
export function num(value, digits = 2) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  return Number(value).toLocaleString('en-IN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function price(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const v = Number(value);
  const digits = v < 10 ? 2 : v < 100 ? 2 : v < 1000 ? 1 : 0;
  return v.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function pct(value, digits = 2) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const v = Number(value);
  return `${v >= 0 ? '+' : ''}${v.toFixed(digits)}%`;
}

export function signed(value, digits = 2) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const v = Number(value);
  return `${v >= 0 ? '+' : ''}${v.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function crore(value) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const v = Number(value);
  if (v >= 1000) return `₹${(v / 1000).toFixed(2)}k cr`;
  return `₹${v.toFixed(v >= 100 ? 0 : 1)} cr`;
}

export function tone(value) {
  if (value == null || !Number.isFinite(Number(value)) || Number(value) === 0) return 'flat';
  return Number(value) > 0 ? 'bull' : 'bear';
}

export function toneClass(value, prefix = '') {
  const t = tone(value);
  return prefix ? `${prefix}-${t}` : t;
}

export function clock(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false });
}

export function dateIst(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });
}

export function sessionLabel(ymd) {
  if (!ymd) return '—';
  const d = new Date(`${ymd}T12:00:00+05:30`);
  if (Number.isNaN(d.getTime())) return ymd;
  return d.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: '2-digit', month: 'short' });
}

export function ago(iso) {
  if (!iso) return '—';
  const diff = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(diff)) return '—';
  if (diff < 20000) return 'just now';
  if (diff < 60000) return `${Math.round(diff / 1000)}s ago`;
  if (diff < 3600000) return `${Math.round(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.round(diff / 3600000)}h ago`;
  return `${Math.round(diff / 86400000)}d ago`;
}

export function pctile(v) {
  if (!Number.isFinite(Number(v))) return '—';
  const n = Number(v);
  if (n >= 99.9) return '#1 · 99.9';
  return `${n.toFixed(1)}th`;
}

/* ------------------------------------------------------------------- theme */
const THEME_KEY = 'stockie.theme.v1';

export function applyTheme(mode) {
  const next = mode || localStorage.getItem(THEME_KEY) || 'light';
  document.documentElement.dataset.theme = next;
  localStorage.setItem(THEME_KEY, next);
  for (const btn of $$('[data-theme-toggle]')) {
    btn.innerHTML = icon(next === 'dark' ? 'sun' : 'moon');
    btn.setAttribute('aria-label', next === 'dark' ? 'Switch to light theme' : 'Switch to dark theme');
    btn.title = next === 'dark' ? 'Light theme' : 'Dark theme';
  }
  window.dispatchEvent(new CustomEvent('stockie:theme', { detail: { theme: next } }));
  return next;
}

export function toggleTheme() {
  return applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
}

export const theme = {
  get: () => document.documentElement.dataset.theme || 'light',
  apply: applyTheme,
  toggle: toggleTheme,
};

/* ------------------------------------------------------------------ toasts */
let stack = null;
function toastStack() {
  if (!stack) {
    stack = el('div', { class: 'toast-stack', role: 'status', 'aria-live': 'polite' });
    document.body.append(stack);
  }
  return stack;
}

export function toast(message, type = 'info', ms = 3400) {
  const icons = { info: 'info', success: 'check', error: 'alert' };
  const node = el('div', { class: `toast toast-${type}` },
    el('span', { html: icon(icons[type] || 'info') }),
    el('div', {}, message));
  toastStack().append(node);
  setTimeout(() => {
    node.classList.add('out');
    setTimeout(() => node.remove(), 240);
  }, ms);
}

/* ---------------------------------------------------------------- sparkline */
export function sparkSvg(values, opts = {}) {
  const width = opts.w || 120;
  const height = opts.h || 32;
  const stroke = opts.stroke || 'currentColor';
  const fill = opts.fill;
  const data = (values || []).filter(v => Number.isFinite(Number(v)));
  if (data.length < 2) return '<svg class="spark" viewBox="0 0 120 32" preserveAspectRatio="none"></svg>';
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const step = width / (data.length - 1);
  const points = data.map((v, i) => `${(i * step).toFixed(2)},${(height - 3 - ((v - min) / span) * (height - 6)).toFixed(2)}`);
  const line = points.join(' ');
  const area = `${line} ${width},${height} 0,${height}`;
  return `<svg class="spark" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">`
    + (fill ? `<polygon points="${area}" fill="${fill}" opacity=".12"></polygon>` : '')
    + `<polyline points="${line}" fill="none" stroke="${stroke}" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"></polyline>`
    + '</svg>';
}

/* ------------------------------------------------------------------ helpers */
export function debounce(fn, ms = 220) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

export function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }

export function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

export function downloadBlob(filename, blob) {
  const url = URL.createObjectURL(blob);
  const link = el('a', { href: url, download: filename });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export function downloadFile(filename, content, mime = 'text/plain') {
  downloadBlob(filename, new Blob([content], { type: `${mime};charset=utf-8` }));
}

export async function copyText(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) { /* fall through to the legacy path */ }
  try {
    const area = el('textarea', { style: 'position:fixed;top:-1000px;left:-1000px;opacity:0' });
    area.value = text;
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch (_) {
    return false;
  }
}

export function sideIcon(side) {
  return side === 'bull' ? 'arrow-up-right' : 'arrow-down-right';
}

export function setupSummary(setup) {
  if (!setup) return 'No clean setup';
  const target = setup.targets && setup.targets[0] ? setup.targets[0].price : null;
  return `Z ${price(setup.entry)} → T ${price(target)} · stop ${price(setup.stop)}`;
}
