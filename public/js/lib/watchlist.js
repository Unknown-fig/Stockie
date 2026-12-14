/* Stockie — local watchlist and price/score alerts. No account, no server copy. */

const WATCH_KEY = 'stockie.watchlist.v1';
const ALERT_KEY = 'stockie.alerts.v1';
const MAX_WATCH = 40;
const MAX_ALERTS = 60;

export const METRICS = [
  { key: 'price', label: 'Price', short: 'Price', decimals: 2, step: '0.05' },
  { key: 'pct', label: 'Session move', short: 'Move', decimals: 2, step: '0.1', signed: true, unit: '%' },
  { key: 'rs', label: 'Relative strength', short: 'RS', decimals: 2, step: '0.1', signed: true, unit: 'pp' },
  { key: 'score', label: 'Board score', short: 'Score', decimals: 0, step: '1', min: 0, max: 100 },
  { key: 'sweep', label: 'Sweep quality', short: 'Sweep', decimals: 0, step: '1', min: 0, max: 100 },
];

export function metricByKey(key) {
  return METRICS.find(m => m.key === key) || null;
}

function uid(prefix) {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return `${prefix}-${crypto.randomUUID()}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function asNumber(value) {
  if (value === '' || value == null) return NaN;
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function defaultStorage() {
  try {
    if (typeof localStorage !== 'undefined') return localStorage;
  } catch (_) { /* private mode */ }
  return null;
}

function readJson(storage, key) {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

export function formatMetric(metricKey, value) {
  const metric = metricByKey(metricKey);
  const n = value === '' || value == null ? NaN : Number(value);
  if (!metric || !Number.isFinite(n)) return '—';
  if (metric.key === 'score' || metric.key === 'sweep') return String(Math.round(n));
  const body = n.toLocaleString('en-IN', {
    minimumFractionDigits: metric.decimals,
    maximumFractionDigits: metric.decimals,
  });
  return `${metric.signed && n >= 0 ? '+' : ''}${body}${metric.unit || ''}`;
}

/** Read a metric from a board/universe row. Sweep quality is nested. */
export function metricValue(row, metricKey) {
  if (!row) return null;
  if (metricKey === 'sweep') {
    const score = row.sweep && Number(row.sweep.score);
    return Number.isFinite(score) ? score : null;
  }
  return row[metricKey];
}

/**
 * Evaluate one level alert against one row. Returns the observed value even
 * when the condition is false, so the UI can show "waiting at 98.4".
 */
export function evaluateAlert(alert, row) {
  const metric = metricByKey(alert && alert.metric);
  if (!metric) return { triggered: false, value: null, reason: 'invalid-metric' };
  const value = asNumber(metricValue(row, metric.key));
  if (!Number.isFinite(value)) return { triggered: false, value: null, reason: 'missing' };
  const threshold = asNumber(alert.value);
  if (!Number.isFinite(threshold)) return { triggered: false, value, reason: 'invalid-level' };
  const triggered = alert.op === 'above' ? value >= threshold : value <= threshold;
  return { triggered, value, reason: triggered ? 'matched' : 'waiting' };
}

export function describeAlert(alert) {
  const metric = metricByKey(alert && alert.metric);
  if (!metric) return String((alert && alert.symbol) || 'Alert');
  const side = alert.op === 'above' ? 'above' : 'below';
  return `${metric.label} ${side} ${formatMetric(metric.key, alert.value)}`;
}

export class Watchlist {
  constructor(storage) {
    this.storage = storage === undefined ? defaultStorage() : storage;
    this.symbols = this.loadSymbols();
    this.alerts = this.loadAlerts();
  }

  loadSymbols() {
    const raw = readJson(this.storage, WATCH_KEY);
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw) {
      const symbol = String(item || '').trim().toUpperCase();
      if (symbol && !out.includes(symbol)) out.push(symbol);
      if (out.length >= MAX_WATCH) break;
    }
    return out;
  }

  loadAlerts() {
    const raw = readJson(this.storage, ALERT_KEY);
    if (!Array.isArray(raw)) return [];
    const out = [];
    for (const item of raw) {
      if (!item || !metricByKey(item.metric)) continue;
      const symbol = String(item.symbol || '').trim().toUpperCase();
      const value = asNumber(item.value);
      const op = item.op === 'below' ? 'below' : item.op === 'above' ? 'above' : null;
      if (!symbol || !op || !Number.isFinite(value)) continue;
      out.push({
        id: item.id || uid('al'),
        symbol,
        metric: item.metric,
        op,
        value,
        status: item.status === 'triggered' ? 'triggered' : 'active',
        createdAt: item.createdAt || new Date().toISOString(),
        triggeredAt: item.triggeredAt || null,
        triggeredValue: Number.isFinite(Number(item.triggeredValue)) ? Number(item.triggeredValue) : null,
      });
      if (out.length >= MAX_ALERTS) break;
    }
    return out;
  }

  saveSymbols() {
    if (!this.storage) return;
    try { this.storage.setItem(WATCH_KEY, JSON.stringify(this.symbols)); } catch (_) { /* quota */ }
  }

  saveAlerts() {
    if (!this.storage) return;
    try { this.storage.setItem(ALERT_KEY, JSON.stringify(this.alerts)); } catch (_) { /* quota */ }
  }

  has(symbol) {
    return this.symbols.includes(String(symbol || '').toUpperCase());
  }

  toggle(symbol) {
    const s = String(symbol || '').trim().toUpperCase();
    if (!s) throw new Error('Symbol is required');
    if (this.has(s)) {
      this.symbols = this.symbols.filter(x => x !== s);
      this.saveSymbols();
      return false;
    }
    if (this.symbols.length >= MAX_WATCH) throw new Error(`Watchlist is capped at ${MAX_WATCH} names`);
    this.symbols.unshift(s);
    this.saveSymbols();
    return true;
  }

  remove(symbol) {
    const s = String(symbol || '').toUpperCase();
    const next = this.symbols.filter(x => x !== s);
    if (next.length === this.symbols.length) return false;
    this.symbols = next;
    this.saveSymbols();
    return true;
  }

  addAlert(input) {
    const source = input || {};
    const symbol = String(source.symbol || '').trim().toUpperCase();
    if (!symbol) throw new Error('Pick a contract first');
    const metric = metricByKey(source.metric);
    if (!metric) throw new Error('Pick a metric first');
    const op = source.op === 'below' ? 'below' : source.op === 'above' ? 'above' : null;
    if (!op) throw new Error('Pick above or below');
    const value = asNumber(source.value);
    if (!Number.isFinite(value)) throw new Error('Enter a numeric level');
    if (metric.min != null && value < metric.min) throw new Error(`${metric.label} cannot be below ${metric.min}`);
    if (metric.max != null && value > metric.max) throw new Error(`${metric.label} cannot be above ${metric.max}`);
    if (this.alerts.length >= MAX_ALERTS) throw new Error(`Alert list is capped at ${MAX_ALERTS}`);
    const duplicate = this.alerts.some(a => a.status === 'active'
      && a.symbol === symbol && a.metric === metric.key && a.op === op && a.value === value);
    if (duplicate) throw new Error('An identical alert is already armed');

    const alert = {
      id: uid('al'),
      symbol,
      metric: metric.key,
      op,
      value,
      status: 'active',
      createdAt: new Date().toISOString(),
      triggeredAt: null,
      triggeredValue: null,
    };
    this.alerts.unshift(alert);
    this.saveAlerts();
    return alert;
  }

  removeAlert(id) {
    const next = this.alerts.filter(a => a.id !== id);
    if (next.length === this.alerts.length) return false;
    this.alerts = next;
    this.saveAlerts();
    return true;
  }

  rearmAlert(id) {
    const alert = this.alerts.find(a => a.id === id);
    if (!alert) return false;
    alert.status = 'active';
    alert.triggeredAt = null;
    alert.triggeredValue = null;
    this.saveAlerts();
    return true;
  }

  clearTriggered() {
    const before = this.alerts.length;
    this.alerts = this.alerts.filter(a => a.status !== 'triggered');
    if (this.alerts.length !== before) this.saveAlerts();
    return before - this.alerts.length;
  }

  alertsFor(symbol) {
    const s = String(symbol || '').toUpperCase();
    return this.alerts.filter(a => a.symbol === s);
  }

  activeCount() {
    return this.alerts.filter(a => a.status === 'active').length;
  }

  triggeredCount() {
    return this.alerts.filter(a => a.status === 'triggered').length;
  }

  /**
   * Check every armed alert against the latest rows. Fired alerts become
   * one-shot records until re-armed. Returns copies for notification use.
   */
  evaluate(rows) {
    const map = rows instanceof Map ? rows : new Map((rows || []).map(r => [r.symbol, r]));
    const fired = [];
    for (const alert of this.alerts) {
      if (alert.status !== 'active') continue;
      const result = evaluateAlert(alert, map.get(alert.symbol));
      if (!result.triggered) continue;
      alert.status = 'triggered';
      alert.triggeredAt = new Date().toISOString();
      alert.triggeredValue = result.value;
      fired.push({ alert: { ...alert }, value: result.value });
    }
    if (fired.length) this.saveAlerts();
    return fired;
  }
}

export const WATCH_LIMIT = MAX_WATCH;
export const ALERT_LIMIT = MAX_ALERTS;
