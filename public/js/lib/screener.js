/* Stockie — local universe screener. Pure query, filter, sort and saved-screen logic. */

const QUERY_KEY = 'stockie.screen.v1';
const SAVED_KEY = 'stockie.screen.saved.v1';
const MAX_SAVED = 8;
const MAX_NAME = 32;

export const SORT_KEYS = ['score', 'move', 'rs', 'turnover', 'price', 'rank', 'symbol'];

export const DEFAULT_QUERY = Object.freeze({
  q: '',
  side: 'all',
  sector: 'all',
  minScore: 0,
  minMove: 0,
  rs: 'any',
  minTurnover: 0,
  picksOnly: false,
  includeEvent: true,
  includeChoppy: false,
  sort: 'score',
  dir: -1,
});

export const PRESETS = Object.freeze([
  { key: 'all', label: 'Clean names', note: 'Every scanned name except choppy ones. Switch the Choppy flag on to see those too.', query: {} },
  {
    key: 'leaders',
    label: 'Leaders',
    note: 'Bull side, score 55+, at least 1% of movement, outperforming NIFTY.',
    query: { side: 'bull', minScore: 55, minMove: 1, rs: 'out', minTurnover: 25, includeEvent: false },
  },
  {
    key: 'laggards',
    label: 'Laggards',
    note: 'Bear side, score 55+, at least 1% of movement, underperforming NIFTY.',
    query: { side: 'bear', minScore: 55, minMove: 1, rs: 'under', minTurnover: 25, includeEvent: false },
  },
  {
    key: 'liquid',
    label: 'Liquid tape',
    note: 'Score 40+, at least 0.5% of movement and ₹100 Cr of turnover.',
    query: { minScore: 40, minMove: 0.5, minTurnover: 100, includeEvent: false },
  },
  {
    key: 'picks',
    label: 'Published picks',
    note: "Only the six names that made today's card.",
    query: { picksOnly: true, includeEvent: false },
  },
]);

function asNumber(value) {
  if (value === '' || value == null) return NaN;
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function clampNumber(value, min, max, fallback) {
  const n = asNumber(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function asBoolean(value, fallback) {
  if (value == null) return fallback;
  return value === true || value === 'true' || value === 1 || value === '1';
}

function cleanSector(value) {
  const sector = String(value == null ? '' : value).trim().slice(0, 40);
  return sector || 'all';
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

function writeJson(storage, key, value) {
  if (!storage) return false;
  try {
    storage.setItem(key, JSON.stringify(value));
    return true;
  } catch (_) {
    return false;
  }
}

function uid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return `sc-${crypto.randomUUID()}`;
  return `sc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

/** Coerce arbitrary stored or form input into a complete, bounded query. */
export function normalizeQuery(input = {}) {
  const src = input && typeof input === 'object' ? input : {};
  const sort = SORT_KEYS.includes(src.sort) ? src.sort : DEFAULT_QUERY.sort;
  const defaultDir = sort === 'symbol' || sort === 'rank' ? 1 : -1;
  return {
    q: String(src.q == null ? '' : src.q).trim().slice(0, 40),
    side: ['all', 'bull', 'bear'].includes(src.side) ? src.side : 'all',
    sector: cleanSector(src.sector),
    minScore: clampNumber(src.minScore, 0, 100, 0),
    minMove: clampNumber(src.minMove, 0, 50, 0),
    rs: ['any', 'out', 'under'].includes(src.rs) ? src.rs : 'any',
    minTurnover: clampNumber(src.minTurnover, 0, 100000, 0),
    picksOnly: asBoolean(src.picksOnly, false),
    includeEvent: asBoolean(src.includeEvent, true),
    includeChoppy: asBoolean(src.includeChoppy, false),
    sort,
    dir: src.dir === 1 || src.dir === -1 ? src.dir : defaultDir,
  };
}

/** The query a named preset stands for, fully normalized. */
export function presetQuery(key) {
  const preset = PRESETS.find(p => p.key === key);
  return normalizeQuery({ ...DEFAULT_QUERY, ...(preset ? preset.query : {}) });
}

/** True when the current query is exactly that preset, sort included. */
export function presetMatches(query, preset) {
  if (!preset) return false;
  return JSON.stringify(normalizeQuery(query)) === JSON.stringify(presetQuery(preset.key));
}

/** Number of user-visible filters away from the default query. Sort is not a filter. */
export function activeFilterCount(query) {
  const q = normalizeQuery(query);
  const d = DEFAULT_QUERY;
  let count = 0;
  if (q.q) count++;
  if (q.side !== d.side) count++;
  if (q.sector !== d.sector) count++;
  if (q.minScore !== d.minScore) count++;
  if (q.minMove !== d.minMove) count++;
  if (q.rs !== d.rs) count++;
  if (q.minTurnover !== d.minTurnover) count++;
  if (q.picksOnly !== d.picksOnly) count++;
  if (q.includeEvent !== d.includeEvent) count++;
  if (q.includeChoppy !== d.includeChoppy) count++;
  return count;
}

function matches(row, q, needle) {
  if (!row) return false;
  if (!q.includeChoppy && row.choppy) return false;
  if (!q.includeEvent && row.eventRisk) return false;
  if (q.picksOnly && !row.pick) return false;
  if (q.side !== 'all' && row.side !== q.side) return false;
  if (q.sector !== 'all' && row.sector !== q.sector) return false;
  if ((asNumber(row.score) || 0) < q.minScore) return false;
  if (Math.abs(asNumber(row.pct) || 0) < q.minMove) return false;
  if (q.rs === 'out' && !(asNumber(row.rs) > 0)) return false;
  if (q.rs === 'under' && !(asNumber(row.rs) < 0)) return false;
  if ((asNumber(row.turnoverCr) || 0) < q.minTurnover) return false;
  if (needle) {
    const haystack = `${row.symbol || ''} ${row.name || ''} ${row.sector || ''}`.toUpperCase();
    if (!haystack.includes(needle)) return false;
  }
  return true;
}

/** Filter rows without mutating the input array or the rows. */
export function filterRows(rows, query) {
  const q = normalizeQuery(query);
  const needle = q.q.toUpperCase();
  return (Array.isArray(rows) ? rows : []).filter(row => matches(row, q, needle));
}

function valueOf(row, key) {
  if (key === 'move') return Math.abs(asNumber(row.pct) || 0);
  if (key === 'symbol') return String(row.symbol || '');
  if (key === 'turnover') return asNumber(row.turnoverCr) || 0;
  if (key === 'rank') return row.rank ? asNumber(row.rank) : 999;
  if (key === 'rs') return row.rs == null ? -999 : asNumber(row.rs);
  if (key === 'price') return asNumber(row.price) || 0;
  return asNumber(row.score) || 0;
}

/** Sort a copy. Ties always fall back to the symbol, alphabetically. */
export function sortRows(rows, sort = 'score', dir = -1) {
  const key = SORT_KEYS.includes(sort) ? sort : 'score';
  const sign = dir === 1 ? 1 : -1;
  return [...(Array.isArray(rows) ? rows : [])].sort((a, b) => {
    let diff;
    if (key === 'symbol') {
      diff = String(a.symbol || '').localeCompare(String(b.symbol || ''));
    } else if (key === 'rs' && (a.rs == null || b.rs == null)) {
      // A missing relative-strength reading belongs at the bottom either way.
      if (a.rs == null && b.rs == null) diff = 0;
      else return a.rs == null ? 1 : -1;
    } else {
      diff = valueOf(a, key) - valueOf(b, key);
    }
    if (diff) return diff * sign;
    return String(a.symbol || '').localeCompare(String(b.symbol || ''));
  });
}

/** The complete screen: normalize once, filter, then sort. */
export function screenRows(rows, query) {
  const q = normalizeQuery(query);
  return sortRows(filterRows(rows, q), q.sort, q.dir);
}

/** Small summary block for the results header. */
export function summarize(rows) {
  const list = Array.isArray(rows) ? rows : [];
  const count = list.length;
  const bulls = list.filter(r => r.side === 'bull').length;
  const bears = list.filter(r => r.side === 'bear').length;
  const picks = list.filter(r => r.pick).length;
  const events = list.filter(r => r.eventRisk).length;
  const sectors = new Set(list.map(r => r.sector).filter(Boolean));
  const scoreSum = list.reduce((sum, r) => sum + (asNumber(r.score) || 0), 0);
  return {
    count,
    bulls,
    bears,
    picks,
    events,
    sectors: sectors.size,
    avgScore: count ? Math.round((scoreSum / count) * 10) / 10 : null,
  };
}

/** Persisted active query plus named screens, all browser-local. */
export class ScreenerStore {
  constructor(storage) {
    this.storage = storage === undefined ? defaultStorage() : storage;
  }

  loadQuery() {
    const raw = readJson(this.storage, QUERY_KEY);
    return raw && typeof raw === 'object' ? normalizeQuery(raw) : { ...DEFAULT_QUERY };
  }

  saveQuery(query) {
    const clean = normalizeQuery(query);
    writeJson(this.storage, QUERY_KEY, clean);
    return clean;
  }

  savedScreens() {
    const raw = readJson(this.storage, SAVED_KEY);
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const name = String(item.name || '').trim().slice(0, MAX_NAME);
      if (!name) continue;
      const id = String(item.id || uid());
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        name,
        query: normalizeQuery(item.query),
        createdAt: item.createdAt || new Date().toISOString(),
      });
      if (out.length >= MAX_SAVED) break;
    }
    return out;
  }

  saveScreen(name, query, now = new Date().toISOString()) {
    const clean = String(name == null ? '' : name).trim().replace(/\s+/g, ' ').slice(0, MAX_NAME);
    if (!clean) throw new Error('Give the screen a name first');
    const list = this.savedScreens();
    const existing = list.find(s => s.name.toLowerCase() === clean.toLowerCase());
    const screen = {
      id: existing ? existing.id : uid(),
      name: clean,
      query: normalizeQuery(query),
      createdAt: existing ? existing.createdAt : now,
    };
    const next = [screen, ...list.filter(s => s.id !== screen.id)].slice(0, MAX_SAVED);
    writeJson(this.storage, SAVED_KEY, next);
    return screen;
  }

  removeScreen(id) {
    const list = this.savedScreens();
    const next = list.filter(s => s.id !== id);
    if (next.length === list.length) return false;
    writeJson(this.storage, SAVED_KEY, next);
    return true;
  }
}

export { QUERY_KEY, SAVED_KEY, MAX_SAVED };
