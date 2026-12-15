/* Stockie — terminal app. Vanilla ES modules, hash-routed views, SSE refresh. */

import {
  $, $$, api, icon, escapeHtml, price, pct, num, signed, crore, tone, toneClass,
  clock, dateIst, sessionLabel, ago, pctile, applyTheme, toast, sparkSvg,
  debounce, cssVar, downloadFile, downloadBlob, copyText, sideIcon,
} from './lib/ui.js';
import { PriceChart, BreadthRiver } from './lib/chart.js';
import { journal } from './lib/journal.js';
import {
  Watchlist, METRICS, metricByKey, metricValue, describeAlert, formatMetric,
} from './lib/watchlist.js';
import {
  TIMEFRAMES, timeframeByKey, aggregateSessions, trendOf, trendStack, alignmentOf,
} from './lib/timeframe.js';
import { PaperBook, riskPlan, tradePnl, tradeR } from './lib/paper.js';
import {
  DEFAULT_QUERY, PRESETS, ScreenerStore, normalizeQuery, presetQuery, presetMatches,
  activeFilterCount, screenRows as screenRowsFor, summarize as summarizeScreen,
} from './lib/screener.js';
import {
  money, sessionBriefMarkdown, planText, boardCsv, screenCsv, makeBackup, parseBackup,
  formatBackupSummary, backupEntries, shareUrl, exportFilename, istStamp,
} from './lib/export.js';
import { isStandalone, isIos, offlineCacheInfo } from './pwa.js';
import {
  swipeDirection, neighborView, pullProgress, pullLabel, viewStepForKey, shouldShowGestureHint,
} from './lib/gestures.js';
import {
  buildMoneyFlow, formatFlowCr, describeFlowRow,
} from './lib/moneyflow.js';

const VIEWS = {
  pulse: {
    title: 'Market pulse', kicker: '01 / overview',
    sub: 'Where the money is flowing — every NSE-listed stock on one page: breadth, sectors and the names doing the work.',
  },
  picks: {
    title: 'The picks', kicker: '02 / discipline',
    sub: 'Three per side. Maximum two per sector. Event risk excluded. Everything else is noise.',
  },
  board: {
    title: 'The board', kicker: '03 / ranking',
    sub: 'Forty names ranked by the strength and shape of their move, not by a headline.',
  },
  sectors: {
    title: 'Sector map', kicker: '04 / rotation',
    sub: 'Where the money is gathering. Breadth first, average move second.',
  },
  xray: {
    title: 'X-Ray', kicker: '05 / universe',
    sub: 'Every quoted NSE-listed stock, its score, percentile, side and pick status. Sort it your way.',
  },
  screen: {
    title: 'Screener', kicker: '06 / filters',
    sub: 'Filter the whole scanned universe by structure, strength, relative strength, liquidity and flags. The query stays in this browser.',
  },
  watch: {
    title: 'Watchlist', kicker: '07 / follow-up',
    sub: 'The names you care about, with local alerts that fire when price or structure reaches your level.',
  },
  flow: {
    title: 'Flow', kicker: '08 / pressure',
    sub: 'Advance/decline through the session, and which sectors carried the tape.',
  },
  ledger: {
    title: 'Signal ledger', kicker: '09 / evidence',
    sub: 'Every published pick, graded against the sessions that followed. No account, no cherry-picking.',
  },
  journal: {
    title: 'Journal', kicker: '10 / review',
    sub: 'Your trades, stored only in this browser. Plan the risk, then grade the execution.',
  },
  paper: {
    title: 'Paper book', kicker: '11 / rehearsal',
    sub: 'Size the risk, take the plan on live prices, and let the tape grade it. No order leaves this browser.',
  },
  guide: {
    title: 'Field guide', kicker: '12 / method',
    sub: 'How Stockie ranks, marks order blocks and decides which three names make the cut.',
  },
};

const VIEW_ORDER = Object.keys(VIEWS);
const XRAY_PAGE = 250;
const SCREEN_PAGE = 250;
const MF_PAIR_CAP = 12;

const state = {
  board: null,
  universe: [],
  view: 'pulse',
  boardView: 'both',
  xray: { q: '', side: 'all', sector: 'all', sort: 'rank', dir: 1, limit: XRAY_PAGE },
  screen: { query: { ...DEFAULT_QUERY }, saved: [], limit: SCREEN_PAGE },
  journalTab: 'all',
  paperFormReady: false,
  ledger: null,
  ledgerAt: 0,
  ledgerLoading: false,
  ledgerError: null,
  ledgerFilter: 'all',
  pickCharts: [],
  featuredChart: null,
  river: null,
  detail: null,
  modalChart: null,
  tf: '5m',
  tfCache: new Map(),
  tfTrend: null,
  tfSeq: 0,
  replay: null,
  exportSymbol: null,
  stream: null,
  loading: false,
  booted: false,
  installPrompt: null,
  stale: false,
  cachedAt: null,
  pull: null,
};

const watch = new Watchlist();
const paperBook = new PaperBook();
const screener = new ScreenerStore();
state.screen.query = screener.loadQuery();
state.screen.saved = screener.savedScreens();

/* ------------------------------------------------------------------ chrome */
function setView(name, { scroll = true } = {}) {
  if (!VIEWS[name]) name = 'pulse';
  state.view = name;
  for (const view of $$('.view')) view.classList.toggle('active', view.id === `view-${name}`);
  for (const link of $$('.rail-link')) {
    const active = link.dataset.view === name;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  const meta = VIEWS[name];
  const title = $('#tb-title');
  if (title) title.textContent = meta.title;
  const kicker = $('#view-kicker');
  const viewTitle = $('#view-title');
  const viewSub = $('#view-sub');
  if (kicker) kicker.innerHTML = `<span class="idx">${meta.kicker.split(' / ')[0]}</span> / ${meta.kicker.split(' / ')[1]}`;
  if (viewTitle) viewTitle.textContent = meta.title;
  if (viewSub) viewSub.textContent = meta.sub;
  document.title = `${meta.title} · Stockie`;
  if (location.hash.slice(1) !== name) history.replaceState(null, '', `#${name}`);
  if (scroll) window.scrollTo({ top: 0, behavior: 'instant' in document.documentElement.style ? 'instant' : 'auto' });
  if (name === 'journal') renderJournal();
  if (name === 'paper') renderPaper();
  if (name === 'ledger') ensureLedger();
  if (name === 'watch') renderWatch();
  if (name === 'screen') renderScreener();
  if (name === 'guide') renderGuideMeta();
  closeSearch();
}

function renderChrome() {
  const b = state.board;
  if (!b) return;
  const m = b.market || {};
  const phase = $('#phase-chip');
  if (phase) {
    const isOpen = m.state === 'open';
    const isPre = m.state === 'pre';
    phase.className = `phase-chip ${isOpen ? '' : isPre ? 'is-pre' : 'is-closed'}`;
    phase.innerHTML = `<span class="dot"></span><span>${escapeHtml(m.label || 'Market closed')}</span><b class="mono" style="font-weight:500;color:var(--ink-3)">${escapeHtml(m.ist || '')}</b>`;
    phase.title = m.detail || '';
  }
  const sub = $('#tb-sub');
  if (sub) {
    sub.innerHTML = `<span>${escapeHtml(sessionLabel(b.market && b.market.sessionDate))}</span><span class="dot-sep"></span><span>${b.status.analyzed || 0} charts</span><span class="dot-sep"></span><span>${escapeHtml((b.source || 'yahoo').toUpperCase())}</span>`;
  }
  const count = $('#picks-count');
  if (count) {
    const n = (b.picks.bull || []).length + (b.picks.bear || []).length;
    count.textContent = n || '';
  }
  const watchCount = $('#watch-count');
  if (watchCount) watchCount.textContent = watch.symbols.length || '';
  const paperCount = $('#paper-count');
  if (paperCount) paperCount.textContent = paperBook.openTrades().length || '';
  const status = $('#statusline');
  if (status) {
    const rows = state.universe.length || b.status.quotes || 0;
    status.innerHTML = `
      <span>Source · <b style="color:var(--ink-2)">${escapeHtml((b.source || 'yahoo').toUpperCase())}</b></span>
      <span class="sep"></span>
      <span>${rows} names scanned</span>
      <span class="sep"></span>
      <span>${b.status.analyzed || 0} charts marked</span>
      <span class="sep"></span>
      <span>Updated ${escapeHtml(ago(b.updatedAt))} · ${escapeHtml(clock(b.updatedAt))} IST</span>
      <span class="grow"></span>
      <span>Educational analysis, not investment advice.</span>`;
  }
  const demo = b.source === 'demo';
  const demoNotice = $('#demo-notice');
  if (demoNotice) demoNotice.classList.toggle('hide', !demo);
}

function renderConnectivity() {
  const offline = navigator.onLine === false;
  const stale = !!state.stale;
  const banner = $('#offline-banner');
  if (banner) {
    const show = offline || stale;
    banner.classList.toggle('hide', !show);
    if (show) {
      const title = $('#offline-title');
      const text = $('#offline-text');
      const b = state.board;
      const stamp = state.cachedAt
        ? `${ago(state.cachedAt)} · ${clock(state.cachedAt)} IST`
        : b && b.updatedAt
          ? `${ago(b.updatedAt)} · ${clock(b.updatedAt)} IST`
          : '';
      if (title) title.textContent = offline ? 'You are offline' : 'Cached session';
      if (text) {
        text.textContent = offline
          ? `Showing the last cached scan${stamp ? ` from ${stamp}` : ''}. Alerts and paper marks are paused until the feed returns.`
          : `This scan came from the offline cache${stamp ? ` (${stamp})` : ''}. Reconnect to refresh.`;
      }
    }
  }
  const appBtn = document.querySelector('[data-action="open-app"]');
  if (appBtn) {
    appBtn.classList.toggle('is-offline', offline);
    appBtn.title = state.installPrompt
      ? 'Install Stockie'
      : offline
        ? 'Offline — open app settings'
        : 'Install and offline settings';
    appBtn.setAttribute('aria-label', appBtn.title);
  }
  const dot = $('#app-dot');
  if (dot) dot.classList.toggle('hide', !(offline || !!state.installPrompt));
}

/* -------------------------------------------------------------------- boot */
function hideBoot() {
  const boot = $('#boot');
  if (boot) boot.classList.add('done');
  state.booted = true;
}

function bootProgress(detail, pctValue) {
  const text = $('#boot-detail');
  const fill = $('#boot-fill');
  if (text && detail) text.textContent = detail;
  if (fill && Number.isFinite(pctValue)) fill.style.width = `${Math.max(4, Math.min(100, pctValue))}%`;
}

function bootError(message) {
  const box = $('#boot-error');
  if (box) {
    box.classList.remove('hide');
    box.innerHTML = `${escapeHtml(message)}<br><button class="btn btn-sm" style="margin-top:9px" data-action="retry-load">Try again</button>`;
  }
  bootProgress('Feed unavailable', 100);
}

/* -------------------------------------------------------------------- data */
async function loadData({ initial = false } = {}) {
  try {
    const [board, universe] = await Promise.all([
      api.get('/api/board'),
      api.get('/api/universe').catch(() => null),
    ]);
    if (!board.ready) {
      bootProgress(board.progress ? board.progress.detail : 'Warming the engine', board.progress ? board.progress.pct : 8);
      bootProgress(board.progress ? board.progress.detail : 'Warming the engine', board.progress ? board.progress.pct : 8);
      state.board = board;
      renderChrome();
      setTimeout(() => loadData({ initial }), 2200);
      return false;
    }
    const versionChanged = !state.board || state.board.version !== board.version;
    state.board = board;
    state.stale = !!(board.__meta && board.__meta.stale);
    state.cachedAt = (board.__meta && board.__meta.cachedAt) || null;
    if (universe && universe.rows) state.universe = universe.rows;
    else if (!state.universe.length) {
      state.universe = [...board.board.bull, ...board.board.bear];
    }
    if (initial) bootProgress('Painting the tape', 92);
    renderAll();
    hideBoot();
    if (!state.stream) connectStream();
    if (!initial && versionChanged) {
      $('#statusline')?.classList.add('flash');
      setTimeout(() => $('#statusline')?.classList.remove('flash'), 900);
    }
    return true;
  } catch (err) {
    if (!state.board) bootError(err.message || 'Could not reach the data engine.');
    else toast(`Refresh failed: ${err.message}`, 'error');
    return false;
  }
}

function connectStream() {
  if (!window.EventSource) return;
  try {
    const stream = new EventSource('/api/stream');
    state.stream = stream;
    stream.addEventListener('update', debounce(() => {
      if (!state.loading) loadData();
    }, 600));
    stream.addEventListener('error', () => {
      // EventSource reconnects on its own; the browser will retry.
    });
  } catch (_) { /* SSE optional */ }
}

async function refreshNow(trigger) {
  if (state.loading) return;
  if (navigator.onLine === false) {
    toast('You are offline — the cached scan stays on screen', 'error');
    renderConnectivity();
    return;
  }
  state.loading = true;
  const buttons = $$('[data-action="refresh"]');
  for (const btn of buttons) {
    btn.classList.add('loading');
    btn.disabled = true;
    const label = btn.querySelector('.btn-label');
    if (label) label.dataset.old = label.textContent, label.textContent = 'Refreshing';
  }
  try {
    const result = await api.post('/api/refresh');
    if (result && result.ok === false) throw new Error(result.error || 'Refresh skipped');
    await loadData();
    toast('Board refreshed from Yahoo Finance', 'success');
  } catch (err) {
    toast(err.message || 'Refresh failed', 'error');
  } finally {
    state.loading = false;
    for (const btn of buttons) {
      btn.classList.remove('loading');
      btn.disabled = false;
      const label = btn.querySelector('.btn-label');
      if (label && label.dataset.old) label.textContent = label.dataset.old;
    }
    if (trigger) trigger.blur();
  }
}

/* ------------------------------------------------------------------ render */
function renderAll() {
  renderChrome();
  renderContext();
  renderConnectivity();
  if (!state.stale && navigator.onLine !== false) {
    checkAlerts();
    checkPaper();
  }
  renderPulse();
  renderPicks();
  renderBoard();
  renderSectors();
  renderXray();
  renderScreener();
  renderWatch();
  renderFlow();
  renderJournal();
  renderPaper();
  renderManagersNote();
}

function universeRowsAll() {
  return state.universe.length ? state.universe : (state.board ? [...state.board.board.bull, ...state.board.board.bear] : []);
}

/** Quoted, scored rows only — no-quote listing stubs stay search-only. */
function rowsForUniverse() {
  return universeRowsAll().filter(r => !r.noQuote);
}

/* ----------------------------------------------------------------- context */
function renderContext() {
  const strip = $('#ctx-strip');
  if (!strip) return;
  const ctx = state.board && state.board.market && state.board.market.context;
  const present = ctx && Array.isArray(ctx.indexes)
    ? ctx.indexes.filter(ix => ix && !ix.missing && Number.isFinite(Number(ix.price)))
    : [];
  if (!present.length) {
    strip.classList.add('hide');
    strip.innerHTML = '';
    return;
  }
  strip.classList.remove('hide');
  const items = present.map(ix => {
    const tone = ix.pct > 0 ? 'bull' : ix.pct < 0 ? 'bear' : '';
    const label = ix.key === 'vix' ? 'VIX' : ix.label;
    const regime = ix.regime
      ? `<span class="ctx-regime ${escapeHtml(ix.regime.tone || '')}" title="${escapeHtml(ix.regime.note || '')}">${escapeHtml(ix.regime.label)}</span>`
      : '';
    return `<div class="ctx-item" title="${escapeHtml(`${ix.label}: ${price(ix.price)} (${pct(ix.pct)})`)}">
      <span class="ctx-name">${escapeHtml(label)}</span>
      <span class="ctx-val">${price(ix.price)}</span>
      <span class="ctx-pct ${tone}">${pct(ix.pct)}</span>
      <span class="ctx-spark ${tone}" aria-hidden="true">${sparkSvg(ix.spark, { w: 66, h: 20, stroke: 'currentColor', fill: 'currentColor' })}</span>
      ${regime}
    </div>`;
  }).join('');
  const bench = ctx.benchmark || {};
  const missing = ctx.indexes.filter(ix => ix && ix.missing).map(ix => ix.label);
  strip.innerHTML = `<span class="ctx-kicker">Index context</span>
    <div class="ctx-items">${items}</div>
    <span class="ctx-note">${escapeHtml(bench.label || 'NIFTY 50')} ${bench.pct != null ? pct(bench.pct) : '—'} · relative strength is measured against it</span>
    ${missing.length ? `<span class="ctx-missing">${escapeHtml(missing.join(' · '))} unavailable</span>` : ''}`;
}

/* ------------------------------------------------------------------- watch */
function rowMapForAlerts() {
  const map = new Map();
  for (const row of rowsForUniverse()) map.set(row.symbol, row);
  return map;
}

function checkAlerts() {
  if (!watch.alerts.length) return;
  const fired = watch.evaluate(rowMapForAlerts());
  if (!fired.length) return;
  const names = [...new Set(fired.map(f => f.alert.symbol))];
  const extra = names.length > 3 ? ` +${names.length - 3}` : '';
  toast(`${fired.length} alert${fired.length === 1 ? '' : 's'} triggered · ${names.slice(0, 3).join(', ')}${extra}`, 'success');
  for (const item of fired) notifyDesktop(item);
}

function notifyDesktop(fired) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const alert = fired.alert;
  try {
    new Notification(`Stockie · ${alert.symbol}`, {
      body: `${describeAlert(alert)} · now ${formatMetric(alert.metric, fired.value)}`,
      tag: alert.id,
    });
  } catch (_) { /* notification can fail without breaking the alert */ }
}

function paintWatchButtons() {
  for (const btn of $$('[data-watch]')) {
    const symbol = btn.dataset.watch;
    const on = watch.has(symbol);
    btn.classList.toggle('on', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.title = on ? `Remove ${symbol} from watchlist` : `Add ${symbol} to watchlist`;
    if (!btn.querySelector('.watch-label')) btn.setAttribute('aria-label', btn.title);
    const use = btn.querySelector('use');
    if (use) use.setAttribute('href', on ? '/icons.svg#star-fill' : '/icons.svg#star');
    const label = btn.querySelector('.watch-label');
    if (label) label.textContent = on ? 'Watching' : 'Watch';
  }
}

function toggleWatchSymbol(symbol) {
  try {
    const added = watch.toggle(symbol);
    paintWatchButtons();
    renderWatch();
    const count = $('#watch-count');
    if (count) count.textContent = watch.symbols.length || '';
    toast(added ? `${symbol} added to the watchlist` : `${symbol} removed from the watchlist`, 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
}

function recentSweep(sweep) {
  return sweep && Number.isFinite(Number(sweep.age)) && sweep.age <= 12 && Number(sweep.score) >= 45;
}

function sweepTitle(sweep) {
  if (!sweep) return '';
  const side = sweep.dir === 'bear' ? 'above' : 'below';
  return `Stop run ${side} ${sweep.label} ${price(sweep.level)} at ${sweep.timeLabel || ''} · quality ${sweep.score}`;
}

function watchRow(symbol, row) {
  const star = `<button class="watch-star on" data-watch="${escapeHtml(symbol)}" title="Remove ${escapeHtml(symbol)} from watchlist">${icon('star-fill')}</button>`;
  if (!row) {
    return `<div class="watch-row" data-symbol="${escapeHtml(symbol)}" tabindex="0" role="button" aria-label="${escapeHtml(symbol)} details">
      ${star}
      <div class="w-id"><b>${escapeHtml(symbol)}</b><span>waiting for a quote</span></div>
      <div class="w-quote"><b>—</b><span class="muted">not in this scan</span></div>
      <div class="w-meta"><span><i>SCORE</i><b>—</b></span><span><i>RS</i><b>—</b></span></div>
    </div>`;
  }
  const side = row.side === 'bear' ? 'short' : row.side === 'bull' ? 'long' : '—';
  const sweep = recentSweep(row.sweep) ? ` · <em class="sweep-tag" title="${escapeHtml(sweepTitle(row.sweep))}">sweep${row.sweep.dir === 'bear' ? '↑' : '↓'}</em>` : '';
  return `<div class="watch-row" data-symbol="${escapeHtml(symbol)}" tabindex="0" role="button" aria-label="${escapeHtml(symbol)} details">
    ${star}
    <div class="w-id"><b>${escapeHtml(symbol)}</b><span>${escapeHtml(row.sector || '')} · ${side}${row.rank ? ` · #${row.rank}` : ''}${sweep}</span></div>
    <div class="w-quote"><b>${price(row.price)}</b><span class="${toneClass(row.pct)}">${pct(row.pct)}</span></div>
    <div class="w-meta">
      <span><i>SCORE</i><b>${row.score != null ? Math.round(row.score) : '—'}</b></span>
      <span><i>RS</i><b class="${toneClass(row.rs)}">${row.rs != null ? `${signed(row.rs, 2)}pp` : '—'}</b></span>
    </div>
  </div>`;
}

function alertRow(alert, rows) {
  const triggered = alert.status === 'triggered';
  const current = rows.get(alert.symbol);
  const now = triggered
    ? `hit ${formatMetric(alert.metric, alert.triggeredValue)} · ${ago(alert.triggeredAt)}`
    : current && current[alert.metric] != null
      ? `now ${formatMetric(alert.metric, current[alert.metric])}`
      : 'waiting for a quote';
  return `<div class="alert-row ${triggered ? 'triggered' : ''}">
    <div class="alert-main">
      <div class="alert-line"><b class="alert-sym" data-symbol="${escapeHtml(alert.symbol)}" tabindex="0" role="button">${escapeHtml(alert.symbol)}</b><span>${escapeHtml(describeAlert(alert))}</span></div>
      <div class="alert-sub">${escapeHtml(now)}</div>
    </div>
    <span class="alert-state ${triggered ? 'hit' : 'armed'}">${triggered ? 'HIT' : 'ARMED'}</span>
    <div class="alert-actions">
      ${triggered ? `<button class="icon-btn" data-alert-rearm="${escapeHtml(alert.id)}" title="Re-arm this alert" aria-label="Re-arm ${escapeHtml(alert.symbol)} alert">${icon('refresh')}</button>` : ''}
      <button class="icon-btn" data-alert-remove="${escapeHtml(alert.id)}" title="Delete this alert" aria-label="Delete ${escapeHtml(alert.symbol)} alert">${icon('trash')}</button>
    </div>
  </div>`;
}

function updateAlertHint() {
  const hint = $('#alert-hint');
  if (!hint) return;
  const metric = metricByKey($('#alert-metric')?.value);
  if (!metric) { hint.textContent = ''; return; }
  const row = rowMapForAlerts().get($('#alert-symbol')?.value);
  const bits = [metric.key === 'score'
    ? 'Board score between 0 and 100.'
    : metric.key === 'sweep'
      ? 'Quality of the latest 5-minute sweep, 0–100. Only charted board names carry a reading.'
      : metric.key === 'price'
        ? 'Price level. Checked on each board refresh.'
        : `${metric.label}, in ${metric.unit}. Checked on each board refresh.`];
  const value = metricValue(row, metric.key);
  if (value != null) bits.push(`Now ${formatMetric(metric.key, value)}.`);
  hint.textContent = bits.join(' ');
}

function renderAlertComposer() {
  const select = $('#alert-symbol');
  if (!select) return;
  const rows = rowsForUniverse();
  const key = `${watch.symbols.join(',')}|${rows.length}`;
  if (select.dataset.key !== key) {
    const bySymbol = new Map(rows.map(r => [r.symbol, r]));
    const previous = select.value;
    const watched = watch.symbols.map(s => bySymbol.get(s) || { symbol: s });
    const rest = rows.filter(r => !watch.has(r.symbol)).sort((a, b) => a.symbol.localeCompare(b.symbol));
    const option = r => `<option value="${escapeHtml(r.symbol)}">${escapeHtml(r.symbol)}${r.name ? ` · ${escapeHtml(r.name)}` : ''}</option>`;
    select.innerHTML = [
      watched.length ? `<optgroup label="Watchlist">${watched.map(option).join('')}</optgroup>` : '',
      rest.length ? `<optgroup label="All quoted NSE stocks">${rest.map(option).join('')}</optgroup>` : '',
    ].join('') || '<option value="">Waiting for the scan…</option>';
    if (previous && [...select.options].some(o => o.value === previous)) select.value = previous;
    else if (watch.symbols[0]) select.value = watch.symbols[0];
    select.dataset.key = key;
  }
  updateAlertHint();
}

function renderAlertList() {
  const node = $('#alert-list');
  if (!node) return;
  if (!watch.alerts.length) {
    node.innerHTML = `<div class="alert-empty">${icon('bell')}<div><b>No alerts armed.</b><span>Pick a stock and a level. It fires once, then waits to be re-armed.</span></div></div>`;
    return;
  }
  const rows = rowMapForAlerts();
  const sorted = [...watch.alerts].sort((a, b) => {
    const ao = a.status === 'triggered' ? 0 : 1;
    const bo = b.status === 'triggered' ? 0 : 1;
    if (ao !== bo) return ao - bo;
    return (b.triggeredAt || b.createdAt || '').localeCompare(a.triggeredAt || a.createdAt || '');
  });
  node.innerHTML = `<div class="alert-list-head"><span>${watch.activeCount()} armed</span><span>${watch.triggeredCount()} triggered</span></div>
    ${sorted.map(a => alertRow(a, rows)).join('')}`;
}

function renderNotifyState() {
  const status = $('#notify-status');
  const btn = document.querySelector('[data-action="enable-notifications"]');
  if (!status) return;
  if (typeof Notification === 'undefined') {
    status.textContent = 'Desktop alerts unavailable in this browser';
    if (btn) btn.classList.add('hide');
    return;
  }
  const permission = Notification.permission;
  if (btn) btn.classList.toggle('hide', permission !== 'default');
  if (permission === 'granted') status.textContent = 'Desktop alerts on';
  else if (permission === 'denied') status.textContent = 'Desktop alerts blocked in browser settings';
  else status.textContent = 'Desktop alerts off';
}

function renderWatch() {
  const list = $('#watch-list');
  const meta = $('#watch-meta');
  if (meta) meta.textContent = `${watch.symbols.length} watched · ${watch.activeCount()} armed`;
  if (list) {
    if (!watch.symbols.length) {
      list.innerHTML = `<div class="watch-empty">${icon('star')}<div><b>No names on the watchlist.</b><span>Star a stock in X-Ray, or open any detail card and press Watch. The list stays in this browser.</span></div><button class="btn btn-sm" data-goto-view="xray">Open X-Ray</button></div>`;
    } else {
      const rows = rowMapForAlerts();
      list.innerHTML = `<div class="watch-head"><span></span><span>Contract</span><span>Quote</span><span>Structure</span></div>
        ${watch.symbols.map(symbol => watchRow(symbol, rows.get(symbol))).join('')}`;
    }
  }
  renderAlertComposer();
  renderAlertList();
  renderNotifyState();
  paintWatchButtons();
}

async function enableNotifications() {
  if (typeof Notification === 'undefined') {
    toast('Desktop alerts are not supported in this browser', 'info');
    return;
  }
  try {
    const permission = await Notification.requestPermission();
    renderNotifyState();
    if (permission === 'granted') toast('Desktop alerts enabled', 'success');
    else if (permission === 'denied') toast('Desktop alerts were blocked in the browser', 'error');
  } catch (_) {
    toast('Could not request notification permission', 'error');
  }
}

/* ------------------------------------------------------------------- pulse */
function renderFeaturedSetup(b) {
  const node = $('#featured-setup');
  if (!node) return;
  if (state.featuredChart) { state.featuredChart.destroy(); state.featuredChart = null; }

  const pick = (b.picks.bull || [])[0] || (b.picks.bear || [])[0];
  if (!pick) {
    node.innerHTML = `
      <div class="featured-empty">
        ${icon('chart')}
        <div><b>No qualified setup on this session.</b><span>The screen found no structure worth drawing. A blank board is a valid answer — check the ranked names in X-Ray.</span></div>
        <button class="btn btn-sm" data-goto-view="xray">Open X-Ray</button>
      </div>`;
    return;
  }

  const a = pick.analysis || {};
  const s = a.setup;
  const side = (s && s.side) || pick.side || 'bull';
  const isBull = side === 'bull';
  const target = s && s.targets && s.targets[0] ? s.targets[0].price : null;
  const targetLabel = s && s.targets && s.targets[0] ? s.targets[0].label : (isBull ? 'R1' : 'S1');
  const stopLabel = isBull ? 'S1' : 'R1';
  const fresh = s && s.block && s.block.status === 'fresh';
  const accent = isBull ? 'green' : 'red';

  node.innerHTML = `
    <div class="featured-head">
      <div class="featured-id">
        <div class="eyebrow">${icon('chart')} Featured structure · ${isBull ? 'strongest long' : 'strongest short'} · 5-minute</div>
        <div class="featured-title">
          <h3>${escapeHtml(pick.symbol)}</h3>
          <span class="featured-name">${escapeHtml(pick.name || '')} <i>·</i> ${escapeHtml(pick.sector || '')}</span>
          <span class="chip chip-${accent}">${side.toUpperCase()}</span>
          ${s && s.block ? `<span class="blk-status ${escapeHtml(s.block.status)}">OB ${escapeHtml(s.block.status)}</span>` : ''}
        </div>
      </div>
      <div class="featured-quote">
        <div class="price">${price(pick.price)}</div>
        <span class="pct ${toneClass(pick.pct)}">${pct(pick.pct)}</span>
        <span class="featured-rule">${escapeHtml(pick.rule || 'PICK')}</span>
      </div>
    </div>
    <div class="featured-body">
      <div class="featured-chart" data-symbol="${escapeHtml(pick.symbol)}" title="Open the full ${escapeHtml(pick.symbol)} analysis">
        <canvas></canvas>
        <span class="chart-tag">5m candles · VWAP · order blocks</span>
        <div class="featured-legend">
          <span><i class="lg-demand"></i>demand</span>
          <span><i class="lg-supply"></i>supply</span>
          <span><i class="lg-zone"></i>entry zone</span>
          <span><i class="lg-vwap"></i>VWAP</span>
        </div>
      </div>
      <aside class="featured-side">
        <div class="feat-plan">
          <div class="feat-plan-head"><span>Trade plan</span><span>${s && s.rr != null ? `${s.rr.toFixed(1)}× R:R` : 'structure only'}</span></div>
          <div class="feat-level entry"><span>Entry Z</span><b>${s ? price(s.entry) : '—'}</b></div>
          <div class="feat-level stop"><span>Stop ${stopLabel}</span><b>${s ? price(s.stop) : '—'}</b></div>
          <div class="feat-level target"><span>Target ${targetLabel}</span><b>${s ? price(target) : '—'}</b></div>
        </div>
        <div class="feat-facts">
          <div><span>Risk</span><b>${s && s.riskPct != null ? `${s.riskPct.toFixed(2)}%` : '—'}</b></div>
          <div><span>Distance</span><b>${s && s.distancePct != null ? `${s.distancePct.toFixed(2)}%` : '—'}</b></div>
          <div><span>Bars</span><b>${a.metrics && a.metrics.bars ? a.metrics.bars : '—'}</b></div>
          <div><span>Conviction</span><b>${s && s.conviction != null ? s.conviction : '—'}</b></div>
        </div>
        <div class="feat-context">${escapeHtml((s && s.vwapContext) || a.vwapContext || '')}</div>
        <div class="feat-actions">
          <button class="btn btn-primary" data-symbol="${escapeHtml(pick.symbol)}">Open full analysis ${icon('arrow-right')}</button>
          <button class="btn" data-goto-view="picks">All ${(b.picks.bull || []).length + (b.picks.bear || []).length} picks</button>
        </div>
      </aside>
    </div>`;

  const canvas = node.querySelector('canvas');
  if (canvas && s) {
    state.featuredChart = new PriceChart(canvas, { volume: true });
    state.featuredChart.setData({
      candles: pick.candles || a.candles || [],
      vwap: pick.vwap || a.vwap || [],
      blocks: a.blocks || [],
      sweeps: a.sweeps || [],
      setup: s,
      side,
    });
  }
}

function renderMoneyFlow() {
  const node = $('#money-flow');
  if (!node || !state.board) return;
  const flow = buildMoneyFlow(rowsForUniverse());
  const prevScroll = node.querySelector('.mf-scroll');
  const scrollTop = prevScroll ? prevScroll.scrollTop : 0;

  if (!flow.count || flow.maxAbsCr <= 0) {
    node.innerHTML = `
      <div class="mf-head">
        <div class="mf-id">
          <div class="eyebrow">${icon('flow')} Money flow · overview chart</div>
          <h3 class="mf-title">Where the money is going</h3>
        </div>
      </div>
      <div class="mf-empty">
        ${icon('flow')}
        <div><b>No directional money flow in this scan.</b><span>Every scanned stock printed flat at mid-range or had no usable turnover, so there is nothing to split between buyers and sellers yet. Refresh when the tape moves.</span></div>
      </div>`;
    return;
  }

  const side = flow.netCr > 1e-9 ? 'in' : flow.netCr < -1e-9 ? 'out' : 'flat';
  const verdict = side === 'in' ? 'Buyers in control' : side === 'out' ? 'Sellers in control' : 'Balanced tape';
  const verdictChip = side === 'in' ? 'chip-green' : side === 'out' ? 'chip-red' : 'chip-ink';
  const buyPct = Math.round(Math.min(100, Math.max(0, flow.buySharePct)));
  const sellPct = 100 - buyPct;
  const topIn = flow.inflow[0];
  const topOut = flow.outflow[0];
  const session = state.board.market ? state.board.market.sessionDate : null;
  const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

  const rowHtml = (f, dir) => {
    if (!f) return '<span class="mf-row mf-ghost" aria-hidden="true"></span>';
    const width = (Math.abs(f.netCr) / flow.maxAbsCr) * 100;
    const desc = describeFlowRow(f);
    return `<button type="button" class="mf-row mf-${dir}" data-symbol="${escapeHtml(f.symbol)}" data-flow="${dir}" data-net="${f.netCr.toFixed(2)}" title="${escapeHtml(desc)}" aria-label="${escapeHtml(desc)}"><span class="mf-val">${escapeHtml(formatFlowCr(f.netCr, { unit: false }))}</span><span class="mf-bar-wrap"><i class="mf-bar" style="width:${width.toFixed(2)}%"></i></span><span class="mf-sym">${escapeHtml(f.symbol)}</span></button>`;
  };
  const shownPairs = Math.min(flow.pairCount, MF_PAIR_CAP);
  let outRows = '';
  let inRows = '';
  for (let i = 0; i < shownPairs; i++) {
    outRows += rowHtml(flow.outflow[i], 'out');
    inRows += rowHtml(flow.inflow[i], 'in');
  }
  const flatNote = flow.flatCount
    ? ` ${flow.flatCount} neutral ${flow.flatCount === 1 ? 'name is' : 'names are'} left off.`
    : '';
  const capNote = flow.inflowCount > shownPairs || flow.outflowCount > shownPairs
    ? ` The chart lists the ${shownPairs} largest on each side; every directional name is included in the totals.`
    : '';

  node.innerHTML = `
    <div class="mf-head">
      <div class="mf-id">
        <div class="eyebrow">${icon('flow')} Money flow · overview chart</div>
        <h3 class="mf-title">Where the money is going</h3>
        <p class="mf-sub">${flow.count} NSE-listed stocks on one shared scale: estimated outflows on the left, estimated inflows on the right. Click any bar to open the stock.${flatNote}${capNote}</p>
      </div>
      <div class="mf-net ${side}">
        <div class="mf-net-label">Net estimated flow <span class="chip ${verdictChip}">${verdict}</span></div>
        <div class="mf-net-value ${side}">${escapeHtml(formatFlowCr(flow.netCr))}</div>
        <div class="mf-net-note">${plural(flow.count, 'name')} · ${escapeHtml(formatFlowCr(flow.directionalCr, { sign: false }))} directional turnover · ${escapeHtml(sessionLabel(session))}</div>
      </div>
    </div>
    <div class="mf-stats">
      <div class="mf-stat">
        <div class="stat-label"><i class="mf-dot in"></i> Money coming in</div>
        <div class="mf-stat-value in">${escapeHtml(formatFlowCr(flow.inflowCr))}</div>
        <div class="stat-foot">${topIn ? `${plural(flow.inflowCount, 'stock')} · biggest ${escapeHtml(topIn.symbol)} ${escapeHtml(formatFlowCr(topIn.netCr))}` : 'No stock with estimated net inflow'}</div>
      </div>
      <div class="mf-stat">
        <div class="stat-label"><i class="mf-dot out"></i> Money leaving</div>
        <div class="mf-stat-value out">${escapeHtml(formatFlowCr(-flow.outflowCr))}</div>
        <div class="stat-foot">${topOut ? `${plural(flow.outflowCount, 'stock')} · biggest ${escapeHtml(topOut.symbol)} ${escapeHtml(formatFlowCr(topOut.netCr))}` : 'No stock with estimated net outflow'}</div>
      </div>
      <div class="mf-stat mf-stat-split">
        <div class="stat-label">Buyers vs sellers <span class="mf-stat-hint">share of directional turnover</span></div>
        <div class="mf-meter" role="img" aria-label="${buyPct}% of directional turnover estimated as inflows and ${sellPct}% as outflows">
          <i class="mf-meter-in" style="width:${buyPct}%"></i>
          <i class="mf-meter-out" style="width:${sellPct}%"></i>
        </div>
        <div class="mf-meter-legend"><span><b class="in">${buyPct}%</b> buyers</span><span class="mf-meter-mid">${escapeHtml(formatFlowCr(flow.directionalCr, { sign: false }))}</span><span>sellers <b class="out">${sellPct}%</b></span></div>
      </div>
    </div>
    <div class="mf-axis">
      <div class="mf-axis-half out"><span class="mf-axis-dir">← Money leaving</span><span class="mf-axis-meta">${plural(flow.outflowCount, 'stock')} · ₹ crore</span></div>
      <div class="mf-axis-half in"><span class="mf-axis-meta">${plural(flow.inflowCount, 'stock')} · ₹ crore</span><span class="mf-axis-dir">Money coming in →</span></div>
    </div>
    <div class="mf-scroll" tabindex="0" role="region" aria-label="Estimated money flow by stock: outflows on the left, inflows on the right">
      <div class="mf-cols">
        <div class="mf-col out">${outRows}</div>
        <div class="mf-col in">${inRows}</div>
      </div>
    </div>
    <div class="mf-foot">
      <p class="mf-method"><b>How it is estimated:</b> pressure = 60% close location in the day's range + 40% session move (capped at ±3%). Each stock's turnover is split into inflow or outflow by that pressure; both halves share one ₹ crore scale.</p>
      <span class="mf-tag">Estimate · not exchange fund-flow data</span>
    </div>`;

  const nextScroll = node.querySelector('.mf-scroll');
  if (nextScroll && scrollTop) nextScroll.scrollTop = scrollTop;
}

function renderPulse() {
  const b = state.board;
  if (!b) return;
  const m = b.market;
  const rows = rowsForUniverse();
  const turnover = rows.reduce((sum, r) => sum + (Number(r.turnoverCr) || 0), 0);
  const topPick = (b.picks.bull || [])[0];
  const stats = $('#pulse-stats');
  if (stats) {
    stats.innerHTML = `
      <div class="stat-cell">
        <div class="stat-label">${icon('flow')} Breadth</div>
        <div class="stat-value ${m.breadthPct >= 50 ? 'bull' : 'bear'}">${m.breadthPct}<small>%</small></div>
        <div class="stat-foot">${m.bullCount} up · ${m.bearCount} down · ${m.flatCount} flat</div>
      </div>
      <div class="stat-cell">
        <div class="stat-label">${icon('chart')} Average move</div>
        <div class="stat-value ${toneClass(m.avgPct)}">${pct(m.avgPct)}</div>
        <div class="stat-foot">Median ${pct(m.medianPct)} · vs previous close</div>
      </div>
      <div class="stat-cell">
        <div class="stat-label">${icon('layers')} Turnover</div>
        <div class="stat-value">${turnover >= 1000 ? `${(turnover / 1000).toFixed(1)}k` : turnover.toFixed(0)}<small>cr</small></div>
        <div class="stat-foot">Across ${rows.length} quoted NSE stocks</div>
      </div>
      <div class="stat-cell">
        <div class="stat-label">${icon('star')} Lead pick</div>
        <div class="stat-value" style="font-size:${topPick ? '18px' : '22px'};letter-spacing:-.02em">${topPick ? escapeHtml(topPick.symbol) : '—'}</div>
        <div class="stat-foot">${topPick ? `${pct(topPick.pct)} · ${escapeHtml(topPick.sector)}` : 'No clean setup'}</div>
      </div>
      <div class="stat-cell">
        <div class="stat-label">${icon('clock')} Session</div>
        <div class="stat-value" style="font-size:16px;letter-spacing:-.02em">${escapeHtml(sessionLabel(b.market.sessionDate))}</div>
        <div class="stat-foot">${escapeHtml(m.detail || '')}</div>
      </div>`;
  }

  renderMoneyFlow();
  renderFeaturedSetup(b);

  const summary = $('#market-summary');
  if (summary) {
    const total = m.total || 1;
    const bullW = (m.bullCount / total) * 100;
    const bearW = (m.bearCount / total) * 100;
    const flatW = Math.max(0, 100 - bullW - bearW);
    summary.innerHTML = `
      <div class="market-head">
        <div>
          <div class="eyebrow">Market internals</div>
          <div class="market-big ${m.breadthPct >= 50 ? 'bull' : 'bear'}">${m.breadthPct}<small>% advancing</small></div>
          <div class="market-caption">${m.bullCount} of ${m.total} NSE-listed stocks above their previous close. ${escapeHtml(m.leading ? `${m.leading.sector} leads at ${pct(m.leading.avg)}` : '')}${m.lagging ? ` · ${m.lagging.sector} lags at ${pct(m.lagging.avg)}` : ''}.</div>
        </div>
        <span class="chip ${m.state === 'open' ? 'chip-green' : 'chip-ink'}">${escapeHtml(m.label || 'Closed')}</span>
      </div>
      <div class="breadth-block">
        <div class="meter" role="img" aria-label="${m.bullCount} advancing, ${m.bearCount} declining">
          <i class="m-bull" style="width:${bullW}%"></i>
          <i class="m-flat" style="width:${flatW}%"></i>
          <i class="m-bear" style="width:${bearW}%"></i>
        </div>
        <div class="meter-legend">
          <span><i style="background:var(--green)"></i>${m.bullCount} advancing</span>
          <span>${escapeHtml(sessionLabel(b.market.sessionDate))}</span>
          <span><i style="background:var(--red)"></i>${m.bearCount} declining</span>
        </div>
      </div>
      <div class="metrics-4">
        <div class="metric-cell"><div class="stat-label">Advances</div><div class="v bull">${m.bullCount}</div></div>
        <div class="metric-cell"><div class="stat-label">Declines</div><div class="v bear">${m.bearCount}</div></div>
        <div class="metric-cell"><div class="stat-label">Avg move</div><div class="v ${toneClass(m.avgPct)}">${pct(m.avgPct)}</div></div>
        <div class="metric-cell"><div class="stat-label">Participation</div><div class="v">${m.participation != null ? `${m.participation}%` : '—'}</div></div>
      </div>`;
  }

  const mapCard = $('#market-map-card');
  if (mapCard) {
    const sorted = [...(m.dots || [])].sort((a, c) => c.pct - a.pct);
    const peak = Math.max(...sorted.map(d => Math.abs(d.pct)), 1);
    mapCard.innerHTML = `
      <div class="card-head">
        <div class="card-title">${icon('grid')} Market map <span class="muted mono" style="font-size:9px;font-weight:400">${sorted.length} names</span></div>
        <span class="tiny mono muted">click a square</span>
      </div>
      <div class="card-body">
        <div class="market-map">
          ${sorted.map(d => {
            const strength = Math.min(1, Math.abs(d.pct) / Math.max(2.5, peak));
            const mix = Math.round(22 + strength * 76);
            const color = d.pct >= 0 ? 'green' : 'red';
            return `<button class="map-dot ${d.pick ? 'pick' : ''}" data-symbol="${escapeHtml(d.symbol)}" title="${escapeHtml(d.symbol)} · ${escapeHtml(d.name)} · ${pct(d.pct)} · ${escapeHtml(d.sector)}${d.pick ? ' · PICK' : ''}${d.eventRisk ? ' · event risk' : ''}" style="background:color-mix(in srgb, var(--${color}) ${mix}%, var(--surface-3))" aria-label="${escapeHtml(d.symbol)} ${pct(d.pct)}"></button>`;
          }).join('')}
        </div>
        <div class="map-legend">
          <span class="lg"><i class="sw" style="background:var(--red)"></i> weakest</span>
          <span class="lg"><i class="sw" style="background:var(--surface-3)"></i> flat</span>
          <span class="lg"><i class="sw" style="background:var(--green)"></i> strongest</span>
          <span class="grow"></span>
          <span class="lg"><i class="sw sw-pick"></i> pick</span>
        </div>
      </div>`;
  }

  const sectorCard = $('#sector-pulse');
  if (sectorCard) {
    const list = [...b.sectors].sort((a, c) => a.rank - c.rank).slice(0, 9);
    sectorCard.innerHTML = `
      <div class="card-head">
        <div class="card-title">${icon('layers')} Sector pulse</div>
        <button class="btn btn-sm btn-ghost" data-goto-view="sectors">All ${b.sectors.length} sectors ${icon('arrow-right')}</button>
      </div>
      <div class="sector-rows">
        ${list.map(s => `
          <div class="sector-row" data-goto-sector="${escapeHtml(s.name)}" title="Open ${escapeHtml(s.name)} in X-Ray">
            <div><span class="name">${escapeHtml(s.name)}</span><span class="count">${s.bull} up · ${s.bear} down</span></div>
            <div class="bar-track breadth-mini"><div class="bar-fill" style="width:${s.breadth}%;background:${s.avg >= 0 ? 'var(--green)' : 'var(--red)'};opacity:.75"></div></div>
            <div class="avg ${toneClass(s.avg)}">${pct(s.avg, 2)}</div>
            <div class="cells-mini">${s.cells.slice(0, 4).map(c => `<i style="background:var(--${c.pct >= 0 ? 'green' : 'red'});opacity:${Math.min(1, 0.35 + Math.abs(c.pct) / 3)}"></i>`).join('')}</div>
          </div>`).join('')}
      </div>`;
  }

  renderLeaderCard('#leader-bull', b.board.bull, 'bull', 'Strongest');
  renderLeaderCard('#leader-bear', b.board.bear, 'bear', 'Weakest');
  renderSweepRadar();
}

function renderSweepRadar() {
  const node = $('#sweep-radar');
  const b = state.board;
  if (!node || !b) return;
  const seen = new Set();
  const sweeps = [];
  for (const r of [...b.board.bull, ...b.board.bear]) {
    const sw = r.analysis && r.analysis.sweep;
    if (!sw || seen.has(r.symbol)) continue;
    seen.add(r.symbol);
    sweeps.push({ ...sw, symbol: r.symbol });
  }
  sweeps.sort((a, c) => a.age - c.age || c.score - a.score);
  const list = sweeps.slice(0, 6);
  node.innerHTML = `
    <div class="card-head">
      <div class="card-title">${icon('zap')} Sweep radar <span class="muted mono" style="font-size:9px;font-weight:400">5m stop runs</span></div>
      <span class="chip ${list.length ? 'chip-amber' : 'chip-ink'}">${list.length ? `${list.length} recent` : 'quiet'}</span>
    </div>
    ${list.length ? `<div class="sweep-radar-list">
      ${list.map(sw => `<button type="button" class="sweep-radar-row" data-symbol="${escapeHtml(sw.symbol)}" title="${escapeHtml(`${sw.symbol} · ${sweepTitle(sw)}`)}">
        <span class="sweep-dir ${sw.dir}">${sw.dir === 'bear' ? '↑' : '↓'}</span>
        <span class="sweep-id"><b>${escapeHtml(sw.symbol)}</b><span>${sw.dir === 'bear' ? 'above' : 'below'} ${escapeHtml(sw.label)} ${price(sw.level)} · ${escapeHtml(sw.timeLabel || '')}</span></span>
        <span class="sweep-age">${sw.age <= 0 ? 'this bar' : `${sw.age} ${sw.age === 1 ? 'bar' : 'bars'}`}</span>
        <span class="sweep-quality" title="Sweep quality">${sw.score}</span>
      </button>`).join('')}
    </div>` : `<div class="sweep-radar-empty">${icon('zap')}<div><b>No recent stop run.</b><span>No charted name swept its opening range or a confirmed swing in the last two hours. The scanner keeps watching.</span></div></div>`}
    <div class="sweep-radar-foot">A wick through a tracked level that closes back inside. Charted board names only · quality 0–100.</div>`;
}

function renderLeaderCard(selector, rows, side, label) {
  const node = $(selector);
  if (!node) return;
  const list = rows.slice(0, 6);
  const accent = side === 'bull' ? 'var(--green)' : 'var(--red)';
  node.innerHTML = `
    <div class="card-head">
      <div class="card-title">${icon(side === 'bull' ? 'arrow-up-right' : 'arrow-down-right')} ${label}</div>
      <span class="chip ${side === 'bull' ? 'chip-green' : 'chip-red'}">${side.toUpperCase()} ${rows.length}</span>
    </div>
    <div class="lead-list">
      ${list.map(r => `
        <div class="lead-row" data-symbol="${escapeHtml(r.symbol)}">
          <div><span class="sym">${escapeHtml(r.symbol)}</span><span class="nm">${escapeHtml(r.sector)} · ${r.percentile != null ? `${r.percentile}th pct` : ''}</span></div>
          <div class="spark ${toneClass(r.pct)}">${sparkSvg(r.spark, { w: 72, h: 22, stroke: accent, fill: accent })}</div>
          <div class="pct ${toneClass(r.pct)}">${pct(r.pct)}</div>
        </div>`).join('')}
    </div>`;
}

/* ------------------------------------------------------------------- picks */
function pickCard(p, rank) {
  const a = p.analysis || {};
  const s = a.setup;
  if (!s) return '';
  const side = s.side || p.side;
  const isBull = side === 'bull';
  const target = s.targets && s.targets[0] ? s.targets[0].price : null;
  const stopLabel = isBull ? 'S1' : 'R1';
  const targetLabel = s.targets && s.targets[0] ? s.targets[0].label : (isBull ? 'R1' : 'S1');
  const fresh = s.block && s.block.status === 'fresh';
  const sweepTag = recentSweep(a.sweep)
    ? `<span class="rule-tag sweep-rule" title="${escapeHtml(sweepTitle(a.sweep))}">${icon('zap')} SWEEP${a.sweep.dir === 'bear' ? '↑' : '↓'}</span>`
    : '';
  return `
    <article class="pick-card ${isBull ? 'bull' : 'bear'}" data-symbol="${escapeHtml(p.symbol)}" tabindex="0" role="button" aria-label="${escapeHtml(p.symbol)} pick details">
      <div class="pick-head">
        <div class="pick-id">
          <div class="pick-rank">Pick <b>${String(rank).padStart(2, '0')}</b> · ${escapeHtml(p.sector)}</div>
          <div class="pick-sym">${escapeHtml(p.symbol)}</div>
          <div class="pick-name">${escapeHtml(p.name || '')}</div>
        </div>
        <div class="pick-quote">
          <div class="price">${price(p.price)}</div>
          <span class="pct ${toneClass(p.pct)}">${pct(p.pct)}</span>
        </div>
      </div>
      <div class="pick-chart" aria-hidden="true">
        <canvas></canvas>
        <span class="chart-tag">5m · OB ${fresh ? 'fresh' : 'tested'}</span>
      </div>
      <div class="pick-body">
        <div class="pick-zones">
          <div class="pick-zone entry"><span class="label">Entry Z</span><span class="val">${price(s.entry)}</span></div>
          <div class="pick-zone stop"><span class="label">Stop ${stopLabel}</span><span class="val">${price(s.stop)}</span></div>
          <div class="pick-zone target"><span class="label">Target ${targetLabel}</span><span class="val">${price(target)}</span></div>
        </div>
        <div class="pick-meta">
          <span>R:R <b>${s.rr != null ? `${s.rr.toFixed(1)}×` : '—'}</b></span>
          <span>Risk <b>${s.riskPct != null ? `${s.riskPct.toFixed(2)}%` : '—'}</b></span>
          <span>${escapeHtml(s.vwapContext || '')}</span>
        </div>
        <div class="pick-stats">
          <div class="pick-stat"><div class="k">Distance</div><div class="v">${s.distancePct != null ? `${s.distancePct.toFixed(2)}%` : '—'}</div></div>
          <div class="pick-stat"><div class="k">Bars</div><div class="v">${a.metrics && a.metrics.bars ? a.metrics.bars : '—'}</div></div>
          <div class="conviction"><span class="tiny mono muted">CONV</span><span class="conv-track"><i style="width:${Math.max(4, s.conviction || 0)}%"></i></span><b class="mono" style="font-size:10px">${s.conviction != null ? s.conviction : '—'}</b></div>
        </div>
      </div>
      <div class="pick-foot">
        <span class="rule-tag">${icon('star')} ${escapeHtml(p.rule || 'PICK')}</span>
        ${sweepTag}
        <span class="pick-open">Open ${icon('arrow-right')}</span>
      </div>
    </article>`;
}

function renderPicks() {
  for (const chart of state.pickCharts) chart.destroy();
  state.pickCharts = [];
  const b = state.board;
  if (!b) return;
  const grid = $('#picks-content');
  if (!grid) return;
  const groups = [
    { side: 'bull', label: 'Long side', rows: b.picks.bull || [], accent: 'green' },
    { side: 'bear', label: 'Short side', rows: b.picks.bear || [], accent: 'red' },
  ];
  grid.innerHTML = groups.map(group => `
    <div class="picks-group">
      <div class="section-rule">
        <h2 style="color:var(--${group.accent})">${group.side === 'bull' ? 'Long' : 'Short'} side</h2>
        <span class="line"></span>
        <span class="note">${group.rows.length} pick${group.rows.length === 1 ? '' : 's'} · max 2 per sector</span>
      </div>
      ${group.rows.length ? `<div class="picks-grid">${group.rows.map((p, i) => pickCard(p, i + 1)).join('')}</div>`
        : `<div class="notice"><span class="icon">${icon('info').replace('<svg', '<svg')}</span><div>No clean ${group.side} setup passed the filters on this session. A blank side is a valid answer.</div></div>`}
    </div>`).join('');

  // pick mini charts
  for (const card of $$('#picks-content .pick-card')) {
    const pick = [...(b.picks.bull || []), ...(b.picks.bear || [])].find(p => p.symbol === card.dataset.symbol);
    if (!pick) continue;
    const canvas = card.querySelector('canvas');
    const chart = new PriceChart(canvas, { mini: true, volume: false, crosshair: false });
    const a = pick.analysis || {};
    chart.setData({
      candles: pick.candles || a.candles || [],
      vwap: pick.vwap || a.vwap || [],
      blocks: a.blocks || [],
      setup: a.setup,
      side: a.setup && a.setup.side,
    });
    state.pickCharts.push(chart);
  }

  const note = $('#picks-note');
  if (note) {
    const eventNames = b.board.bull.concat(b.board.bear).filter(r => r.eventRisk).slice(0, 3).map(r => r.symbol);
    note.innerHTML = `${icon('shield')}<div><b>How the three are chosen.</b> A name must pass the structural screen, sit inside its sector's two-pick cap, and rank in the top three on its side. ${eventNames.length ? `Event-risk names excluded this session: <span class="mono">${eventNames.join(', ')}</span>.` : 'No event-risk names were in contention.'} <button class="btn btn-sm btn-ghost" data-goto-view="guide" style="padding:0 4px;min-height:0;vertical-align:baseline">Read the method ${icon('arrow-right')}</button></div>`;
  }
}

/* ------------------------------------------------------------------- board */
function scoreHint(r) {
  const ex = r.explain;
  if (!ex || !Array.isArray(ex.components) || !ex.components.length) return '';
  const top = [...ex.components].sort((a, b) => b.points - a.points).slice(0, 3)
    .map(c => `${c.label.toLowerCase()} ${c.points.toFixed(1)}`).join(' · ');
  const penalty = ex.penaltyPoints > 0 ? ` · give-back −${ex.penaltyPoints.toFixed(1)}` : '';
  return `Score ${Math.round(r.score || 0)} of 100 — ${top}${penalty}`;
}

function boardRow(r) {
  const a = r.analysis;
  const side = r.side;
  const rule = r.rule || '—';
  const isPick = !!r.pick;
  const muted = !isPick;
  return `
    <div class="board-row ${isPick ? 'picked' : ''}" data-symbol="${escapeHtml(r.symbol)}" tabindex="0" aria-label="${escapeHtml(r.symbol)} rank ${r.rank}">
      <span class="b-rank">${String(r.rank).padStart(2, '0')}</span>
      <div class="b-sym">
        <span class="s">${escapeHtml(r.symbol)}${isPick ? icon('star') : ''}${r.eventRisk ? `<span class="chip chip-red" style="height:14px;font-size:6.5px;padding:0 4px">EVENT</span>` : ''}${r.choppy ? `<span class="chip" style="height:14px;font-size:6.5px;padding:0 4px">CHOP</span>` : ''}${recentSweep(r.sweep) ? `<span class="chip chip-amber sweep-chip" title="${escapeHtml(sweepTitle(r.sweep))}">SWEEP${r.sweep.dir === 'bear' ? '↑' : '↓'}</span>` : ''}<span class="b-spark ${toneClass(r.pct)}" aria-hidden="true">${sparkSvg(r.spark, { w: 54, h: 16, stroke: 'currentColor', fill: 'currentColor' })}</span></span>
        <span class="m"><span>${escapeHtml(r.sector)}</span><span>·</span><span class="${muted ? '' : 'amber'}" title="${escapeHtml(rule)}">${escapeHtml(rule)}</span></span>
      </div>
      <div class="b-price">${price(r.price)}</div>
      <div class="b-pct ${toneClass(r.pct)}">${pct(r.pct)}</div>
      <div class="b-score" title="${escapeHtml(scoreHint(r))}"><span class="n">${r.score != null ? Math.round(r.score) : '—'}</span><span class="bar-track"><span class="bar-fill" style="width:${Math.max(3, Math.min(100, r.score || 0))}%"></span></span></div>
    </div>`;
}

function renderBoard() {
  const b = state.board;
  if (!b) return;
  const write = (selector, rows, side) => {
    const node = $(selector);
    if (!node) return;
    node.innerHTML = `
      <div class="card-head">
        <div class="card-title">${icon(side === 'bull' ? 'arrow-up-right' : 'arrow-down-right')} ${side === 'bull' ? 'Bull' : 'Bear'} board</div>
        <span class="chip ${side === 'bull' ? 'chip-green' : 'chip-red'}">${rows.length} ranked</span>
      </div>
      <div class="board-head"><span>#</span><span>Contract</span><span style="text-align:right">LTP</span><span style="text-align:right">Move</span><span style="text-align:right">Score</span></div>
      ${rows.map(boardRow).join('')}`;
  };
  write('#board-bull', b.board.bull, 'bull');
  write('#board-bear', b.board.bear, 'bear');
  applyBoardView();
}

function applyBoardView() {
  const bull = $('#board-bull');
  const bear = $('#board-bear');
  if (!bull || !bear) return;
  bull.classList.toggle('hide', state.boardView === 'bear');
  bear.classList.toggle('hide', state.boardView === 'bull');
  for (const btn of $$('[data-board-view]')) btn.classList.toggle('active', btn.dataset.boardView === state.boardView);
}

/* ----------------------------------------------------------------- sectors */
function renderSectors() {
  const b = state.board;
  if (!b) return;
  const sectors = [...b.sectors].sort((a, c) => a.rank - c.rank);
  const summary = $('#sector-summary');
  if (summary) {
    const above = sectors.filter(s => s.breadth >= 50).length;
    const total = sectors.reduce((sum, s) => sum + s.total, 0);
    const leaders = sectors[0];
    const laggard = sectors[sectors.length - 1];
    summary.innerHTML = `
      <div class="sec-stat"><div class="k">Sectors scanned</div><div class="v">${sectors.length}</div><div class="tiny muted">${total} quoted stocks</div></div>
      <div class="sec-stat"><div class="k">Above 50% breadth</div><div class="v ${above > sectors.length / 2 ? 'bull' : 'bear'}">${above}<span class="muted" style="font-size:11px"> / ${sectors.length}</span></div><div class="tiny muted">more than half advancing</div></div>
      <div class="sec-stat"><div class="k">Leading sector</div><div class="v" style="font-size:13px;letter-spacing:0">${escapeHtml(leaders ? leaders.name : '—')}</div><div class="tiny bull">${leaders ? pct(leaders.avg) : ''}</div></div>
      <div class="sec-stat"><div class="k">Lagging sector</div><div class="v" style="font-size:13px;letter-spacing:0">${escapeHtml(laggard ? laggard.name : '—')}</div><div class="tiny bear">${laggard ? pct(laggard.avg) : ''}</div></div>`;
  }
  const grid = $('#sector-grid');
  if (!grid) return;
  grid.innerHTML = sectors.map(s => {
    const barBull = s.total ? (s.bull / s.total) * 100 : 0;
    const barBear = s.total ? (s.bear / s.total) * 100 : 0;
    return `
      <div class="sector-card">
        <div class="sc-head">
          <div>
            <div class="sc-rank">#${String(s.rank).padStart(2, '0')}</div>
            <button class="sc-name" data-goto-sector="${escapeHtml(s.name)}" style="text-align:left" title="Filter X-Ray by ${escapeHtml(s.name)}">${escapeHtml(s.name)}</button>
          </div>
          <div class="sc-avg ${toneClass(s.avg)}">${pct(s.avg)}</div>
        </div>
        <div class="sc-bar">
          <i style="width:${barBull}%;background:var(--green)"></i>
          <i style="width:${barBear}%;background:var(--red)"></i>
        </div>
        <div class="sc-meta"><span>${s.bull} up · ${s.bear} down</span><span>${s.breadth}% breadth</span></div>
        <div class="sc-cells">
          ${s.cells.slice(0, 7).map(c => `<button class="sc-cell" data-symbol="${escapeHtml(c.symbol)}" title="${escapeHtml(c.name)} ${pct(c.pct)}"><i style="background:var(--${c.pct >= 0 ? 'green' : 'red'})"></i>${escapeHtml(c.symbol)} <span class="${toneClass(c.pct)}">${pct(c.pct, 1)}</span></button>`).join('')}
          ${s.cells.length > 7 ? `<span class="sc-cell" style="color:var(--ink-3)">+${s.cells.length - 7}</span>` : ''}
        </div>
      </div>`;
  }).join('');
}

/* ------------------------------------------------------------------- x-ray */
function xrayRows() {
  const rows = rowsForUniverse();
  const q = state.xray.q.trim().toUpperCase();
  let out = rows.filter(r => {
    if (state.xray.side !== 'all' && r.side !== state.xray.side) return false;
    if (state.xray.sector !== 'all' && r.sector !== state.xray.sector) return false;
    if (q && !(`${r.symbol} ${r.name} ${r.sector}`.toUpperCase().includes(q))) return false;
    return true;
  });
  const dir = state.xray.dir;
  const key = state.xray.sort;
  const cmp = {
    rank: (a, c) => ((a.rank || 999) - (c.rank || 999)) || ((c.score || 0) - (a.score || 0)) || a.symbol.localeCompare(c.symbol),
    symbol: (a, c) => a.symbol.localeCompare(c.symbol),
    sector: (a, c) => (a.sector || '').localeCompare(c.sector || '') || ((c.score || 0) - (a.score || 0)),
    price: (a, c) => (a.price || 0) - (c.price || 0),
    pct: (a, c) => (a.pct || 0) - (c.pct || 0),
    rs: (a, c) => ((a.rs == null ? -999 : a.rs) - (c.rs == null ? -999 : c.rs)),
    score: (a, c) => (a.score || 0) - (c.score || 0),
    percentile: (a, c) => (a.percentile || 0) - (c.percentile || 0),
  }[key] || null;
  if (cmp) out = [...out].sort((a, c) => cmp(a, c) * dir);
  return out;
}

function renderXray() {
  const b = state.board;
  if (!b) return;
  const select = $('#xray-sector');
  if (select) {
    const current = state.xray.sector;
    const names = [...new Set([...b.sectors].map(s => s.name))].sort();
    select.innerHTML = `<option value="all">All sectors</option>${names.map(n => `<option value="${escapeHtml(n)}" ${n === current ? 'selected' : ''}>${escapeHtml(n)}</option>`).join('')}`;
    if (![...select.options].some(o => o.value === current)) {
      state.xray.sector = 'all';
      select.value = 'all';
    }
  }
  const side = $('#xray-side');
  if (side) side.value = state.xray.side;
  const q = $('#xray-q');
  if (q && q.value !== state.xray.q) q.value = state.xray.q;

  const rows = xrayRows();
  const count = $('#xray-count');
  if (count) count.textContent = `${rows.length} of ${rowsForUniverse().length} quoted names`;
  const wrap = $('#xray-table');
  if (!wrap) return;
  const limit = Math.max(XRAY_PAGE, state.xray.limit || XRAY_PAGE);
  const visible = rows.slice(0, limit);
  const cols = [
    ['symbol', 'Contract', 'left'],
    ['sector', 'Sector', 'left'],
    ['price', 'LTP', 'right'],
    ['pct', 'Move', 'right'],
    ['rs', 'vs NIFTY', 'right'],
    ['score', 'Score', 'right'],
    ['percentile', 'Percentile', 'right'],
    ['rank', 'Board', 'right'],
  ];
  const sortIcon = key => state.xray.sort === key ? icon(state.xray.dir > 0 ? 'chevron-down' : 'chevron-up') : '';
  wrap.innerHTML = `
    <table class="xray-table">
      <thead><tr>
        <th style="width:38px"><button data-sort="rank"># ${sortIcon('rank')}</button></th>
        ${cols.map(([key, label, align]) => key === 'rank' ? '' : `<th><button data-sort="${key}" style="justify-content:${align === 'right' ? 'flex-end' : 'flex-start'}">${label} ${sortIcon(key)}</button></th>`).join('')}
        <th><button>Flag</button></th>
      </tr></thead>
      <tbody>
        ${visible.map(r => {
          const a = r.analysis;
          const flag = r.pick ? `<span class="t-flag pick">★ PICK ${r.pickRank ? `#${r.pickRank}` : ''}</span>`
            : r.eventRisk ? '<span class="t-flag risk">EVENT</span>'
            : r.choppy ? '<span class="t-flag">CHOP</span>'
            : a && a.setup ? `<span class="t-flag">${escapeHtml((a.setup.side || r.side).toUpperCase())} OB</span>` : '<span class="t-flag">—</span>';
          return `<tr class="${r.pick ? 'picked' : ''}" data-symbol="${escapeHtml(r.symbol)}">
            <td class="t-rank">${r.rank ? String(r.rank).padStart(2, '0') : '—'}</td>
            <td><div class="t-contract"><button class="watch-star ${watch.has(r.symbol) ? 'on' : ''}" data-watch="${escapeHtml(r.symbol)}" aria-pressed="${watch.has(r.symbol) ? 'true' : 'false'}" title="${watch.has(r.symbol) ? 'Remove from watchlist' : 'Add to watchlist'}">${icon(watch.has(r.symbol) ? 'star-fill' : 'star')}</button><span class="t-sym">${escapeHtml(r.symbol)}</span></div></td>
            <td class="t-sector">${escapeHtml(r.sector)}</td>
            <td class="t-num">${price(r.price)}</td>
            <td class="t-num ${toneClass(r.pct)}">${pct(r.pct)}</td>
            <td class="t-num ${toneClass(r.rs)}">${r.rs != null ? `${signed(r.rs, 2)}pp` : '—'}</td>
            <td><div class="t-score" title="${escapeHtml(scoreHint(r))}"><span class="bar-track"><span class="bar-fill" style="width:${Math.max(2, Math.min(100, r.score || 0))}%"></span></span><span class="t-num">${r.score != null ? Math.round(r.score) : '—'}</span></div></td>
            <td class="t-num">${r.percentile != null ? `${r.percentile}th` : '—'}</td>
            <td>${flag}</td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>
    ${rows.length > visible.length ? `<div class="table-more"><span class="tiny mono muted">Showing ${visible.length} of ${rows.length} names</span><button class="btn btn-sm" type="button" data-xray-more>${icon('chevron-down')} Show ${Math.min(XRAY_PAGE, rows.length - visible.length)} more</button></div>` : ''}`;
}

/* ----------------------------------------------------------------- screener */
function screenAllRows() {
  return rowsForUniverse();
}

function setScreenQuery(next) {
  state.screen.query = screener.saveQuery(next);
  state.screen.limit = SCREEN_PAGE;
  renderScreener();
}

function patchScreen(patch) {
  setScreenQuery({ ...state.screen.query, ...patch });
}

function saveCurrentScreen() {
  const input = $('#screen-name');
  try {
    const saved = screener.saveScreen(input ? input.value : '', state.screen.query);
    state.screen.saved = screener.savedScreens();
    if (input) input.value = '';
    renderScreener();
    toast(`Screen saved · ${saved.name}`, 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
}

function syncScreenControls(q) {
  const sector = $('#screen-sector');
  if (sector) {
    const names = [...new Set(screenAllRows().map(r => r.sector).filter(Boolean))];
    if (q.sector !== 'all' && !names.includes(q.sector)) names.push(q.sector);
    names.sort();
    const key = names.join('|');
    if (sector.dataset.sectors !== key) {
      sector.innerHTML = `<option value="all">All sectors</option>${names.map(n => `<option value="${escapeHtml(n)}">${escapeHtml(n)}</option>`).join('')}`;
      sector.dataset.sectors = key;
    }
    sector.value = q.sector;
  }

  const side = $('#screen-side');
  if (side) side.value = q.side;
  const rs = $('#screen-rs');
  if (rs) rs.value = q.rs;

  const values = [
    ['#screen-q', q.q],
    ['#screen-score', q.minScore || ''],
    ['#screen-move', q.minMove || ''],
    ['#screen-turnover', q.minTurnover || ''],
  ];
  for (const [selector, value] of values) {
    const el = $(selector);
    if (el && document.activeElement !== el && el.value !== String(value)) el.value = String(value);
  }

  for (const btn of $$('[data-screen-flag]')) {
    const on = !!q[btn.dataset.screenFlag];
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.classList.toggle('active', on);
  }

  const count = $('#screen-filter-count');
  if (count) {
    const n = activeFilterCount(q);
    count.textContent = `${n} filter${n === 1 ? '' : 's'}`;
  }
}

function renderScreenPresets(q) {
  const box = $('#screen-presets');
  if (!box) return;
  const builtIns = PRESETS.map(p => `
    <button type="button" class="screen-preset ${presetMatches(q, p) ? 'active' : ''}" data-screen-preset="${escapeHtml(p.key)}" title="${escapeHtml(p.note)}">${escapeHtml(p.label)}</button>
  `).join('');
  const saved = state.screen.saved.map(s => {
    const active = JSON.stringify(normalizeQuery(s.query)) === JSON.stringify(q);
    return `<span class="screen-preset-wrap">
      <button type="button" class="screen-preset ${active ? 'active' : ''}" data-screen-saved="${escapeHtml(s.id)}" title="Saved screen">${escapeHtml(s.name)}</button>
      <button type="button" class="screen-preset-x" data-screen-remove="${escapeHtml(s.id)}" aria-label="Delete saved screen ${escapeHtml(s.name)}" title="Delete saved screen">${icon('close')}</button>
    </span>`;
  }).join('');
  box.innerHTML = `<span class="screen-preset-label">Presets</span>${builtIns}${saved ? `<span class="screen-preset-split" aria-hidden="true"></span>${saved}` : ''}`;
}

function renderScreener() {
  const all = screenAllRows();
  const q = state.screen.query;
  if (!all.length && !state.board) return;

  syncScreenControls(q);
  renderScreenPresets(q);

  const rows = screenRowsFor(all, q);
  const summary = summarizeScreen(rows);
  const rail = $('#screen-rail-count');
  if (rail) rail.textContent = rows.length || '';

  const resultCount = $('#screen-result-count');
  if (resultCount) resultCount.textContent = `${rows.length} of ${all.length} names`;

  const summaryBox = $('#screen-summary');
  if (summaryBox) {
    summaryBox.innerHTML = `
      <div class="screen-stat"><span class="k">Matches</span><b class="v">${summary.count}</b><span class="s">of ${all.length} scanned</span></div>
      <div class="screen-stat"><span class="k">Long / Short</span><b class="v">${summary.bulls}<span class="muted"> / </span>${summary.bears}</b><span class="s">split of matches</span></div>
      <div class="screen-stat"><span class="k">Average score</span><b class="v">${summary.avgScore == null ? '—' : summary.avgScore}</b><span class="s">matched names</span></div>
      <div class="screen-stat"><span class="k">Picks / sectors</span><b class="v">${summary.picks}<span class="muted"> / </span>${summary.sectors}</b><span class="s">${summary.events} event flag${summary.events === 1 ? '' : 's'}</span></div>`;
  }

  const wrap = $('#screen-table');
  if (!wrap) return;

  if (!all.length) {
    wrap.innerHTML = `<div class="screen-empty">${icon('filter')}<h3>The universe is still loading</h3><p>The screen fills in as soon as the first scan lands.</p></div>`;
    return;
  }

  if (!rows.length) {
    wrap.innerHTML = `<div class="screen-empty">${icon('filter')}<h3>No names match this screen</h3><p>Relax a threshold or switch on event risk. The query is saved, so it will still be here after a reload.</p><button class="btn btn-sm" type="button" data-screen-reset>Reset filters</button></div>`;
    return;
  }

  const sortIcon = key => q.sort === key ? icon(q.dir > 0 ? 'chevron-up' : 'chevron-down') : '';
  const th = (key, label, align = 'left') => `<th><button data-screen-sort="${key}" style="justify-content:${align === 'right' ? 'flex-end' : 'flex-start'}">${label} ${sortIcon(key)}</button></th>`;
  const limit = Math.max(SCREEN_PAGE, state.screen.limit || SCREEN_PAGE);
  const visible = rows.slice(0, limit);
  wrap.innerHTML = `
    <table class="xray-table screen-table">
      <thead><tr>
        <th style="width:38px"><button data-screen-sort="rank"># ${sortIcon('rank')}</button></th>
        ${th('symbol', 'Contract')}
        <th><span class="screen-th">Side</span></th>
        <th><span class="screen-th">Sector</span></th>
        ${th('price', 'LTP', 'right')}
        ${th('move', 'Move', 'right')}
        ${th('rs', 'vs NIFTY', 'right')}
        ${th('score', 'Score')}
        ${th('turnover', 'Turnover', 'right')}
        <th><span class="screen-th">Flag</span></th>
      </tr></thead>
      <tbody>
        ${visible.map(r => {
          const bull = r.side !== 'bear';
          const flag = r.pick
            ? `<span class="t-flag pick">★ PICK ${r.pickRank ? `#${r.pickRank}` : ''}</span>`
            : r.eventRisk ? '<span class="t-flag risk">EVENT</span>'
              : r.choppy ? '<span class="t-flag">CHOP</span>'
                : '<span class="t-flag">—</span>';
          return `<tr class="${r.pick ? 'picked' : ''}" data-symbol="${escapeHtml(r.symbol)}" tabindex="0" title="${escapeHtml(`${r.name || r.symbol} · ${r.sector || 'Unknown sector'}`)}">
            <td class="t-rank">${r.rank ? String(r.rank).padStart(2, '0') : '—'}</td>
            <td><div class="t-contract"><button class="watch-star ${watch.has(r.symbol) ? 'on' : ''}" data-watch="${escapeHtml(r.symbol)}" aria-pressed="${watch.has(r.symbol) ? 'true' : 'false'}" title="${watch.has(r.symbol) ? 'Remove from watchlist' : 'Add to watchlist'}">${icon(watch.has(r.symbol) ? 'star-fill' : 'star')}</button><span class="t-sym">${escapeHtml(r.symbol)}</span></div></td>
            <td><span class="chip ${bull ? 'chip-green' : 'chip-red'}">${bull ? 'LONG' : 'SHORT'}</span></td>
            <td class="t-sector">${escapeHtml(r.sector || '—')}</td>
            <td class="t-num">${price(r.price)}</td>
            <td class="t-num ${toneClass(r.pct)}">${pct(r.pct)}</td>
            <td class="t-num ${toneClass(r.rs)}">${r.rs != null ? `${signed(r.rs, 2)}pp` : '—'}</td>
            <td><div class="t-score" title="${escapeHtml(scoreHint(r))}"><span class="bar-track"><span class="bar-fill" style="width:${Math.max(2, Math.min(100, r.score || 0))}%"></span></span><span class="t-num">${r.score != null ? Math.round(r.score) : '—'}</span></div></td>
            <td class="t-num">${crore(r.turnoverCr)}</td>
            <td>${flag}</td>
          </tr>`;
        }).join('')}
      </tbody>
    </table>
    ${rows.length > visible.length ? `<div class="table-more"><span class="tiny mono muted">Showing ${visible.length} of ${rows.length} matches</span><button class="btn btn-sm" type="button" data-screen-more>${icon('chevron-down')} Show ${Math.min(SCREEN_PAGE, rows.length - visible.length)} more</button></div>` : ''}`;
}

/* -------------------------------------------------------------------- flow */
function renderFlow() {
  const b = state.board;
  if (!b) return;
  const m = b.market;
  const flow = m.flow || [];
  const canvas = $('#flow-canvas');
  if (canvas) {
    if (!state.river) state.river = new BreadthRiver(canvas);
    state.river.setData(flow);
    const label = $('#flow-meta');
    if (label) label.textContent = `${flow.length} slices · ${flow.length ? flow[0].label : ''}–${flow.length ? flow[flow.length - 1].label : ''} IST`;
  }
  const sectors = [...b.sectors].sort((a, c) => c.avg - a.avg);
  const max = Math.max(...sectors.map(s => Math.abs(s.avg)), 0.1);
  const flowCard = $('#flow-sectors');
  if (flowCard) {
    flowCard.innerHTML = `
      <div class="card-head"><div class="card-title">${icon('layers')} Sector pressure</div><span class="chip">AVG MOVE</span></div>
      <div class="flow-card">
        <div class="card-body">
          <div class="flow-axis"><span>← weaker</span><span>stronger →</span></div>
          ${sectors.map(s => {
            const width = Math.min(50, (Math.abs(s.avg) / max) * 50);
            return `<div class="flow-row" data-goto-sector="${escapeHtml(s.name)}" title="${escapeHtml(s.name)} · ${pct(s.avg)} · ${s.bull} up / ${s.bear} down">
              <span class="fl-name">${escapeHtml(s.name)}</span>
              <div class="flow-track">${s.avg >= 0 ? `<span class="flow-bull" style="width:${width}%"></span>` : `<span class="flow-bear" style="width:${width}%"></span>`}</div>
              <span class="fl-net ${toneClass(s.avg)}">${pct(s.avg)}</span>
            </div>`;
          }).join('')}
          <div class="flow-legend"><span><i style="background:var(--green)"></i> net advancing</span><span><i style="background:var(--red)"></i> net declining</span><span class="grow"></span><span>by average move</span></div>
        </div>
      </div>`;
  }
  const rows = rowsForUniverse();
  const into = [...rows].sort((a, c) => c.pct - a.pct).slice(0, 7);
  const out = [...rows].sort((a, c) => a.pct - c.pct).slice(0, 7);
  const movers = $('#flow-movers');
  if (movers) {
    const list = (items, side, label) => `
      <div>
        <div class="rank-list-head"><h3>${icon(side === 'bull' ? 'arrow-up-right' : 'arrow-down-right')} ${label}</h3><span class="tiny mono muted">MOVE</span></div>
        <div class="rank-list">
          ${items.map((r, i) => `<div class="rank-row" data-symbol="${escapeHtml(r.symbol)}">
            <span class="r-i">${String(i + 1).padStart(2, '0')}</span>
            <div><span class="r-s">${escapeHtml(r.symbol)}</span><span class="r-m">${escapeHtml(r.sector)} · ${r.price ? price(r.price) : ''}</span></div>
            <span class="r-v ${toneClass(r.pct)}">${pct(r.pct)}</span>
          </div>`).join('')}
        </div>
      </div>`;
    movers.innerHTML = `<div class="movers-grid">${list(into, 'bull', 'Into strength')}${list(out, 'bear', 'Out of favour')}</div>`;
  }
}

/* ------------------------------------------------------------------ ledger */
const LEDGER_CLOSED = new Set(['target', 'stopped', 'expired']);
const LEDGER_LABEL = {
  waiting: 'Waiting for entry',
  open: 'Open',
  target: 'Target hit',
  stopped: 'Stopped out',
  expired: 'Expired',
};

function ledgerMatchesFilter(entry, filter) {
  if (filter === 'closed') return LEDGER_CLOSED.has(entry.status);
  if (filter === 'waiting' || filter === 'open') return entry.status === filter;
  return true;
}

function ledgerR(entry) {
  if (entry.status === 'open') return entry.currentR;
  return entry.rMultiple;
}

async function ensureLedger(force = false) {
  if (state.ledgerLoading) return;
  if (!force && state.ledger && Date.now() - state.ledgerAt < 60 * 1000) {
    renderLedger();
    return;
  }
  state.ledgerLoading = true;
  state.ledgerError = null;
  renderLedger();
  try {
    const data = await api.get(`/api/ledger${force ? '?refresh=1' : ''}`);
    state.ledger = data;
    state.ledgerAt = Date.now();
  } catch (err) {
    state.ledgerError = err.message || 'Ledger unavailable';
  } finally {
    state.ledgerLoading = false;
    renderLedger();
  }
}

function renderLedger() {
  const statsNode = $('#ledger-stats');
  const wrap = $('#ledger-table');
  if (!statsNode || !wrap) return;

  const loading = state.ledgerLoading && !state.ledger;
  if (loading) {
    statsNode.innerHTML = Array.from({ length: 6 }, () => '<div class="l-stat skeleton"><div class="k">—</div><div class="v">··</div><div class="d">—</div></div>').join('');
    wrap.innerHTML = `<div class="ledger-empty">${icon('target')}<h3>Grading the book</h3><p>Fetching the sessions that printed after each signal. This can take a few seconds on the first open.</p></div>`;
    const meta = $('#ledger-meta');
    if (meta) meta.textContent = 'Grading open signals…';
    return;
  }

  if (state.ledgerError && !state.ledger) {
    statsNode.innerHTML = '';
    wrap.innerHTML = `<div class="ledger-empty">${icon('alert')}<h3>Could not load the ledger</h3><p>${escapeHtml(state.ledgerError)}</p><button class="btn" data-action="ledger-refresh" style="margin-top:12px">${icon('refresh')} Retry</button></div>`;
    return;
  }

  const data = state.ledger;
  if (!data) {
    wrap.innerHTML = `<div class="ledger-empty">${icon('target')}<h3>No signals graded yet</h3><p>The ledger records the published picks automatically after each session close.</p></div>`;
    return;
  }

  const s = data.summary || {};
  const closed = s.closed || 0;
  const stats = [
    ['Graded signals', closed, `${s.waiting || 0} waiting · ${s.open || 0} open`, ''],
    ['Win rate', s.winRate == null ? '—' : `${s.winRate.toFixed(0)}%`, `${s.wins || 0}W / ${s.losses || 0}L${s.scratch ? ` / ${s.scratch} flat` : ''}`, s.winRate > 50 ? 'bull' : s.winRate != null ? 'bear' : ''],
    ['Expectancy', s.avgR == null ? '—' : `${s.avgR >= 0 ? '+' : ''}${s.avgR.toFixed(2)}R`, 'average closed outcome', toneClass(s.avgR)],
    ['Total R', s.totalR == null ? '—' : `${s.totalR >= 0 ? '+' : ''}${s.totalR.toFixed(2)}R`, 'sum of closed outcomes', toneClass(s.totalR)],
    ['Profit factor', s.profitFactor == null ? '—' : s.profitFactor.toFixed(2), 'gross win / gross loss', ''],
    ['Max drawdown', s.maxDrawdown == null ? '—' : `−${s.maxDrawdown.toFixed(2)}R`, 'peak to trough of closed R', 'bear'],
  ];
  statsNode.innerHTML = stats.map(([k, v, d, cls]) => `
    <div class="l-stat"><div class="k">${escapeHtml(k)}</div><div class="v ${cls}">${escapeHtml(String(v))}</div><div class="d">${escapeHtml(d)}</div></div>`).join('');

  for (const btn of $$('[data-ledger-filter]')) {
    const filter = btn.dataset.ledgerFilter;
    const count = filter === 'all' ? (data.entries || []).length
      : (data.entries || []).filter(e => ledgerMatchesFilter(e, filter)).length;
    btn.classList.toggle('active', filter === state.ledgerFilter);
    const label = btn.textContent.replace(/\s+\d+$/, '').trim();
    btn.innerHTML = `${escapeHtml(label)} <span class="l-count">${count}</span>`;
  }

  const meta = $('#ledger-meta');
  if (meta) {
    meta.textContent = `${state.ledgerLoading ? 'Re-grading…' : `Graded ${ago(data.lastGradedAt)}`} · ${(data.entries || []).length} signals · ${data.grading ? data.grading.maxWaitSessions : 5}-session fill window`;
  }

  const entries = (data.entries || []).filter(e => ledgerMatchesFilter(e, state.ledgerFilter));
  if (!entries.length) {
    wrap.innerHTML = `<div class="ledger-empty">${icon('target')}<h3>${data.entries.length ? 'Nothing in this filter' : 'The ledger is waiting'}</h3><p>${data.entries.length ? 'Try another status.' : 'Picks are written here automatically after the next session close, then graded as new candles print.'}</p></div>`;
    return;
  }

  wrap.innerHTML = `
    <div class="ledger-table-wrap">
      <table class="ledger-table">
        <thead><tr>
          <th>Session</th>
          <th>Contract</th>
          <th>Side</th>
          <th class="num">Plan</th>
          <th>Outcome</th>
          <th class="num">R</th>
          <th class="num">MFE / MAE</th>
          <th>Status</th>
        </tr></thead>
        <tbody>
          ${entries.map(e => {
            const r = ledgerR(e);
            const closed = LEDGER_CLOSED.has(e.status);
            const statusCls = e.status === 'target' ? 'win' : e.status === 'stopped' ? 'loss' : e.status;
            const result = e.status === 'target' || e.status === 'stopped'
              ? `<span class="l-exit">${price(e.exit)}</span><span class="l-sub">${e.closedSession ? sessionLabel(e.closedSession) : ''}</span>`
              : e.status === 'expired'
                ? `<span class="l-exit">${e.exit != null ? price(e.exit) : '—'}</span><span class="l-sub">${escapeHtml(e.reason || 'expired')}</span>`
                : e.status === 'open'
                  ? `<span class="l-exit">${e.lastPrice != null ? price(e.lastPrice) : '—'}</span><span class="l-sub">unrealised ${r != null ? `${r >= 0 ? '+' : ''}${r.toFixed(2)}R` : '—'}</span>`
                  : `<span class="l-exit muted">—</span><span class="l-sub">not filled</span>`;
            return `<tr class="ledger-row ${escapeHtml(e.status)}" data-symbol="${escapeHtml(e.symbol)}" tabindex="0">
              <td><span class="l-date">${sessionLabel(e.sessionDate)}</span><span class="l-sub">${escapeHtml(e.rule || '')}</span></td>
              <td><span class="t-sym">${escapeHtml(e.symbol)}</span><span class="l-sub">${escapeHtml(e.sector || '')}</span></td>
              <td><span class="trade-side ${e.side}"><i></i>${e.side === 'bull' ? 'Long' : 'Short'}</span></td>
              <td class="num l-plan"><span>Z ${price(e.entry)}</span><span>S ${price(e.stop)}</span><span>T ${price(e.target1)}</span></td>
              <td>${result}</td>
              <td class="num ${r == null ? '' : toneClass(r)}"><b>${r == null ? '—' : `${r >= 0 ? '+' : ''}${r.toFixed(2)}R`}</b>${e.status === 'open' ? '<span class="l-sub">live</span>' : ''}</td>
              <td class="num l-excursion">${e.mfeR != null || e.maeR != null ? `<span class="bull">+${Number(e.mfeR || 0).toFixed(1)}</span> / <span class="bear">−${Math.abs(Number(e.maeR || 0)).toFixed(1)}</span>` : '—'}</td>
              <td><span class="l-status ${statusCls}">${escapeHtml(LEDGER_LABEL[e.status] || e.status)}</span>${closed && e.conviction != null ? `<span class="l-sub">conv ${e.conviction}</span>` : ''}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>`;
}

/* ----------------------------------------------------------------- journal */
function drawEquity(canvas, points) {
  const parent = canvas.parentElement;
  const rect = parent.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const w = Math.max(1, Math.floor(rect.width));
  const h = Math.max(1, Math.floor(rect.height));
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const cs = getComputedStyle(document.documentElement);
  const line = cs.getPropertyValue('--line').trim();
  const ink3 = cs.getPropertyValue('--ink-3').trim();
  const green = cs.getPropertyValue('--green').trim();
  const red = cs.getPropertyValue('--red').trim();
  const amber = cs.getPropertyValue('--amber').trim();
  const font = '9px "IBM Plex Mono", monospace';

  if (!points || points.length < 2) {
    ctx.fillStyle = ink3;
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Close a trade to start the equity curve', w / 2, h / 2);
    return;
  }
  const pad = { top: 14, right: 42, bottom: 20, left: 10 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;
  let lo = Math.min(0, ...points.map(p => p.value));
  let hi = Math.max(0, ...points.map(p => p.value));
  if (hi === lo) { hi += 1; lo -= 1; }
  const margin = (hi - lo) * 0.1;
  lo -= margin; hi += margin;
  const x = i => pad.left + (i / (points.length - 1)) * plotW;
  const y = v => pad.top + ((hi - v) / (hi - lo)) * plotH;

  ctx.font = font;
  for (let i = 0; i <= 3; i++) {
    const gy = pad.top + (plotH / 3) * i;
    ctx.strokeStyle = line;
    ctx.globalAlpha = 0.55;
    ctx.beginPath(); ctx.moveTo(pad.left, gy); ctx.lineTo(pad.left + plotW, gy); ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = ink3;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const val = hi - ((hi - lo) / 3) * i;
    ctx.fillText(`${val >= 0 ? '+' : ''}${val.toFixed(1)}R`, pad.left + plotW + 6, gy);
  }
  const zeroY = y(0);
  ctx.strokeStyle = ink3;
  ctx.globalAlpha = 0.5;
  ctx.setLineDash([3, 3]);
  ctx.beginPath(); ctx.moveTo(pad.left, zeroY); ctx.lineTo(pad.left + plotW, zeroY); ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;

  ctx.beginPath();
  points.forEach((p, i) => i ? ctx.lineTo(x(i), y(p.value)) : ctx.moveTo(x(i), y(p.value)));
  ctx.strokeStyle = green;
  ctx.lineWidth = 1.6;
  ctx.stroke();
  ctx.lineTo(x(points.length - 1), zeroY);
  ctx.lineTo(x(0), zeroY);
  ctx.closePath();
  ctx.fillStyle = green;
  ctx.globalAlpha = 0.08;
  ctx.fill();
  ctx.globalAlpha = 1;

  points.forEach((p, i) => {
    if (points.length > 24 && i !== points.length - 1 && i % Math.ceil(points.length / 12) !== 0) return;
    ctx.beginPath();
    ctx.arc(x(i), y(p.value), i === points.length - 1 ? 3 : 2, 0, Math.PI * 2);
    ctx.fillStyle = i === points.length - 1 ? amber : green;
    ctx.fill();
    if (i === points.length - 1) {
      ctx.fillStyle = ink3;
      ctx.font = font;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`${p.value >= 0 ? '+' : ''}${p.value.toFixed(2)}R`, x(i), y(p.value) - 5);
    }
  });
}

function journalStat(label, value, detail, cls = '') {
  return `<div class="j-stat"><div class="k">${label}</div><div class="v ${cls}">${value}</div><div class="d">${detail || ''}</div></div>`;
}

function renderJournal() {
  const stats = journal.stats();
  const statsNode = $('#journal-stats');
  if (statsNode) {
    const win = stats.winRate == null ? '—' : `${stats.winRate.toFixed(0)}%`;
    statsNode.innerHTML = [
      journalStat('Trades', stats.total, `${stats.open} open · ${stats.closed} closed`),
      journalStat('Win rate', win, stats.closed ? `${stats.wins}W / ${stats.losses}L` : 'no closed trades'),
      journalStat('Total R', stats.closed ? `${stats.totalR >= 0 ? '+' : ''}${stats.totalR.toFixed(2)}R` : '—', 'sum of closed outcomes', toneClass(stats.totalR)),
      journalStat('Average R', stats.avgR == null ? '—' : `${stats.avgR >= 0 ? '+' : ''}${stats.avgR.toFixed(2)}R`, 'expectancy per trade', toneClass(stats.avgR)),
      journalStat('Profit factor', stats.profitFactor == null ? '—' : Number.isFinite(stats.profitFactor) ? stats.profitFactor.toFixed(2) : '∞', 'gross win / gross loss'),
      journalStat('Open risk', stats.openRisk ? `₹${stats.openRisk.toLocaleString('en-IN', { maximumFractionDigits: 0 })}` : '—', 'qty × stop distance'),
    ].join('');
  }
  const equity = $('#equity-canvas');
  if (equity) drawEquity(equity, journal.equitySeries());

  const body = $('#trades-body');
  if (body) {
    const trades = state.journalTab === 'open' ? journal.openTrades()
      : state.journalTab === 'closed' ? journal.closedTrades()
      : journal.all();
    for (const btn of $$('[data-trade-tab]')) btn.classList.toggle('active', btn.dataset.tradeTab === state.journalTab);
    if (!trades.length) {
      body.innerHTML = `<div class="journal-empty">${icon('journal')}<h3>${state.journalTab === 'closed' ? 'No closed trades yet' : 'The journal is empty'}</h3><p>Open any pick, copy its plan, then log it here. Everything stays in this browser — no account, no sync, no server copy.</p><button class="btn btn-sm" data-goto-view="picks" style="margin-top:14px">Browse the picks ${icon('arrow-right')}</button></div>`;
      return;
    }
    body.innerHTML = `
      <div class="trade-scroll">
        <table class="trade-table">
          <thead><tr><th>Contract</th><th>Side</th><th class="num">Entry</th><th class="num">Stop</th><th class="num">Target</th><th class="num">Exit</th><th>Status</th><th class="num">R</th><th style="width:72px"></th></tr></thead>
          <tbody>
            ${trades.map(t => {
              const closed = t.status === 'closed';
              const r = closed ? (t.rMultiple != null ? t.rMultiple : journal.rMultiple(t)) : journal.rMultiple(t);
              return `<tr>
                <td><span class="t-sym">${escapeHtml(t.symbol)}</span></td>
                <td><span class="trade-side ${t.side}"><i></i>${t.side === 'bull' ? 'Long' : 'Short'}</span></td>
                <td class="num">${price(t.entry)}</td>
                <td class="num">${price(t.stop)}</td>
                <td class="num">${t.target != null ? price(t.target) : '—'}</td>
                <td class="num">${closed ? price(t.exit) : '—'}</td>
                <td><span class="trade-status ${closed ? '' : 'open'}">${closed ? 'closed' : 'open'}</span></td>
                <td class="num ${r == null ? '' : toneClass(r)}">${r == null ? '—' : `${r >= 0 ? '+' : ''}${r.toFixed(2)}R`}${!closed ? '<span class="tiny muted"> plan</span>' : ''}</td>
                <td><div class="actions">
                  ${closed ? '' : `<button class="icon-btn" data-action="close-trade" data-id="${t.id}" title="Close trade">${icon('check')}</button>`}
                  <button class="icon-btn" data-action="delete-trade" data-id="${t.id}" title="Delete trade">${icon('trash')}</button>
                </div></td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>`;
  }
}

function addJournalFromDetail(payload) {
  setView('journal');
  const s = payload.analysis && payload.analysis.setup;
  if (!s) return;
  const form = $('#journal-form');
  if (!form) return;
  $('#j-symbol').value = payload.symbol;
  $('#j-side').value = s.side;
  $('#j-entry').value = s.entry;
  $('#j-stop').value = s.stop;
  $('#j-target').value = s.targets && s.targets[0] ? s.targets[0].price : '';
  $('#j-note').value = `${payload.rule || 'Setup'} · ${payload.analysis.vwapContext || ''}`.trim();
  setTimeout(() => {
    form.scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('#j-entry').focus();
  }, 80);
  toast(`${payload.symbol} plan loaded into the journal`, 'success');
}

/* -------------------------------------------------------------------- paper */
function inr(value, digits = 0) {
  if (value == null || !Number.isFinite(Number(value))) return '—';
  const n = Number(value);
  return `${n < 0 ? '-' : ''}₹${Math.abs(n).toLocaleString('en-IN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

function checkPaper() {
  if (!paperBook.openTrades().length) return;
  const closed = paperBook.mark(rowMapForAlerts());
  if (!closed.length) return;
  const first = closed[0];
  const extra = closed.length > 1 ? ` +${closed.length - 1}` : '';
  toast(`Paper ${first.symbol} ${first.exitReason} at ${price(first.exit)}${extra}`, first.exitReason === 'target' ? 'success' : 'info');
  const count = $('#paper-count');
  if (count) count.textContent = paperBook.openTrades().length || '';
}

function paperFormValues() {
  return {
    side: $('#paper-side') ? $('#paper-side').value : 'bull',
    entry: $('#paper-entry') ? $('#paper-entry').value : '',
    stop: $('#paper-stop') ? $('#paper-stop').value : '',
    target: $('#paper-target') ? $('#paper-target').value : '',
    equity: $('#p-equity') ? $('#p-equity').value : paperBook.settings.equity,
    riskPct: $('#p-risk') ? $('#p-risk').value : paperBook.settings.riskPct,
  };
}

function renderPaperReadout() {
  const node = $('#paper-readout');
  if (!node) return;
  const values = paperFormValues();
  const submit = $('#paper-submit');
  if (String(values.entry).trim() === '' && String(values.stop).trim() === '') {
    node.innerHTML = '<div class="risk-idle">Enter an entry and stop to see quantity, risk and R:R.</div>';
    if (submit) submit.disabled = true;
    return;
  }

  const plan = riskPlan(values);
  if (submit) submit.disabled = !plan.ok;
  const usedPct = plan.equity ? (plan.position / plan.equity) * 100 : 0;
  node.innerHTML = `
    <div class="risk-grid">
      <div class="risk-cell"><span>Risk / share</span><b>${plan.riskPerShare != null ? price(plan.riskPerShare) : '—'}</b><i>entry minus stop</i></div>
      <div class="risk-cell"><span>Quantity</span><b>${plan.qty ? num(plan.qty, 0) : '0'}</b><i>${plan.qtyByCapital ? `cap ${num(plan.qtyByCapital, 0)}` : 'no capital'}</i></div>
      <div class="risk-cell"><span>Position</span><b>${plan.position ? inr(plan.position) : '—'}</b><i>${usedPct ? `${usedPct.toFixed(0)}% of capital` : ''}</i></div>
      <div class="risk-cell"><span>Risk at stop</span><b>${inr(plan.riskAtStop)}</b><i>${inr(plan.riskAmount)} budget</i></div>
      <div class="risk-cell"><span>Reward</span><b>${plan.reward != null ? inr(plan.reward) : '—'}</b><i>${plan.target != null ? `target ${price(plan.target)}` : 'no target'}</i></div>
      <div class="risk-cell"><span>R:R</span><b class="${toneClass(plan.rr)}">${plan.rr != null ? `${plan.rr.toFixed(2)}R` : '—'}</b><i>1.5R minimum</i></div>
    </div>
    ${plan.errors.length ? `<div class="risk-note error">${plan.errors.map(escapeHtml).join('<br>')}</div>` : ''}
    ${plan.warnings.length ? `<div class="risk-note">${plan.warnings.map(escapeHtml).join('<br>')}</div>` : ''}`;
}

function renderPaper() {
  const stats = paperBook.stats();
  const statsNode = $('#paper-stats');
  if (statsNode) {
    statsNode.innerHTML = [
      journalStat('Open', stats.openCount, `${stats.closedCount} closed · local`),
      journalStat('Unrealized', stats.openCount ? inr(stats.unrealized) : '—', 'marked to last quote', toneClass(stats.unrealized)),
      journalStat('Realized', stats.closedCount ? inr(stats.realized) : '—', 'closed paper trades', toneClass(stats.realized)),
      journalStat('Total R', stats.closedCount ? `${stats.totalR >= 0 ? '+' : ''}${stats.totalR.toFixed(2)}R` : '—', 'closed outcomes', toneClass(stats.totalR)),
      journalStat('Win rate', stats.winRate == null ? '—' : `${stats.winRate.toFixed(0)}%`, stats.closedCount ? `${stats.wins}W / ${stats.losses}L` : 'no closed trades'),
      journalStat('Open risk', stats.openRisk ? inr(stats.openRisk) : '—', 'qty × stop distance'),
    ].join('');
  }

  if (!state.paperFormReady) {
    const equity = $('#p-equity');
    const risk = $('#p-risk');
    if (equity) equity.value = paperBook.settings.equity;
    if (risk) risk.value = paperBook.settings.riskPct;
    state.paperFormReady = true;
  }

  const meta = $('#paper-meta');
  if (meta) meta.textContent = `${stats.openCount} open · ${stats.closedCount} closed · local only`;

  const openNode = $('#paper-open');
  if (openNode) {
    const trades = paperBook.openTrades();
    if (!trades.length) {
      openNode.innerHTML = `<div class="journal-empty">${icon('paper')}<h3>No open paper trades</h3><p>Size a plan in the calculator, or open a pick and press <b>Paper trade</b>. The book marks itself against the scanned prices.</p><button class="btn btn-sm" data-goto-view="picks" style="margin-top:14px">Browse the picks ${icon('arrow-right')}</button></div>`;
    } else {
      openNode.innerHTML = `
        <div class="trade-scroll">
          <table class="trade-table paper-table">
            <thead><tr><th>Contract</th><th>Side</th><th class="num">Qty</th><th class="num">Entry</th><th class="num">Stop</th><th class="num">Target</th><th class="num">Last</th><th class="num">P&amp;L</th><th class="num">R</th><th style="width:44px"></th></tr></thead>
            <tbody>
              ${trades.map(t => {
                const pnl = tradePnl(t, t.last);
                const r = tradeR(t, t.last);
                return `<tr>
                  <td><span class="t-sym">${escapeHtml(t.symbol)}</span></td>
                  <td><span class="trade-side ${t.side}"><i></i>${t.side === 'bull' ? 'Long' : 'Short'}</span></td>
                  <td class="num">${num(t.qty, 0)}</td>
                  <td class="num">${price(t.entry)}</td>
                  <td class="num">${price(t.stop)}</td>
                  <td class="num">${t.target != null ? price(t.target) : '—'}</td>
                  <td class="num" title="Best ${price(t.mfe)} · worst ${price(t.mae)}">${price(t.last)}</td>
                  <td class="num ${toneClass(pnl)}">${inr(pnl)}</td>
                  <td class="num ${toneClass(r)}">${r == null ? '—' : `${r >= 0 ? '+' : ''}${r.toFixed(2)}R`}</td>
                  <td><div class="actions"><button class="icon-btn" data-action="paper-close" data-id="${escapeHtml(t.id)}" title="Close paper trade">${icon('check')}</button></div></td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>`;
    }
  }

  const closedNode = $('#paper-closed');
  if (closedNode) {
    const trades = paperBook.closedTrades();
    if (!trades.length) {
      closedNode.innerHTML = `<div class="journal-empty">${icon('check')}<h3>Nothing closed yet</h3><p>Positions close automatically when the last quote crosses the stop or target, or when you close them by hand.</p></div>`;
    } else {
      closedNode.innerHTML = `
        <div class="trade-scroll">
          <table class="trade-table paper-table">
            <thead><tr><th>Contract</th><th>Side</th><th class="num">Qty</th><th class="num">Entry</th><th class="num">Exit</th><th class="num">R</th><th class="num">P&amp;L</th><th>Reason</th><th>Closed</th><th style="width:44px"></th></tr></thead>
            <tbody>
              ${trades.map(t => `<tr>
                <td><span class="t-sym">${escapeHtml(t.symbol)}</span></td>
                <td><span class="trade-side ${t.side}"><i></i>${t.side === 'bull' ? 'Long' : 'Short'}</span></td>
                <td class="num">${num(t.qty, 0)}</td>
                <td class="num">${price(t.entry)}</td>
                <td class="num">${price(t.exit)}</td>
                <td class="num ${toneClass(t.rMultiple)}">${t.rMultiple == null ? '—' : `${t.rMultiple >= 0 ? '+' : ''}${t.rMultiple.toFixed(2)}R`}</td>
                <td class="num ${toneClass(t.pnl)}">${inr(t.pnl)}</td>
                <td><span class="exit-reason ${escapeHtml(t.exitReason || 'manual')}">${escapeHtml(t.exitReason || 'manual')}</span></td>
                <td class="num" title="${escapeHtml(clock(t.closedAt))} IST">${escapeHtml(dateIst(t.closedAt))}</td>
                <td><div class="actions"><button class="icon-btn" data-action="paper-delete" data-id="${escapeHtml(t.id)}" title="Delete paper trade">${icon('trash')}</button></div></td>
              </tr>`).join('')}
            </tbody>
          </table>
        </div>`;
    }
  }

  renderPaperReadout();
}

function paperFromDetail(payload) {
  const s = payload && payload.analysis && payload.analysis.setup;
  if (!s) return;
  setView('paper');
  const row = payload.row || {};
  const last = payload.candles && payload.candles.length
    ? payload.candles[payload.candles.length - 1].c
    : null;
  // Load the plan's own entry, not the last traded price: the zone is where the
  // setup was designed to trigger, and using a stretched price would silently
  // rewrite the risk geometry. The Last button sets the live price on demand.
  const entry = s.entry != null ? s.entry : (row.price || last);
  const target = s.targets && s.targets[0] ? s.targets[0].price : '';
  const fields = {
    '#paper-symbol': payload.symbol,
    '#paper-side': s.side === 'bear' ? 'bear' : 'bull',
    '#paper-entry': entry,
    '#paper-stop': s.stop,
    '#paper-target': target,
  };
  for (const [selector, value] of Object.entries(fields)) {
    const node = $(selector);
    if (node) node.value = value;
  }
  renderPaperReadout();
  const liveNote = last != null && Math.abs(Number(last) - Number(entry)) > 0.05
    ? ` · last ${price(last)}`
    : '';
  toast(`${payload.symbol} plan loaded · entry ${price(entry)}${liveNote}`, 'success');
  const form = $('#paper-form');
  setTimeout(() => {
    form?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('#paper-entry')?.focus();
    $('#paper-entry')?.select();
  }, 80);
}

function setPaperLivePrice() {
  const symbol = ($('#paper-symbol')?.value || '').trim().toUpperCase();
  if (!symbol) {
    toast('Choose a contract first', 'info');
    $('#paper-symbol')?.focus();
    return;
  }
  const row = rowsForUniverse().find(r => r.symbol === symbol);
  if (!row) {
    toast(`${symbol} is not in the scanned universe`, 'error');
    return;
  }
  const entry = $('#paper-entry');
  if (entry) entry.value = row.price;
  renderPaperReadout();
  toast(`Entry set to the last price · ${price(row.price)}`, 'success');
}

function showPaperCloseModal(trade) {
  const root = $('#modal-root');
  const last = trade.last || trade.entry;
  const preview = value => {
    const pnl = tradePnl(trade, value);
    const r = tradeR(trade, value);
    return `${inr(pnl)} · ${r == null ? '—' : `${r >= 0 ? '+' : ''}${r.toFixed(2)}R`}`;
  };
  root.innerHTML = `
    <div class="modal-backdrop" data-close-modal>
      <div class="modal small" role="dialog" aria-modal="true" aria-labelledby="paper-close-title">
        <div class="detail-head">
          <div class="detail-id">
            <div class="detail-sym" id="paper-close-title">Close ${escapeHtml(trade.symbol)}</div>
            <div class="detail-name">Paper ${trade.side === 'bull' ? 'long' : 'short'} · ${num(trade.qty, 0)} @ ${price(trade.entry)} · stop ${price(trade.stop)}</div>
          </div>
          <button class="icon-btn" data-action="dismiss-modal" aria-label="Close">${icon('close')}</button>
        </div>
        <form class="journal-form" id="paper-close-form">
          <div class="field"><label for="pc-exit">Exit price</label><input class="input mono" id="pc-exit" name="exit" type="number" step="any" min="0" required value="${last}" autofocus></div>
          <div class="form-hint" id="pc-preview"></div>
          <div class="form-actions">
            <button type="button" class="btn" data-action="dismiss-modal">Cancel</button>
            <button class="btn btn-primary" type="submit">Close paper trade</button>
          </div>
          <p class="form-hint" style="border-top:1px solid var(--line);padding-top:10px;margin:0">This only closes the local paper position. No order is sent anywhere.</p>
        </form>
      </div>
    </div>`;
  const backdrop = root.querySelector('[data-close-modal]');
  backdrop.addEventListener('click', e => { if (e.target === backdrop) closeModal(); });
  const input = $('#pc-exit');
  const note = $('#pc-preview');
  const update = () => {
    if (!note) return;
    const pnl = tradePnl(trade, input.value);
    const r = tradeR(trade, input.value);
    note.innerHTML = `At this exit: <b class="mono ${toneClass(pnl)}">${inr(pnl)}</b> · <b class="mono ${toneClass(r)}">${r == null ? '—' : `${r >= 0 ? '+' : ''}${r.toFixed(2)}R`}</b>`;
  };
  input.addEventListener('input', update);
  update();
  const form = $('#paper-close-form');
  form.addEventListener('submit', e => {
    e.preventDefault();
    try {
      paperBook.close(trade.id, input.value, 'manual');
      closeModal();
      renderPaper();
      renderChrome();
      toast(`${trade.symbol} paper trade closed · ${preview(input.value)}`, 'success');
    } catch (err) { toast(err.message, 'error'); }
  });
  document.body.style.overflow = 'hidden';
  setTimeout(() => input.focus(), 60);
}

function showCloseModal(trade) {
  const root = $('#modal-root');
  const planR = journal.rMultiple(trade);
  root.innerHTML = `
    <div class="modal-backdrop" data-close-modal>
      <div class="modal small" role="dialog" aria-modal="true" aria-labelledby="close-title">
        <div class="detail-head">
          <div class="detail-id">
            <div class="detail-sym" id="close-title">Close ${escapeHtml(trade.symbol)}</div>
            <div class="detail-name">${trade.side === 'bull' ? 'Long' : 'Short'} · entered at ${price(trade.entry)} · stop ${price(trade.stop)}</div>
          </div>
          <button class="icon-btn" data-action="dismiss-modal" aria-label="Close">${icon('close')}</button>
        </div>
        <form class="journal-form" id="close-form">
          <div class="form-row-2">
            <div class="field"><label for="close-exit">Exit price</label><input class="input" id="close-exit" name="exit" type="number" step="any" min="0" required autofocus placeholder="${trade.target != null ? `Target ${price(trade.target)}` : 'Exit price'}"></div>
            <div class="field"><label for="close-date">Closed on</label><input class="input" id="close-date" name="date" type="date" value="${new Date().toISOString().slice(0, 10)}"></div>
          </div>
          <div class="form-hint">Planned outcome at target: <b class="mono ${toneClass(planR)}">${planR == null ? '—' : `${planR >= 0 ? '+' : ''}${planR.toFixed(2)}R`}</b>. R is calculated from the original entry and stop.</div>
          <div class="form-actions">
            <button type="button" class="btn" data-action="dismiss-modal">Cancel</button>
            <button class="btn btn-primary" type="submit">Close trade</button>
          </div>
        </form>
      </div>
    </div>`;
  const backdrop = root.querySelector('[data-close-modal]');
  backdrop.addEventListener('click', e => { if (e.target === backdrop) closeModal(); });
  const form = $('#close-form');
  form.addEventListener('submit', e => {
    e.preventDefault();
    const exit = form.exit.value;
    const date = form.date.value;
    try {
      journal.close(trade.id, exit, date ? new Date(`${date}T15:30:00+05:30`).toISOString() : undefined);
      closeModal();
      renderJournal();
      toast(`${trade.symbol} closed`, 'success');
    } catch (err) { toast(err.message, 'error'); }
  });
  document.body.style.overflow = 'hidden';
  setTimeout(() => $('#close-exit')?.focus(), 60);
}

/* ------------------------------------------------------------------- modal */
function closeModal() {
  stopReplay();
  state.tfSeq++;
  state.tf = '5m';
  state.tfTrend = null;
  const root = $('#modal-root');
  if (state.modalChart) {
    state.modalChart.destroy();
    state.modalChart = null;
  }
  root.innerHTML = '';
  document.body.style.overflow = '';
  state.detail = null;
}

async function openDetail(symbol) {
  if (!symbol) return;
  closeSearch();
  stopReplay();
  state.tf = '5m';
  state.tfTrend = null;
  state.tfSeq++;
  const root = $('#modal-root');
  root.innerHTML = `<div class="modal-backdrop" data-close-modal>
    <div class="modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(symbol)} details">
      <div class="modal-loading">${icon('refresh', 'spinner')}<p>Marking ${escapeHtml(symbol)}</p></div>
    </div>
  </div>`;
  const backdrop = root.querySelector('[data-close-modal]');
  backdrop.addEventListener('click', e => { if (e.target === backdrop) closeModal(); });
  document.body.style.overflow = 'hidden';
  try {
    const data = await api.get(`/api/stock/${encodeURIComponent(symbol)}`);
    state.detail = data;
    renderDetail(data);
  } catch (err) {
    root.innerHTML = `<div class="modal-backdrop" data-close-modal>
      <div class="modal" role="dialog" aria-modal="true">
        <div class="detail-head"><div class="detail-id"><div class="detail-sym">${escapeHtml(symbol)}</div><div class="detail-name">Analysis unavailable</div></div><button class="icon-btn" data-action="dismiss-modal">${icon('close')}</button></div>
        <div class="modal-error">${icon('alert')}<h3>The chart could not be loaded</h3><p>${escapeHtml(err.message)}. Yahoo sometimes throttles an individual symbol; the board and other names keep working.</p><button class="btn" data-action="retry-detail" data-symbol="${escapeHtml(symbol)}" style="margin-top:16px">${icon('refresh')} Retry</button></div>
      </div>
    </div>`;
    root.querySelector('[data-close-modal]').addEventListener('click', e => { if (e.target.classList.contains('modal-backdrop')) closeModal(); });
  }
}

function levelRow(level, setup) {
  const isEntry = level.label === 'Z';
  const isStop = level.label.startsWith('S1') || level.label === 'R1';
  const note = level.kind === 'entry' ? 'order block midpoint'
    : level.kind === 'stop' ? setup.invalidation
    : level.kind === 'target' ? `${level.label === 'R1' ? 'first target' : 'second target'}`
    : 'liquidity shelf';
  return `<div class="level-row ${level.kind}">
    <span class="lvl-tag">${escapeHtml(level.label)}</span>
    <span class="lvl-note">${escapeHtml(note)}</span>
    <span class="lvl-price">${price(level.price)}</span>
  </div>`;
}

function trendGlyph(dir) {
  return dir === 'up' ? '↑' : dir === 'down' ? '↓' : '→';
}

function renderMtfTrend(stack) {
  const node = $('#mtf-trend');
  if (!node) return;
  const list = stack || state.tfTrend || [];
  if (!list.length) {
    node.innerHTML = '<span class="mtf-idle">MTF</span>';
    return;
  }
  const shown = list.filter(t => ['5m', '15m', '60m'].includes(t.key));
  const align = alignmentOf(list);
  const alignment = list.length > 1
    ? `<span class="mtf-align ${align.dir}" title="${align.count} of ${align.total} timeframes agree">${align.dir === 'mixed' ? 'MIXED' : align.dir === 'up' ? 'UP' : align.dir === 'down' ? 'DOWN' : 'FLAT'}</span>`
    : '';
  node.innerHTML = alignment + shown.map(t => {
    const dir = t.dir || 'flat';
    return `<span class="mtf-chip ${dir}" title="${escapeHtml(`${t.label} · ${t.detail || ''}${t.bars ? ` · ${t.bars} bars` : ''}`)}">${escapeHtml(t.label)} <b>${trendGlyph(dir)}</b></span>`;
  }).join('');
}

function paintChartChrome(tfKey, note) {
  const mode = $('#chart-mode');
  const legend = $('#detail-legend');
  const tf = timeframeByKey(tfKey);
  if (mode) mode.textContent = tfKey === '5m' ? 'SESSION · 5M' : `${(tf ? tf.label : tfKey).toUpperCase()} · ${note || '5 SESSIONS'}`;
  if (!legend) return;
  if (tfKey === '5m') {
    const data = state.detail;
    const s = data && data.analysis && data.analysis.setup;
    const ctx = (data && data.market || {}).context || null;
    const hasNifty = ctx && Array.isArray(ctx.indexes) && ctx.indexes.some(ix => ix.key === 'nifty' && !ix.missing);
    const hasSweeps = data && data.analysis && Array.isArray(data.analysis.sweeps) && data.analysis.sweeps.length > 0;
    legend.innerHTML = `
      <span><i style="background:var(--green)"></i> up candle</span>
      <span><i style="background:var(--red)"></i> down candle</span>
      <span><i class="vwap-line"></i> VWAP ${s && s.vwap ? price(s.vwap) : ''}</span>
      <span><i class="ob-line"></i> Z / stop / targets</span>
      <span><i style="background:var(--surface-3)"></i> order blocks</span>
      ${hasSweeps ? '<span><i class="sweep-line"></i> liquidity sweep</span>' : ''}
      ${hasNifty ? '<span><i class="bench-line"></i> NIFTY 50 (rebased)</span>' : ''}`;
  } else {
    legend.innerHTML = `
      <span><i style="background:var(--green)"></i> up candle</span>
      <span><i style="background:var(--red)"></i> down candle</span>
      <span><i class="ob-line"></i> 5m plan levels</span>
      <span class="chart-legend-note">${escapeHtml(note || 'aggregated from 5-minute candles')} · blocks are 5m-only</span>`;
  }
}

function setBaseChart() {
  const data = state.detail;
  if (!data || !state.modalChart) return;
  const a = data.analysis || {};
  const s = a.setup || null;
  const ctx = (data.market || {}).context || null;
  const nifty = ctx && Array.isArray(ctx.indexes) ? ctx.indexes.find(ix => ix.key === 'nifty' && !ix.missing) : null;
  const daily = !!data.daily;
  state.modalChart.setData({
    candles: data.candles || [],
    vwap: data.vwap || [],
    blocks: a.blocks || [],
    sweeps: a.sweeps || [],
    setup: s,
    side: (s && s.side) || (data.row && data.row.side),
    benchmark: !daily && nifty && nifty.series ? { label: nifty.label, points: nifty.series } : null,
    timeMode: daily ? 'sessions' : 'clock',
  });
  paintChartChrome('5m');
  if (daily) {
    const mode = $('#chart-mode');
    if (mode) mode.textContent = `DAILY · ${(data.candles || []).length} BARS`;
    const legend = $('#detail-legend');
    if (legend) legend.innerHTML = `
      <span><i style="background:var(--green)"></i> up day</span>
      <span><i style="background:var(--red)"></i> down day</span>
      <span><i class="vwap-line"></i> VWAP ${s && s.vwap ? price(s.vwap) : ''}</span>
      <span><i class="ob-line"></i> Z / stop / targets</span>
      <span><i style="background:var(--surface-3)"></i> order blocks</span>
      <span class="chart-legend-note">Daily-candle fallback · no intraday candles from Yahoo</span>`;
  }
}

function tfTabsMarkup() {
  return TIMEFRAMES.map(tf => `<button type="button" class="tf-btn ${tf.key === state.tf ? 'active' : ''}" data-tf="${tf.key}" aria-pressed="${tf.key === state.tf ? 'true' : 'false'}">${tf.label}</button>`).join('');
}

/* ----------------------------------------------------------- timeframes / replay */
function setTimeframeButtons(key) {
  for (const btn of $$('[data-tf]')) {
    const active = btn.dataset.tf === key;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
}

function seedTrend() {
  if (state.detail && state.detail.daily) return [];
  const candles = (state.detail && state.detail.candles) || [];
  return candles.length >= 3
    ? [{ key: '5m', label: '5m', ...trendOf(candles) }]
    : [];
}

async function setTimeframe(key) {
  if (!state.detail || !state.modalChart) return;
  if (state.replay) exitReplay();
  const tf = timeframeByKey(key);
  if (!tf) return;
  if (key === '5m') {
    state.tf = '5m';
    state.tfSeq++;
    setTimeframeButtons('5m');
    if (!state.tfTrend || !state.tfTrend.length) state.tfTrend = seedTrend();
    renderMtfTrend();
    setBaseChart();
    return;
  }

  const previous = state.tf;
  const seq = ++state.tfSeq;
  const symbol = state.detail.symbol;
  setTimeframeButtons(key);
  const mode = $('#chart-mode');
  if (mode) mode.textContent = `LOADING · ${tf.label.toUpperCase()}`;

  try {
    let cached = state.tfCache.get(symbol);
    if (cached && Date.now() - cached.at > 3 * 60 * 1000) {
      state.tfCache.delete(symbol);
      cached = null;
    }
    if (!cached) {
      const history = await api.get(`/api/history/${encodeURIComponent(symbol)}`);
      cached = { sessions: history.sessions || [], at: Date.now() };
      state.tfCache.set(symbol, cached);
      while (state.tfCache.size > 8) state.tfCache.delete(state.tfCache.keys().next().value);
    }
    if (state.tfSeq !== seq || !state.modalChart || !state.detail) return;

    const candles = aggregateSessions(cached.sessions, tf.minutes);
    if (candles.length < 2) throw new Error(`Not enough history for ${tf.label}`);

    state.tf = key;
    const setup = (state.detail.analysis && state.detail.analysis.setup) || null;
    state.modalChart.setData({
      candles,
      vwap: [],
      blocks: [],
      sweeps: [],
      setup,
      side: (setup && setup.side) || (state.detail.row && state.detail.row.side),
      benchmark: null,
      timeMode: 'sessions',
    });
    state.tfTrend = trendStack(cached.sessions);
    renderMtfTrend();
    paintChartChrome(key, `${cached.sessions.length} sessions · ${candles.length} bars`);
    setTimeframeButtons(key);
  } catch (err) {
    if (state.tfSeq !== seq) return;
    state.tf = previous;
    setTimeframeButtons(previous);
    paintChartChrome('5m');
    if (previous !== '5m') {
      // Return the canvas to the timeframe that was already showing.
      const old = state.tfCache.get(state.detail.symbol);
      const oldTf = timeframeByKey(previous);
      if (old && oldTf) {
        const candles = aggregateSessions(old.sessions, oldTf.minutes);
        state.modalChart.setData({
          candles, vwap: [], blocks: [], sweeps: [], setup: (state.detail.analysis && state.detail.analysis.setup) || null,
          side: state.detail.row && state.detail.row.side, benchmark: null, timeMode: 'sessions',
        });
        paintChartChrome(previous, `${old.sessions.length} sessions · ${candles.length} bars`);
      } else setBaseChart();
    }
    toast(err.message, 'error');
  }
}

function istCandleClock(t) {
  return new Date(t * 1000).toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

function updateReplayUI(frame) {
  const rep = state.replay;
  if (!rep) return;
  const range = $('#replay-range');
  if (range) {
    range.max = String(rep.total);
    range.value = String(rep.cursor);
  }
  const play = $('[data-action="replay-play"]');
  if (play) {
    play.innerHTML = icon(rep.playing ? 'pause' : 'play');
    const label = rep.playing ? 'Pause replay' : 'Play replay';
    play.title = label;
    play.setAttribute('aria-label', label);
  }
  const candles = (state.detail && state.detail.candles) || [];
  const k = candles[Math.min(candles.length, rep.cursor) - 1];
  const stamp = $('#replay-stamp');
  if (stamp) {
    const last = frame && frame.analysis && frame.analysis.metrics ? frame.analysis.metrics.price : null;
    stamp.innerHTML = `${k ? escapeHtml(istCandleClock(k.t)) : '—'}${last != null ? ` <b>${price(last)}</b>` : ''} · ${rep.cursor}/${rep.total}`;
  }
  const mode = $('#chart-mode');
  if (mode) mode.textContent = `REPLAY · 5M · ${rep.cursor}/${rep.total}`;
  const legend = $('#detail-legend');
  if (legend) {
    const setup = (frame && frame.analysis && frame.analysis.setup) || (state.detail && state.detail.analysis && state.detail.analysis.setup);
    legend.innerHTML = `
      <span><i style="background:var(--green)"></i> up candle</span>
      <span><i style="background:var(--red)"></i> down candle</span>
      <span><i class="vwap-line"></i> VWAP ${setup && setup.vwap ? price(setup.vwap) : ''}</span>
      <span><i class="ob-line"></i> Z / stop / targets</span>
      <span><i style="background:var(--surface-3)"></i> order blocks</span>`;
  }
  const start = $('[data-action="replay-start"]');
  if (start) start.classList.toggle('hide', true);
}

async function loadReplayFrame(bars) {
  const rep = state.replay;
  if (!rep || !state.detail || !state.modalChart) return;
  rep.cursor = Math.max(6, Math.min(rep.total, bars));
  const seq = ++rep.seq;
  updateReplayUI();
  try {
    const frame = await api.get(`/api/replay/${encodeURIComponent(state.detail.symbol)}?bars=${rep.cursor}`);
    if (!state.replay || state.replay.seq !== seq || !state.modalChart) return;
    const a = frame.analysis || {};
    state.modalChart.setData({
      candles: a.candles || [],
      vwap: a.vwap || [],
      blocks: a.blocks || [],
      sweeps: a.sweeps || [],
      setup: a.setup || null,
      side: a.side,
      benchmark: null,
      timeMode: 'clock',
    });
    updateReplayUI(frame);
  } catch (err) {
    if (state.replay && state.replay.seq === seq) {
      state.replay.playing = false;
      updateReplayUI();
      toast(`Replay frame unavailable: ${err.message}`, 'error');
    }
  }
}

function runReplayTick() {
  const rep = state.replay;
  if (!rep || !rep.playing) return;
  if (rep.timer) clearTimeout(rep.timer);
  rep.timer = setTimeout(async () => {
    if (!state.replay || !state.replay.playing) return;
    if (rep.cursor >= rep.total) {
      rep.playing = false;
      updateReplayUI();
      return;
    }
    await loadReplayFrame(rep.cursor + 1);
    if (state.replay && state.replay.playing) runReplayTick();
  }, Math.max(180, 850 / rep.speed));
}

function pauseReplay() {
  const rep = state.replay;
  if (!rep) return;
  rep.playing = false;
  if (rep.timer) clearTimeout(rep.timer);
  rep.timer = null;
  updateReplayUI();
}

function playReplay() {
  const rep = state.replay;
  if (!rep || !state.modalChart) return;
  if (rep.cursor >= rep.total) {
    rep.cursor = Math.min(12, rep.total);
    loadReplayFrame(rep.cursor);
  }
  rep.playing = true;
  updateReplayUI();
  runReplayTick();
}

function stepReplay(delta) {
  const rep = state.replay;
  if (!rep) return;
  pauseReplay();
  loadReplayFrame(rep.cursor + delta);
}

function startReplay() {
  if (!state.detail || !state.modalChart) return;
  state.tfSeq++;
  if (state.tf !== '5m') setTimeframe('5m');
  const total = (state.detail.candles || []).length;
  if (total < 8) {
    toast('Not enough intraday bars to replay this session', 'info');
    return;
  }
  if (state.replay) exitReplay();
  state.replay = {
    total,
    cursor: Math.min(12, total),
    playing: false,
    speed: 1,
    seq: 0,
    timer: null,
  };
  const modal = document.querySelector('.modal');
  if (modal) modal.classList.add('replaying');
  const bar = $('#replay-bar');
  if (bar) bar.classList.remove('hide');
  const caption = $('#replay-caption');
  if (caption) caption.classList.remove('hide');
  const start = $('[data-action="replay-start"]');
  if (start) start.classList.add('hide');
  for (const btn of $$('[data-replay-speed]')) btn.classList.toggle('active', btn.dataset.replaySpeed === '1');
  loadReplayFrame(state.replay.cursor);
}

function stopReplay() {
  const rep = state.replay;
  if (rep && rep.timer) clearTimeout(rep.timer);
  if (rep && rep.scrubTimer) clearTimeout(rep.scrubTimer);
  state.replay = null;
  const modal = document.querySelector('.modal');
  if (modal) modal.classList.remove('replaying');
  const bar = $('#replay-bar');
  if (bar) bar.classList.add('hide');
  const caption = $('#replay-caption');
  if (caption) caption.classList.add('hide');
  const start = $('[data-action="replay-start"]');
  if (start) start.classList.remove('hide');
}

function exitReplay() {
  if (!state.replay) return;
  stopReplay();
  state.tf = '5m';
  setTimeframeButtons('5m');
  setBaseChart();
}

function scoreWhy(row) {
  const ex = row.explain;
  if (!ex || !Array.isArray(ex.components) || !ex.components.length) return '';
  const final = row.score != null ? Math.round(row.score) : ex.final;
  const maxWeight = Math.max(...ex.components.map(c => c.weight));
  const ranked = [...ex.components].sort((a, b) => b.points - a.points);
  return `<div class="detail-section why-section">
    <div class="why-head">
      <div>
        <h4>${icon('target')} Why this score</h4>
        <p class="why-sub">Each bar is scaled to the most that component can add. Hover a row for the raw reading behind it.</p>
      </div>
      <div class="why-final"><b>${final}</b><span>/100</span></div>
    </div>
    <div class="why-bars">
      ${ranked.map(c => `<div class="why-row" title="${escapeHtml(`${c.detail} · raw ${c.raw}/100 · weight ${c.weight}%`)}" aria-label="${escapeHtml(c.label)} contributes ${c.points.toFixed(1)} of a possible ${c.weight} points">
        <span class="why-label">${escapeHtml(c.label)}<i>${c.weight}%</i></span>
        <span class="why-track"><span class="why-fill" style="width:${Math.max(1.5, Math.min(100, (c.points / maxWeight) * 100))}%"></span></span>
        <span class="why-pts">+${c.points.toFixed(1)}</span>
      </div>`).join('')}
    </div>
    <div class="why-foot">
      <span>Weighted base <b>${ex.base.toFixed(1)}</b></span>
      <span class="${ex.penaltyPoints > 0 ? 'bear' : 'muted'}">Give-back penalty <b>${ex.penaltyPoints > 0 ? '−' : ''}${ex.penaltyPoints.toFixed(1)}</b>${ex.giveBackPct ? ` · gave back ${ex.giveBackPct}% of range` : ''}</span>
      <span class="why-total">Final <b>${final}</b></span>
    </div>
    ${ex.choppy ? `<div class="why-zero">${icon('alert')}<span><b>Zeroed by the noise filter.</b> ${escapeHtml((ex.choppyReasons || []).join('; ') || 'the session lacked a directional edge')}.</span></div>` : ''}
  </div>`;
}

function renderDetail(data) {
  const root = $('#modal-root');
  const a = data.analysis || {};
  const s = a.setup;
  const row = data.row || {};
  const side = s ? s.side : row.side;
  const isBull = side === 'bull';
  const target2 = s && s.targets && s.targets[1] ? s.targets[1].price : null;
  const target1 = s && s.targets && s.targets[0] ? s.targets[0].price : null;
  const meta = a.metrics || {};
  const blocks = (a.blocks || []).slice(-6).reverse();
  const sweeps = Array.isArray(a.sweeps) ? a.sweeps.slice().reverse() : [];
  const pickChip = data.pick ? `<span class="chip chip-amber">${icon('star')} PICK</span>` : '';
  const rankChip = data.rank ? `<span class="chip">RANK #${data.rank}</span>` : '';
  const pctileChip = data.percentile != null ? `<span class="chip">${data.percentile}TH PCT</span>` : '';
  const ctx = (data.market || {}).context || null;
  const nifty = ctx && Array.isArray(ctx.indexes)
    ? ctx.indexes.find(ix => ix.key === 'nifty' && !ix.missing) || null
    : null;
  const rs = row.rs;
  const rsChip = rs != null
    ? `<span class="chip ${rs >= 0 ? 'chip-green' : 'chip-red'}" title="Session return versus NIFTY 50">RS ${signed(rs, 2)}pp</span>`
    : '';
  const sweepChip = a.sweep
    ? `<span class="chip chip-amber" title="${escapeHtml(sweepTitle(a.sweep))}">SWEEP ${a.sweep.dir === 'bear' ? '↑' : '↓'} ${a.sweep.age > 0 ? `${a.sweep.age}b` : 'now'}</span>`
    : '';
  const dailyChart = !!data.daily;

  root.innerHTML = `
    <div class="modal-backdrop" data-close-modal>
      <div class="modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(data.symbol)} details">
        <div class="detail-head">
          <div class="detail-id">
            <div class="detail-sym">${escapeHtml(data.symbol)} ${side ? `<span class="chip ${isBull ? 'chip-green' : 'chip-red'}" style="height:18px;font-size:8px">${isBull ? 'LONG' : 'SHORT'}</span>` : ''}</div>
            <div class="detail-name">${escapeHtml(data.name)} · ${escapeHtml(data.sector)} · ${escapeHtml(sessionLabel((data.market || {}).sessionDate))}</div>
          </div>
          <div class="detail-quote">
            <div class="p">${price(row.price || meta.price)}</div>
            <div class="c ${toneClass(row.pct)}">${pct(row.pct)}</div>
          </div>
          <div class="detail-chips">${pickChip}${rankChip}${pctileChip}${rsChip}${sweepChip}<button class="watch-pill ${watch.has(data.symbol) ? 'on' : ''}" data-watch="${escapeHtml(data.symbol)}" aria-pressed="${watch.has(data.symbol) ? 'true' : 'false'}" title="${watch.has(data.symbol) ? 'Remove from watchlist' : 'Add to watchlist'}">${icon(watch.has(data.symbol) ? 'star-fill' : 'star')}<span class="watch-label">${watch.has(data.symbol) ? 'Watching' : 'Watch'}</span></button></div>
          <button class="icon-btn" data-action="dismiss-modal" aria-label="Close">${icon('close')}</button>
        </div>
        <div class="detail-grid">
          <div class="detail-chart-col">
            <div class="detail-chart-wrap">
              <div class="chart-toolbar">
                ${dailyChart ? '<span class="chip" title="Yahoo Finance returned no intraday candles for this stock; showing daily candles instead">DAILY CANDLES</span>' : `<div class="tf-tabs" role="group" aria-label="Chart timeframe">${tfTabsMarkup()}</div>`}
                <div class="mtf-trend" id="mtf-trend" aria-label="Multi-timeframe trend"></div>
                ${dailyChart ? '' : `<button type="button" class="btn btn-sm chart-replay-btn" data-action="replay-start" title="Replay this session bar by bar">${icon('play')}<span>Replay</span></button>`}
              </div>
              <div class="replay-bar hide" id="replay-bar">
                <button class="icon-btn" data-action="replay-step" data-step="-1" title="Previous bar" aria-label="Previous bar">${icon('chevron-left')}</button>
                <button class="icon-btn replay-play" data-action="replay-play" title="Play replay" aria-label="Play replay">${icon('play')}</button>
                <button class="icon-btn" data-action="replay-step" data-step="1" title="Next bar" aria-label="Next bar">${icon('chevron-right')}</button>
                <input class="replay-range" id="replay-range" type="range" min="6" max="12" value="12" step="1" aria-label="Replay position">
                <span class="replay-stamp" id="replay-stamp">—</span>
                <div class="replay-speed" role="group" aria-label="Replay speed">
                  <button type="button" data-replay-speed="1" class="active">1×</button>
                  <button type="button" data-replay-speed="2">2×</button>
                  <button type="button" data-replay-speed="4">4×</button>
                </div>
                <button class="icon-btn" data-action="replay-exit" title="Exit replay" aria-label="Exit replay">${icon('close')}</button>
              </div>
              <div class="replay-caption hide" id="replay-caption">Structure is recalculated from the visible bars only. The completed-session plan is hidden while replaying.</div>
              <div class="detail-chart">
                <span class="chart-mode" id="chart-mode">SESSION · 5M</span>
                <canvas id="detail-chart"></canvas>
              </div>
              <div class="chart-legend" id="detail-legend"></div>
            </div>
            <div class="detail-sections">
              <div class="detail-section">
                <h4>${icon('chart')} Session metrics</h4>
                <div class="metric-grid">
                  <div class="mg"><span>VWAP</span><b>${price(meta.vwap)}</b></div>
                  <div class="mg"><span>vs VWAP</span><b class="${toneClass(meta.priceVsVwapPct)}">${pct(meta.priceVsVwapPct)}</b></div>
                  <div class="mg"><span>NIFTY 50</span><b class="${toneClass(nifty && nifty.pct)}">${nifty ? pct(nifty.pct) : '—'}</b></div>
                  <div class="mg"><span>vs NIFTY</span><b class="${toneClass(rs)}">${rs != null ? `${signed(rs, 2)}pp` : '—'}</b></div>
                  <div class="mg"><span>ATR</span><b>${price(meta.atr)}</b></div>
                  <div class="mg"><span>ATR %</span><b>${meta.atrPct != null ? `${meta.atrPct.toFixed(2)}%` : '—'}</b></div>
                  <div class="mg"><span>Day high</span><b>${price(meta.dayHigh)}</b></div>
                  <div class="mg"><span>Day low</span><b>${price(meta.dayLow)}</b></div>
                  <div class="mg"><span>Swing high</span><b>${price(meta.swingHigh)}</b></div>
                  <div class="mg"><span>Swing low</span><b>${price(meta.swingLow)}</b></div>
                  <div class="mg"><span>Bars</span><b>${meta.bars || '—'}</b></div>
                  <div class="mg"><span>Efficiency</span><b>${meta.efficiency != null ? `${meta.efficiency.toFixed(1)}%` : '—'}</b></div>
                </div>
              </div>
              <div class="detail-section">
                <h4>${icon('layers')} Recent order blocks</h4>
                <table class="block-table">
                  <thead><tr><th>Price band</th><th>Type</th><th>Status</th><th>Origin</th></tr></thead>
                  <tbody>
                    ${blocks.length ? blocks.map(bl => `<tr>
                      <td>${price(bl.bottom)}–${price(bl.top)}</td>
                      <td>${bl.dir === 'bear' ? 'supply' : 'demand'}</td>
                      <td><span class="blk-status ${escapeHtml(bl.status)}">${escapeHtml(bl.status)}</span></td>
                      <td style="color:var(--ink-3)">${escapeHtml(bl.reason || '')}</td>
                    </tr>`).join('') : '<tr><td colspan="4" style="color:var(--ink-3)">No qualified blocks in this session.</td></tr>'}
                  </tbody>
                </table>
              </div>
              <div class="detail-section sweep-section">
                <h4>${icon('zap')} Liquidity sweeps</h4>
                <div class="sweep-table-wrap">
                  <table class="block-table sweep-table">
                    <thead><tr><th>Time</th><th>Level</th><th>Stop run</th><th>Close back</th><th>Quality</th></tr></thead>
                    <tbody>
                      ${sweeps.length ? sweeps.slice(0, 6).map(sw => `<tr title="${escapeHtml(sweepTitle(sw))}">
                        <td class="mono">${escapeHtml(sw.timeLabel || '—')}</td>
                        <td><b>${escapeHtml(sw.label)}</b> ${price(sw.level)}</td>
                        <td>${sw.dir === 'bear' ? 'above' : 'below'} <span class="muted">${escapeHtml(sw.kind)}</span></td>
                        <td>${price(sw.closeBack)} <span class="muted">${sw.closeBackAtr != null ? `${Number(sw.closeBackAtr).toFixed(2)} ATR` : ''}</span></td>
                        <td><span class="sweep-score ${sw.score >= 70 ? 'strong' : ''}">${sw.score != null ? sw.score : '—'}</span> <span class="sweep-state ${sw.followThrough ? 'followed' : ''}">${sw.followThrough ? 'followed' : 'held'}</span></td>
                      </tr>`).join('') : '<tr><td colspan="5" class="sweep-none">No stop run through the opening range or a confirmed swing in this session.</td></tr>'}
                    </tbody>
                  </table>
                </div>
                <p class="sweep-note">A sweep is a 5-minute wick through a tracked level that closes back inside. A level is consumed by its first sweep, and a close through it counts as a breakout instead. Quality combines the pierce, the close-back and any follow-through in the next three bars.</p>
              </div>
              ${scoreWhy(row)}
            </div>
          </div>
          <div class="detail-side">
            ${s ? `
            <div class="setup-card">
              <div class="setup-head">
                <span class="setup-side ${isBull ? 'bull' : 'bear'}">${icon(sideIcon(side))} ${isBull ? 'Long' : 'Short'} setup</span>
                <span class="setup-conv">conviction <b>${s.conviction != null ? s.conviction : '—'}</b></span>
              </div>
              <div class="setup-entry">
                <div class="k">Entry zone · Z</div>
                <div class="v">${price(s.entry)} <small>${s.riskPct != null ? `${s.riskPct.toFixed(2)}% risk` : ''}</small></div>
              </div>
              <div class="level-rows">
                ${(s.levels || []).map(l => levelRow(l, s)).join('')}
              </div>
            </div>
            <div>
              <div class="section-rule" style="margin-bottom:6px"><h2 style="font-size:11px;text-transform:uppercase;letter-spacing:.07em">Trade plan</h2><span class="line"></span><span class="note">${s.rr != null ? `${s.rr.toFixed(1)}R to ${s.targets && s.targets[1] ? s.targets[1].label : 'target'}` : ''}</span></div>
              <div class="plan-list">
                <div class="plan-step"><span>Wait for price to revisit <b>Z ${price(s.entry)}</b> (zone ${price(s.zoneBottom)}–${price(s.zoneTop)}). Chasing above it kills the R:R.</span></div>
                <div class="plan-step"><span>Invalidation is a 5-minute close beyond <b>${price(s.stop)}</b>. ${escapeHtml(s.invalidation || '')}</span></div>
                <div class="plan-step"><span>First target <b>${price(target1)}</b>. Take partial, move the stop to entry if the tape agrees.</span></div>
                <div class="plan-step"><span>Second target <b>${price(target2)}</b>. Trail behind VWAP (${price(s.vwap)}), not behind hope.</span></div>
              </div>
            </div>
            <div class="detail-actions">
              <button class="btn btn-primary" data-action="add-journal">${icon('plus')} Add to journal</button>
              <button class="btn" data-action="paper-plan">${icon('paper')} Paper trade</button>
              <button class="btn" data-action="copy-plan">${icon('copy')} Copy plan</button>
              <button class="btn" data-action="share-plan" data-symbol="${escapeHtml(data.symbol)}">${icon('share')} Share</button>
            </div>
            ` : `
            <div class="notice warn">${icon('alert')}<div><b>No clean setup.</b> The structure did not qualify an entry zone on this session. ${escapeHtml(data.rule || '')}</div></div>
            <div class="detail-actions">
              <button class="btn" data-action="add-journal" disabled>Add to journal</button>
              <button class="btn" data-action="share-plan" data-symbol="${escapeHtml(data.symbol)}">${icon('share')} Share link</button>
            </div>
            `}
            <div class="notice" style="font-size:10.5px">${icon('info')}<div>${escapeHtml(a.vwapContext || '')} ${s && s.provisional ? 'Provisional structure — the session did not print a completed displacement.' : ''} Liquidity levels are prior swings, day open, gaps and round numbers.</div></div>
          </div>
        </div>
      </div>
    </div>`;

  const backdrop = root.querySelector('[data-close-modal]');
  backdrop.addEventListener('click', e => { if (e.target === backdrop) closeModal(); });
  backdrop.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

  const canvas = $('#detail-chart');
  if (canvas) {
    if (state.modalChart) state.modalChart.destroy();
    state.modalChart = new PriceChart(canvas, { volume: true });
    setBaseChart();
    state.tfTrend = seedTrend();
    renderMtfTrend(state.tfTrend);
    setTimeframeButtons('5m');
  }

  // action wiring scoped to this modal
  const addBtn = root.querySelector('[data-action="add-journal"]');
  if (addBtn) addBtn.addEventListener('click', () => { closeModal(); addJournalFromDetail(data); });
  const paperBtn = root.querySelector('[data-action="paper-plan"]');
  if (paperBtn) paperBtn.addEventListener('click', () => { closeModal(); paperFromDetail(data); });
  const copyBtn = root.querySelector('[data-action="copy-plan"]');
  if (copyBtn) copyBtn.addEventListener('click', () => {
    const lines = s ? [
      `${data.symbol} · ${isBull ? 'LONG' : 'SHORT'} · ${data.name}`,
      `Entry Z: ${price(s.entry)} (${price(s.zoneBottom)}–${price(s.zoneTop)})`,
      `Stop: ${price(s.stop)} (${s.riskPct}% risk)`,
      `Targets: ${s.targets.map(t => `${t.label} ${price(t.price)}`).join(', ')}`,
      `R:R ${s.rr} · conviction ${s.conviction}`,
      `Invalidation: ${s.invalidation}`,
      `Plan only. Not investment advice.`,
    ].join('\n') : `${data.symbol} · no clean setup`;
    navigator.clipboard?.writeText(lines).then(() => toast('Trade plan copied', 'success'), () => toast('Clipboard unavailable', 'error'));
  });
}

/* ------------------------------------------------------------- export/share */
function terminalBaseUrl() {
  return `${location.origin}/terminal`;
}

function readStorageJson(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? undefined : JSON.parse(raw);
  } catch (_) {
    return undefined;
  }
}

function readStorageText(key) {
  try {
    return localStorage.getItem(key) || undefined;
  } catch (_) {
    return undefined;
  }
}

function buildLocalBackup() {
  const data = {};
  const sections = [
    ['journal', 'stockie.journal.v1'],
    ['paper', 'stockie.paper.v1'],
    ['watchlist', 'stockie.watchlist.v1'],
    ['alerts', 'stockie.alerts.v1'],
    ['screen', 'stockie.screen.v1'],
    ['savedScreens', 'stockie.screen.saved.v1'],
  ];
  for (const [id, key] of sections) {
    const value = readStorageJson(key);
    if (value !== undefined) data[id] = value;
  }
  const themeValue = readStorageText('stockie.theme.v1');
  if (themeValue) data.theme = themeValue;
  return makeBackup(data, { origin: location.origin });
}

function shareGroups() {
  const seen = new Set();
  const groups = [];
  const add = (label, items) => {
    const list = [];
    for (const item of items) {
      const symbol = String((item && item.symbol) || '').trim().toUpperCase();
      if (!symbol || seen.has(symbol)) continue;
      seen.add(symbol);
      list.push({ ...item, symbol });
    }
    if (list.length) groups.push({ label, items: list });
  };
  add('Open chart', state.detail ? [state.detail] : []);
  const picks = state.board
    ? [...(state.board.picks.bull || []), ...(state.board.picks.bear || [])]
    : [];
  add('Session picks', picks);
  add('Watchlist', rowsForUniverse().filter(row => watch.has(row.symbol)));
  add('Scanned universe', rowsForUniverse());
  return groups;
}

function shareDataFor(symbol) {
  const clean = String(symbol || '').trim().toUpperCase();
  if (!clean) return null;
  for (const group of shareGroups()) {
    const found = group.items.find(item => item.symbol === clean);
    if (found) return found;
  }
  return { symbol: clean, side: 'bull' };
}

function updateSharePreview() {
  const select = $('#share-symbol-select');
  const linkInput = $('#share-link');
  const hint = $('#share-hint');
  const chartBtn = $('#share-chart-btn');
  const openBtn = $('#share-open-chart');
  if (!select || !linkInput) return;
  const symbol = String(select.value || '').trim().toUpperCase();
  state.exportSymbol = symbol || null;
  linkInput.value = symbol ? shareUrl(terminalBaseUrl(), symbol) : terminalBaseUrl();
  const data = shareDataFor(symbol);
  const analyzed = !!(data && data.analysis && (data.analysis.setup || data.analysis.metrics));
  const chartReady = !!(symbol && state.detail && state.detail.symbol === symbol
    && state.modalChart && state.modalChart.canvas);
  if (chartBtn) {
    chartBtn.disabled = !chartReady;
    chartBtn.title = chartReady ? 'Download the open chart as a branded PNG' : 'Open the chart first';
  }
  if (openBtn) openBtn.disabled = !symbol;
  if (hint) {
    hint.textContent = !symbol
      ? 'The session is still loading. The link and backups below still work.'
      : chartReady
        ? 'Chart PNG is ready — it includes the marked structure on screen.'
        : analyzed
          ? 'Open the chart to attach a branded PNG to this plan.'
          : 'Quoted but not charted this scan. The link opens its full analysis when loaded.';
  }
}

function openExportSheet(symbol) {
  const root = $('#sheet-root');
  if (!root) return;
  const b = state.board;
  const picks = b ? [...(b.picks.bull || []), ...(b.picks.bear || [])] : [];
  const boardRows = b ? [...(b.board.bull || []), ...(b.board.bear || [])] : [];
  const screenRows = b ? screenRowsFor(screenAllRows(), state.screen.query) : [];
  const groups = shareGroups();
  const preferred = String(symbol || state.exportSymbol || (state.detail && state.detail.symbol)
    || (picks[0] && picks[0].symbol) || (boardRows[0] && boardRows[0].symbol) || '')
    .trim().toUpperCase();
  state.exportSymbol = preferred || null;
  const options = groups.length
    ? groups.map(group => `<optgroup label="${escapeHtml(group.label)}">${group.items.map(row => {
      const side = (row.analysis && row.analysis.setup && row.analysis.setup.side) || row.side;
      const marked = row.analysis && row.analysis.setup;
      const suffix = marked ? ` · Z ${price(row.analysis.setup.entry)}` : '';
      return `<option value="${escapeHtml(row.symbol)}" ${row.symbol === preferred ? 'selected' : ''}>${escapeHtml(row.symbol)} · ${side === 'bear' ? 'short' : 'long'}${escapeHtml(suffix)}</option>`;
    }).join('')}</optgroup>`).join('')
    : '<option value="">No contracts loaded</option>';
  const briefMeta = b
    ? `${picks.length} picks · ${boardRows.length} ranked · ${b.status.analyzed || 0} charts marked`
    : 'Waiting for the first scan';
  const session = b ? sessionLabel(b.market.sessionDate) : 'Loading session';
  const link = preferred ? shareUrl(terminalBaseUrl(), preferred) : terminalBaseUrl();

  root.innerHTML = `
    <div class="export-backdrop" data-close-sheet>
      <div class="export-sheet" role="dialog" aria-modal="true" aria-labelledby="export-title" tabindex="-1">
        <header class="export-head">
          <div>
            <div class="export-kicker">${icon('share')} Share desk</div>
            <h2 id="export-title">Export &amp; share</h2>
            <p>Session brief, raw rows, a local backup, or one plan in a link.</p>
          </div>
          <button class="icon-btn" data-action="close-export" aria-label="Close export panel">${icon('close')}</button>
        </header>
        <div class="export-body">
          <section class="export-card">
            <div class="export-card-head">
              <div><span class="export-eyebrow">01 / brief</span><h3>Session brief</h3></div>
              <span class="chip">${escapeHtml(session)}</span>
            </div>
            <p class="export-copy">A compact Markdown note with breadth, sector leaders, the six picks and the top of the board. ${escapeHtml(briefMeta)}.</p>
            <div class="export-actions">
              <button class="btn btn-sm btn-primary" data-export="copy-brief">${icon('copy')} Copy Markdown</button>
              <button class="btn btn-sm" data-export="download-brief">${icon('download')} Download .md</button>
            </div>
          </section>

          <section class="export-card">
            <div class="export-card-head">
              <div><span class="export-eyebrow">02 / plan</span><h3>Share one plan</h3></div>
              <span class="chip">DEEP LINK</span>
            </div>
            <div class="export-share-row">
              <label class="field" for="share-symbol-select">
                <span>Contract</span>
                <select class="input" id="share-symbol-select" ${groups.length ? '' : 'disabled'}>${options}</select>
              </label>
              <button class="btn btn-sm" data-export="open-share-chart" id="share-open-chart">${icon('chart')} Open chart</button>
            </div>
            <div class="export-linkbox">
              <input class="input mono" id="share-link" type="text" readonly value="${escapeHtml(link)}" aria-label="Deep link">
              <button class="btn btn-sm" data-export="copy-link">${icon('link')} Copy link</button>
            </div>
            <div class="export-actions">
              <button class="btn btn-sm btn-primary" data-export="copy-plan">${icon('copy')} Copy plan + link</button>
              <button class="btn btn-sm" data-export="download-chart" id="share-chart-btn">${icon('download')} Chart PNG</button>
            </div>
            <p class="export-hint" id="share-hint"></p>
          </section>

          <section class="export-card">
            <div class="export-card-head">
              <div><span class="export-eyebrow">03 / data</span><h3>Rows as CSV</h3></div>
              <span class="chip">LOCAL</span>
            </div>
            <p class="export-copy">Fifteen columns of structure, quote, rank, flags and sweep quality. Open in any spreadsheet.</p>
            <div class="export-actions">
              <button class="btn btn-sm" data-export="download-board">${icon('download')} Board CSV <span class="export-count">${boardRows.length}</span></button>
              <button class="btn btn-sm" data-export="download-screen">${icon('download')} Screen CSV <span class="export-count">${screenRows.length}</span></button>
              <button class="btn btn-sm" data-export="download-journal">${icon('download')} Journal CSV <span class="export-count">${journal.all().length}</span></button>
            </div>
          </section>

          <section class="export-card">
            <div class="export-card-head">
              <div><span class="export-eyebrow">04 / backup</span><h3>Move this browser</h3></div>
              <span class="chip">JSON</span>
            </div>
            <p class="export-copy">One file with the journal, paper book, watchlist, alerts, screener and theme. Restore it on another browser; nothing leaves this machine.</p>
            <div class="export-actions">
              <button class="btn btn-sm" data-export="download-backup">${icon('download')} Download backup</button>
              <button class="btn btn-sm btn-ghost" data-export="choose-backup">${icon('upload')} Restore backup</button>
            </div>
            <p class="export-hint">Restore replaces sections found in the file and leaves missing sections alone. The terminal reloads when it finishes.</p>
            <input class="export-file" id="backup-file" type="file" accept="application/json,.json">
          </section>

          <p class="export-privacy">${icon('lock')} Generated in this browser. No account, no upload, no tracking.</p>
        </div>
      </div>
    </div>`;

  const backdrop = root.querySelector('[data-close-sheet]');
  backdrop.addEventListener('click', event => { if (event.target === backdrop) closeExportSheet(); });
  const select = $('#share-symbol-select');
  if (select) select.addEventListener('change', updateSharePreview);
  const file = $('#backup-file');
  if (file) file.addEventListener('change', () => handleBackupFile(file));
  updateSharePreview();
  document.body.style.overflow = 'hidden';
  setTimeout(() => root.querySelector('.export-sheet')?.focus(), 40);
}

function closeExportSheet() {
  const root = $('#sheet-root');
  if (!root) return;
  root.innerHTML = '';
  const modalOpen = $('#modal-root') && $('#modal-root').childElementCount > 0;
  document.body.style.overflow = modalOpen ? 'hidden' : '';
}

async function openAppSheet() {
  const root = $('#sheet-root');
  if (!root) return;
  let info;
  try {
    info = await offlineCacheInfo();
  } catch (_) {
    info = { supported: false, controller: false, shell: false, board: false, cachedAt: null, entries: 0, standalone: isStandalone(), ios: isIos() };
  }
  const installed = !!info.standalone || isStandalone();
  const ios = !!info.ios || isIos();
  const canInstall = !!state.installPrompt;
  const mode = installed ? 'Installed app' : 'Browser tab';
  const worker = !info.supported ? 'Not supported' : info.controller ? 'Active' : info.shell ? 'Registered' : 'Starting';
  const workerNote = info.supported
    ? info.controller ? 'Controlling this page' : 'Reload once to take control'
    : 'Needs localhost or HTTPS';
  const snapshot = info.board ? 'Ready' : 'Not yet';
  const snapshotNote = info.cachedAt
    ? `${dateIst(info.cachedAt)} · ${clock(info.cachedAt)} IST`
    : info.board ? 'Cached at the last scan' : 'One online visit writes it';
  const cacheSize = info.entries ? `${info.entries} cached response${info.entries === 1 ? '' : 's'}` : 'No cached responses yet';

  let installBody;
  if (installed) {
    installBody = `<p class="export-copy">Stockie is running as an installed app, without browser chrome. The same local journal and paper book are used in the tab and the app.</p>
      <p class="export-hint">Updates arrive on the next online visit. The installed shell still opens the last cached scan.</p>`;
  } else if (canInstall) {
    installBody = `<p class="export-copy">Add Stockie to your home screen or app list. It opens straight to the terminal, keeps its own window and still needs no account.</p>
      <div class="export-actions">
        <button class="btn btn-sm btn-primary" data-app-action="install">${icon('download')} Install Stockie</button>
      </div>
      <p class="export-hint">The install prompt stays available until you accept, dismiss it, or reload.</p>`;
  } else if (ios) {
    installBody = `<p class="export-copy">On iPhone and iPad, Safari installs a web app from its Share menu.</p>
      <ol class="app-steps">
        <li>Open this page in Safari.</li>
        <li>Tap the Share button, then <b>Add to Home Screen</b>.</li>
        <li>Name it Stockie and tap <b>Add</b>.</li>
      </ol>
      <p class="export-hint">Chrome and Firefox on iOS cannot add a home-screen web app.</p>`;
  } else {
    installBody = `<p class="export-copy">This browser has not offered an install prompt yet. Use its menu and choose <b>Install app</b> or <b>Add to Home screen</b>; Chrome and Edge offer it after the page has been visited online.</p>
      <p class="export-hint">Installation needs a secure origin: this terminal qualifies on localhost. An installed copy is still the same local app, not a hosted account.</p>`;
  }

  root.innerHTML = `
    <div class="export-backdrop" data-close-sheet>
      <div class="export-sheet app-sheet" role="dialog" aria-modal="true" aria-labelledby="app-title" tabindex="-1">
        <header class="export-head">
          <div>
            <div class="export-kicker">${icon('phone')} App &amp; offline</div>
            <h2 id="app-title">Install &amp; offline</h2>
            <p>Keep the terminal on this device and open the last scan without a connection.</p>
          </div>
          <button class="icon-btn" data-action="close-export" aria-label="Close app panel">${icon('close')}</button>
        </header>
        <div class="export-body">
          <section class="export-card">
            <div class="export-card-head">
              <div><span class="export-eyebrow">01 / status</span><h3>This copy</h3></div>
              <span class="chip">${installed ? 'STANDALONE' : 'BROWSER'}</span>
            </div>
            <div class="app-status">
              <div class="app-stat"><span>Mode</span><b>${escapeHtml(mode)}</b><i>${installed ? 'Own window, no address bar' : 'Normal browser tab'}</i></div>
              <div class="app-stat"><span>Service worker</span><b class="${info.controller ? 'app-ok' : ''}">${escapeHtml(worker)}</b><i>${escapeHtml(workerNote)}</i></div>
              <div class="app-stat"><span>Offline scan</span><b class="${info.board ? 'app-ok' : ''}">${escapeHtml(snapshot)}</b><i>${escapeHtml(snapshotNote)}</i></div>
              <div class="app-stat"><span>Cache</span><b>${escapeHtml(cacheSize)}</b><i>${info.shell ? 'Shell and data caches present' : 'Waiting for the first visit'}</i></div>
            </div>
            <p class="app-note">${icon('lock')} The cache lives in this browser only. No session, symbol or journal entry is uploaded.</p>
          </section>

          <section class="export-card">
            <div class="export-card-head">
              <div><span class="export-eyebrow">02 / install</span><h3>${installed ? 'Already installed' : 'Put it on the home screen'}</h3></div>
              <span class="chip">${installed ? 'READY' : canInstall ? 'AVAILABLE' : 'MANUAL'}</span>
            </div>
            ${installBody}
          </section>

          <section class="export-card">
            <div class="export-card-head">
              <div><span class="export-eyebrow">03 / offline</span><h3>What keeps working</h3></div>
              <span class="chip">CACHE</span>
            </div>
            <p class="export-copy">The last successful board, universe and ledger are kept on this device. Offline, the shell opens with that scan and a banner marks it as cached. Alerts and paper-trade marks pause, because a stale quote must not trigger a level or close a position.</p>
            <div class="export-actions">
              <button class="btn btn-sm" data-app-action="reload">${icon('refresh')} Reload the terminal</button>
              <button class="btn btn-sm btn-ghost" data-app-action="clear-cache">${icon('trash')} Clear offline copy</button>
            </div>
            <p class="export-hint">Clearing the copy removes the cached pages and scan from this browser. Your journal, watchlist and paper book are separate and stay until you clear site data.</p>
          </section>

          <section class="export-card">
            <div class="export-card-head">
              <div><span class="export-eyebrow">04 / gestures</span><h3>Moving without a mouse</h3></div>
              <span class="chip">TOUCH</span>
            </div>
            <div class="app-rows">
              <div class="app-row"><b>Swipe left / right</b><span>Step to the next or previous view. Works anywhere outside a chart, form or open panel.</span></div>
              <div class="app-row"><b>Pull down</b><span>At the top of the page, pull past the threshold and release to refresh the board.</span></div>
              <div class="app-row"><b><kbd>[</kbd> <kbd>]</kbd></b><span>Step views from a keyboard. On a phone, this is the same order as the side rail.</span></div>
            </div>
            <p class="app-note">Gestures are one-time explained on a narrow touch screen. They never fire while the detail chart, export desk or this panel is open.</p>
          </section>

          <p class="export-privacy">${icon('shield')} Free, local, no account. The service worker caches this origin only.</p>
        </div>
      </div>
    </div>`;

  const backdrop = root.querySelector('[data-close-sheet]');
  if (backdrop) backdrop.addEventListener('click', event => { if (event.target === backdrop) closeExportSheet(); });
  document.body.style.overflow = 'hidden';
  setTimeout(() => root.querySelector('.app-sheet')?.focus(), 40);
}

async function promptInstall() {
  const prompt = state.installPrompt;
  if (!prompt) {
    toast('The install prompt is not available; use the browser menu', 'info');
    openAppSheet();
    return;
  }
  state.installPrompt = null;
  renderConnectivity();
  try {
    prompt.prompt();
    const choice = await prompt.userChoice;
    if (choice && choice.outcome === 'accepted') toast('Installing Stockie — check your home screen shortly', 'success', 4600);
    else toast('Install dismissed — the browser tab keeps working', 'info');
  } catch (_) {
    toast('That install prompt expired; use the browser menu instead', 'error');
  }
  if ($('#sheet-root') && $('#sheet-root').childElementCount) openAppSheet();
}

async function clearOfflineCache() {
  if (!('caches' in window)) {
    toast('This browser has no cache storage to clear', 'error');
    return;
  }
  if (!window.confirm('Delete the offline copy of Stockie?\n\nThe open tab keeps working, but a reload without a connection will fail until the next online visit. Your journal, watchlist and paper book are not touched.')) return;
  try {
    const names = await caches.keys();
    await Promise.all(names.filter(name => name.startsWith('stockie-')).map(name => caches.delete(name)));
    toast('Offline copy cleared', 'success');
    openAppSheet();
  } catch (_) {
    toast('The browser refused to clear its cache', 'error');
  }
}

async function copyWithToast(text, message) {
  const ok = await copyText(text);
  toast(ok ? message : 'Clipboard unavailable in this browser', ok ? 'success' : 'error');
}

function handleExportAction(action) {
  const b = state.board;
  if (action === 'copy-brief') {
    copyWithToast(sessionBriefMarkdown(b, { url: terminalBaseUrl() }), 'Session brief copied as Markdown');
    return;
  }
  if (action === 'download-brief') {
    downloadFile(exportFilename('session-brief', 'md'), sessionBriefMarkdown(b, { url: terminalBaseUrl() }), 'text/markdown');
    toast('Session brief downloaded', 'success');
    return;
  }
  if (action === 'copy-plan') {
    const symbol = state.exportSymbol;
    const data = shareDataFor(symbol);
    if (!data) { toast('Choose a contract first', 'info'); return; }
    copyWithToast(planText(data, { url: shareUrl(terminalBaseUrl(), symbol) }), `${symbol} plan copied with its link`);
    return;
  }
  if (action === 'copy-link') {
    const symbol = state.exportSymbol;
    if (!symbol) { toast('Choose a contract first', 'info'); return; }
    copyWithToast(shareUrl(terminalBaseUrl(), symbol), `${symbol} deep link copied`);
    return;
  }
  if (action === 'open-share-chart') {
    const symbol = state.exportSymbol;
    if (!symbol) return;
    closeExportSheet();
    openDetail(symbol);
    return;
  }
  if (action === 'download-chart') {
    exportChartPng(state.exportSymbol);
    return;
  }
  if (action === 'download-board') {
    const rows = b ? [...(b.board.bull || []), ...(b.board.bear || [])] : [];
    if (!rows.length) { toast('The board is still loading', 'info'); return; }
    downloadFile(exportFilename('board', 'csv'), boardCsv(rows), 'text/csv');
    toast(`${rows.length} board rows exported`, 'success');
    return;
  }
  if (action === 'download-screen') {
    if (!b) { toast('The universe is still loading', 'info'); return; }
    const rows = screenRowsFor(screenAllRows(), state.screen.query);
    if (!rows.length) { toast('No rows match the current screen', 'info'); return; }
    downloadFile(exportFilename('screen', 'csv'), screenCsv(rows), 'text/csv');
    toast(`${rows.length} screen rows exported`, 'success');
    return;
  }
  if (action === 'download-journal') {
    if (!journal.all().length) { toast('The journal is empty', 'info'); return; }
    downloadFile(exportFilename('journal', 'csv'), journal.exportCsv(), 'text/csv');
    toast('Journal exported as CSV', 'success');
    return;
  }
  if (action === 'download-backup') {
    const backup = buildLocalBackup();
    downloadFile(exportFilename('backup', 'json'), JSON.stringify(backup, null, 2), 'application/json');
    toast('Local backup downloaded', 'success');
    return;
  }
  if (action === 'choose-backup') {
    $('#backup-file')?.click();
  }
}

async function handleBackupFile(input) {
  const file = input.files && input.files[0];
  input.value = '';
  if (!file) return;
  if (file.size > 2 * 1024 * 1024) {
    toast('Backup files are limited to 2 MB', 'error');
    return;
  }
  let text;
  try {
    text = await file.text();
  } catch (_) {
    toast('That file could not be read', 'error');
    return;
  }
  const result = parseBackup(text);
  if (!result.ok) {
    toast(result.errors[0] || 'That is not a usable Stockie backup', 'error', 6000);
    return;
  }
  const summary = formatBackupSummary(result.summary);
  if (!window.confirm(`Restore this Stockie backup?\n\n${summary}\n\nSections in the file replace what is stored in this browser. Missing sections stay as they are. The terminal reloads when it finishes.`)) {
    return;
  }
  let failed = null;
  for (const entry of backupEntries(result.backup)) {
    try {
      localStorage.setItem(entry.key, entry.id === 'theme' ? String(entry.value) : JSON.stringify(entry.value));
    } catch (err) {
      failed = err;
      break;
    }
  }
  if (failed) {
    toast('Restore stopped — browser storage is full or blocked', 'error', 6000);
    return;
  }
  closeExportSheet();
  toast('Backup restored — reloading the terminal', 'success', 1600);
  setTimeout(() => location.reload(), 700);
}

async function exportChartPng(symbol) {
  const data = state.detail;
  if (!data || data.symbol !== symbol || !state.modalChart || !state.modalChart.canvas) {
    toast('Open this contract\'s chart before exporting the PNG', 'info');
    return;
  }
  const src = state.modalChart.canvas;
  if (!src.width || !src.height) {
    toast('The chart is still rendering', 'info');
    return;
  }
  try {
    if (document.fonts && document.fonts.ready) await document.fonts.ready;
  } catch (_) { /* system fonts are fine */ }

  const width = 1600;
  const pad = 48;
  const chartW = width - pad * 2;
  const chartH = Math.max(300, Math.round(chartW * (src.height / src.width)));
  const headH = 190;
  const footH = 84;
  const out = document.createElement('canvas');
  out.width = width;
  out.height = headH + chartH + footH;
  const ctx = out.getContext('2d');
  if (!ctx) { toast('This browser cannot build the image', 'error'); return; }

  const styles = getComputedStyle(document.documentElement);
  const token = name => styles.getPropertyValue(name).trim();
  const bg = token('--surface') || '#06110b';
  const ink = token('--ink') || '#d9ffe4';
  const ink2 = token('--ink-2') || '#a3d9b7';
  const ink3 = token('--ink-3') || '#70a184';
  const amber = token('--amber') || '#45ff9a';
  const line = token('--line') || '#10301f';
  const green = token('--green') || '#1fe07f';
  const red = token('--red') || '#ff5c70';
  const mono = '"IBM Plex Mono", ui-monospace, Consolas, monospace';
  const sans = '"Sora", ui-sans-serif, system-ui, "Segoe UI", sans-serif';

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, out.height);
  ctx.fillStyle = amber;
  ctx.fillRect(0, 0, width, 5);

  ctx.textAlign = 'left';
  ctx.fillStyle = amber;
  ctx.font = `600 30px ${mono}`;
  ctx.fillText('STOCKIE', pad, 50);
  ctx.fillStyle = ink3;
  ctx.font = `500 12px ${mono}`;
  ctx.fillText('MARKET STRUCTURE TERMINAL', pad, 72);

  const row = data.row || {};
  const quotePrice = row.price != null ? row.price : (data.analysis && data.analysis.metrics && data.analysis.metrics.price);
  const quotePct = row.pct != null ? row.pct : (data.analysis && data.analysis.metrics && data.analysis.metrics.changePct);
  ctx.textAlign = 'right';
  if (quotePrice != null && Number.isFinite(Number(quotePrice))) {
    ctx.fillStyle = ink;
    ctx.font = `500 30px ${mono}`;
    ctx.fillText(money(quotePrice), width - pad, 50);
  }
  if (quotePct != null && Number.isFinite(Number(quotePct))) {
    ctx.fillStyle = Number(quotePct) >= 0 ? green : red;
    ctx.font = `500 15px ${mono}`;
    ctx.fillText(`${Number(quotePct) >= 0 ? '+' : ''}${Number(quotePct).toFixed(2)}%`, width - pad, 74);
  }
  ctx.save();
  ctx.fillStyle = ink3;
  ctx.font = `500 12px ${mono}`;
  ctx.fillText(String(sessionLabel((data.market || {}).sessionDate)).toUpperCase(), width - pad, 122);
  ctx.restore();

  const side = (data.analysis && data.analysis.setup && data.analysis.setup.side) || row.side || data.side || 'bull';
  ctx.textAlign = 'left';
  ctx.fillStyle = ink;
  ctx.font = `600 42px ${sans}`;
  ctx.fillText(data.symbol, pad, 138);
  const symbolWidth = ctx.measureText(data.symbol).width;
  const sideText = side === 'bear' ? 'SHORT' : 'LONG';
  ctx.font = `500 12px ${mono}`;
  const sideWidth = ctx.measureText(sideText).width + 20;
  ctx.fillStyle = side === 'bear' ? red : green;
  ctx.fillRect(pad + symbolWidth + 16, 112, sideWidth, 26);
  ctx.fillStyle = bg;
  ctx.fillText(sideText, pad + symbolWidth + 26, 129);

  const setup = data.analysis && data.analysis.setup;
  let planLine = 'No clean setup marked on this session';
  if (setup) {
    const targets = (setup.targets || []).map(t => `${t.label} ${money(t.price)}`).join(' · ');
    planLine = `Z ${money(setup.entry)} · STOP ${money(setup.stop)}${targets ? ` · ${targets}` : ''}${setup.rr != null ? ` · ${Number(setup.rr).toFixed(1)}R` : ''}`;
  }
  ctx.fillStyle = ink2;
  ctx.font = `500 14px ${mono}`;
  ctx.fillText(planLine, pad, 170);
  ctx.strokeStyle = line;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad, 183.5);
  ctx.lineTo(width - pad, 183.5);
  ctx.stroke();

  ctx.drawImage(src, pad, headH, chartW, chartH);
  ctx.strokeStyle = line;
  ctx.strokeRect(pad - 0.5, headH - 0.5, chartW + 1, chartH + 1);

  const footY = headH + chartH;
  ctx.strokeStyle = line;
  ctx.beginPath();
  ctx.moveTo(pad, footY + 0.5);
  ctx.lineTo(width - pad, footY + 0.5);
  ctx.stroke();
  ctx.fillStyle = ink3;
  ctx.font = `500 12px ${mono}`;
  ctx.fillText(`GENERATED ${istStamp(new Date()).toUpperCase()} · DATA VIA YAHOO FINANCE`, pad, footY + 34);
  ctx.textAlign = 'right';
  ctx.fillText('PLAN ONLY · NOT INVESTMENT ADVICE', width - pad, footY + 34);
  ctx.textAlign = 'left';
  ctx.fillStyle = amber;
  ctx.font = `600 12px ${mono}`;
  ctx.fillText('STOCKIE', pad, footY + 58);
  ctx.fillStyle = ink3;
  ctx.fillText('NSE LISTED · STRUCTURE FIRST', pad + 72, footY + 58);
  ctx.textAlign = 'right';
  ctx.fillText(location.host, width - pad, footY + 58);

  out.toBlob(blob => {
    if (!blob) { toast('Could not build the chart image', 'error'); return; }
    downloadBlob(exportFilename(`chart-${data.symbol}`, 'png'), blob);
    toast(`${data.symbol} chart PNG downloaded`, 'success');
  }, 'image/png');
}

/* ------------------------------------------------------------------- guide */
function renderGuideMeta() {
  const node = $('#guide-meta');
  if (!node || !state.board) return;
  node.textContent = `Last calibration · ${sessionLabel(state.board.market.sessionDate)} · ${state.board.status.analyzed} charts marked`;
}

function renderManagersNote() {
  const node = $('#managers-note');
  if (!node || !state.board) return;
  const m = state.board.market;
  const leading = m.leading ? `${m.leading.sector} ${pct(m.leading.avg)}` : '—';
  const lagging = m.lagging ? `${m.lagging.sector} ${pct(m.lagging.avg)}` : '—';
  node.innerHTML = `<b>Desk note.</b> ${m.breadthPct >= 55
    ? `Broad participation — ${m.bullCount} of ${m.total} names are up. Long setups have the wind behind them; short setups need a tighter leash.`
    : m.breadthPct <= 45
      ? `The tape is heavy — only ${m.bullCount} of ${m.total} names are up. Short setups are working with the current; longs need proof.`
      : `Mixed tape — ${m.bullCount} up and ${m.bearCount} down. Stock-specific structure matters more than the index here.`} Leaders: ${leading}. Laggards: ${lagging}.`;
}

/* ------------------------------------------------------------------ search */
function searchRows(q) {
  const query = q.trim().toUpperCase();
  if (!query) return [];
  const rows = universeRowsAll();
  const scored = [];
  for (const r of rows) {
    const sym = r.symbol.toUpperCase();
    const name = (r.name || '').toUpperCase();
    const sector = (r.sector || '').toUpperCase();
    const aliases = (Array.isArray(r.aliases) ? r.aliases : []).map(a => String(a).toUpperCase());
    let score = 0;
    if (sym === query) score = 100;
    else if (aliases.includes(query)) score = 98;
    else if (sym.startsWith(query)) score = 80;
    else if (name.startsWith(query)) score = 60;
    else if (sym.includes(query)) score = 50;
    else if (name.includes(query)) score = 30;
    else if (aliases.some(a => a.startsWith(query) || a.includes(query))) score = 26;
    else if (sector.includes(query)) score = 10;
    if (score) scored.push({ r, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.r.symbol.localeCompare(b.r.symbol)).slice(0, 9).map(x => x.r);
}

function showSearch(q) {
  const box = $('#search-results');
  if (!box) return;
  if (!q.trim()) { box.classList.add('hide'); box.innerHTML = ''; return; }
  const rows = searchRows(q);
  if (!rows.length) {
    box.innerHTML = `<div class="search-empty">No NSE-listed stock matches “${escapeHtml(q)}”.</div>`;
  } else {
    box.innerHTML = rows.map((r, i) => `<button class="search-item ${i === 0 ? 'sel' : ''}" data-symbol="${escapeHtml(r.symbol)}">
      <span class="si-sym">${escapeHtml(r.symbol)}</span>
      <span class="si-name">${escapeHtml(r.name)} · ${escapeHtml(r.sector)}${r.noQuote ? ' · no live quote' : ''}</span>
      <span class="si-pct ${toneClass(r.pct)}">${r.noQuote ? '—' : pct(r.pct)}</span>
    </button>`).join('');
  }
  box.classList.remove('hide');
}

function closeSearch() {
  const box = $('#search-results');
  if (box) { box.classList.add('hide'); box.innerHTML = ''; }
  const input = $('#search-input');
  if (input && document.activeElement === input) input.blur();
}

/* --------------------------------------------------------------- gestures */
function renderPullIndicator() {
  const node = $('#pull-indicator');
  if (!node) return;
  const pull = state.pull;
  const on = !!(pull && pull.distance > 8);
  node.classList.toggle('on', on);
  node.classList.toggle('armed', !!(pull && pull.armed));
  node.style.setProperty('--pull', String(pull ? pull.progress : 0));
  const label = node.querySelector('span');
  if (label) label.textContent = pullLabel(pull ? pull.distance : 0);
}

function resetPullIndicator() {
  state.pull = null;
  const node = $('#pull-indicator');
  if (!node) return;
  node.classList.remove('on', 'armed');
  node.style.removeProperty('--pull');
  const label = node.querySelector('span');
  if (label) label.textContent = 'Pull to refresh';
}

function gestureTargetAllowed(target) {
  if (!(target instanceof Element)) return false;
  if (target.closest('input, textarea, select, button, a, [contenteditable="true"], .modal-backdrop, .export-backdrop, .search-results, canvas')) return false;
  if ($('#modal-root') && $('#modal-root').childElementCount) return false;
  if ($('#sheet-root') && $('#sheet-root').childElementCount) return false;
  return true;
}

function wireGestures() {
  let start = null;
  let pullStartY = null;

  document.addEventListener('touchstart', event => {
    start = null;
    pullStartY = null;
    if (event.touches.length !== 1) return;
    if (!gestureTargetAllowed(event.target)) return;
    const touch = event.touches[0];
    start = { x: touch.clientX, y: touch.clientY, t: Date.now() };
    if (window.scrollY <= 2) pullStartY = touch.clientY;
  }, { passive: true });

  document.addEventListener('touchmove', event => {
    if (!start || event.touches.length !== 1) return;
    const touch = event.touches[0];
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (pullStartY != null && window.scrollY <= 2 && dy > 8 && Math.abs(dy) > Math.abs(dx)) {
      state.pull = pullProgress(dy);
      renderPullIndicator();
    } else if (state.pull) {
      resetPullIndicator();
    }
  }, { passive: true });

  document.addEventListener('touchend', event => {
    if (!start) {
      resetPullIndicator();
      return;
    }
    const touch = event.changedTouches[0];
    const end = { x: touch.clientX, y: touch.clientY, t: Date.now() };
    const direction = swipeDirection(start, end);
    const pulled = state.pull;
    start = null;
    pullStartY = null;
    resetPullIndicator();
    if (pulled && pulled.armed) {
      if (navigator.onLine === false) {
        toast('You are offline — the cached scan stays on screen', 'error');
      } else {
        toast('Refreshing from Yahoo Finance', 'info', 1600);
        refreshNow();
      }
      return;
    }
    if (!direction) return;
    if ($('#modal-root') && $('#modal-root').childElementCount) return;
    if ($('#sheet-root') && $('#sheet-root').childElementCount) return;
    const next = neighborView(VIEW_ORDER, state.view, direction === 'left' ? 1 : -1);
    if (next && next !== state.view) {
      setView(next);
      toast(VIEWS[next].title, 'info', 1200);
    }
  }, { passive: true });

  document.addEventListener('touchcancel', () => {
    start = null;
    pullStartY = null;
    resetPullIndicator();
  }, { passive: true });
}

/* -------------------------------------------------------------------- pwa */
function wirePwa() {
  renderConnectivity();

  window.addEventListener('offline', () => {
    renderConnectivity();
    if (state.board) toast('Connection lost — showing the cached scan', 'error', 4200);
  });

  window.addEventListener('online', () => {
    renderConnectivity();
    toast('Back online — refreshing the board', 'success');
    if (!state.loading) loadData();
  });

  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    state.installPrompt = event;
    renderConnectivity();
  });

  window.addEventListener('appinstalled', () => {
    state.installPrompt = null;
    renderConnectivity();
    if ($('#sheet-root') && $('#sheet-root').childElementCount) openAppSheet();
    toast('Stockie installed — open it from your home screen', 'success', 5000);
  });
}

function maybeGestureHint() {
  const hintKey = 'stockie.gestureHint.v1';
  let seen = false;
  try { seen = localStorage.getItem(hintKey) === '1'; } catch (_) { /* private mode */ }
  const coarse = window.matchMedia ? window.matchMedia('(pointer: coarse)').matches : false;
  if (!shouldShowGestureHint({ seen, coarse, width: window.innerWidth })) return;
  try { localStorage.setItem(hintKey, '1'); } catch (_) { /* private mode */ }
  setTimeout(() => {
    toast('Swipe left or right to change views. Pull down at the top to refresh.', 'info', 6200);
  }, 1600);
}

/* -------------------------------------------------------------------- wire */
function wire() {
  applyTheme();

  document.addEventListener('click', e => {
    if (e.target.closest('[data-close-sheet]') === e.target) { closeExportSheet(); return; }

    const exportBtn = e.target.closest('[data-export]');
    if (exportBtn) {
      e.preventDefault();
      handleExportAction(exportBtn.dataset.export);
      return;
    }

    const nav = e.target.closest('[data-goto-view]');
    if (nav) { setView(nav.dataset.gotoView); return; }

    const sector = e.target.closest('[data-goto-sector]');
    if (sector && !e.target.closest('[data-symbol]')) {
      state.xray.sector = sector.dataset.gotoSector;
      state.xray.limit = XRAY_PAGE;
      setView('xray');
      renderXray();
      return;
    }

    const watchBtn = e.target.closest('[data-watch]');
    if (watchBtn) {
      e.preventDefault();
      toggleWatchSymbol(watchBtn.dataset.watch);
      return;
    }

    const screenPreset = e.target.closest('[data-screen-preset]');
    if (screenPreset) {
      setScreenQuery(presetQuery(screenPreset.dataset.screenPreset));
      return;
    }

    const screenSaved = e.target.closest('[data-screen-saved]');
    if (screenSaved) {
      const savedScreen = state.screen.saved.find(s => s.id === screenSaved.dataset.screenSaved);
      if (savedScreen) setScreenQuery(savedScreen.query);
      return;
    }

    const screenRemove = e.target.closest('[data-screen-remove]');
    if (screenRemove) {
      if (screener.removeScreen(screenRemove.dataset.screenRemove)) {
        state.screen.saved = screener.savedScreens();
        renderScreener();
        toast('Saved screen removed', 'info');
      }
      return;
    }

    const screenFlag = e.target.closest('[data-screen-flag]');
    if (screenFlag) {
      const key = screenFlag.dataset.screenFlag;
      patchScreen({ [key]: !state.screen.query[key] });
      return;
    }

    const screenReset = e.target.closest('[data-screen-reset]');
    if (screenReset) {
      setScreenQuery(DEFAULT_QUERY);
      return;
    }

    const screenSort = e.target.closest('[data-screen-sort]');
    if (screenSort) {
      const key = screenSort.dataset.screenSort;
      const current = state.screen.query;
      const dir = current.sort === key ? -current.dir : (key === 'symbol' || key === 'rank' ? 1 : -1);
      patchScreen({ sort: key, dir });
      return;
    }

    if (e.target.closest('#screen-save')) {
      saveCurrentScreen();
      return;
    }

    const alertRemove = e.target.closest('[data-alert-remove]');
    if (alertRemove) {
      if (watch.removeAlert(alertRemove.dataset.alertRemove)) {
        renderWatch();
        toast('Alert deleted', 'info');
      }
      return;
    }

    const alertRearm = e.target.closest('[data-alert-rearm]');
    if (alertRearm) {
      if (watch.rearmAlert(alertRearm.dataset.alertRearm)) {
        renderWatch();
        toast('Alert re-armed — it will fire on the next refresh if the level still holds', 'success');
      }
      return;
    }

    const tfBtn = e.target.closest('[data-tf]');
    if (tfBtn && state.detail) {
      setTimeframe(tfBtn.dataset.tf);
      return;
    }

    const speedBtn = e.target.closest('[data-replay-speed]');
    if (speedBtn && state.replay) {
      state.replay.speed = Number(speedBtn.dataset.replaySpeed) || 1;
      for (const btn of $$('[data-replay-speed]')) btn.classList.toggle('active', btn === speedBtn);
      if (state.replay.playing) runReplayTick();
      return;
    }

    const appAction = e.target.closest('[data-app-action]');
    if (appAction) {
      const action = appAction.dataset.appAction;
      if (action === 'install') { promptInstall(); return; }
      if (action === 'clear-cache') { clearOfflineCache(); return; }
      if (action === 'reload') { location.reload(); return; }
    }

    const actionBtn = e.target.closest('[data-action]');
    if (actionBtn) {
      const action = actionBtn.dataset.action;
      if (action === 'refresh') { refreshNow(actionBtn); return; }
      if (action === 'ledger-refresh') { ensureLedger(true); return; }
      if (action === 'retry-load') { $('#boot-error')?.classList.add('hide'); loadData({ initial: true }); return; }
      if (action === 'retry-detail') { openDetail(actionBtn.dataset.symbol); return; }
      if (action === 'dismiss-modal') { closeModal(); return; }
      if (action === 'open-export') { openExportSheet(); return; }
      if (action === 'close-export') { closeExportSheet(); return; }
      if (action === 'open-app') { openAppSheet(); return; }
      if (action === 'share-plan') { openExportSheet(actionBtn.dataset.symbol || (state.detail && state.detail.symbol)); return; }
      if (action === 'enable-notifications') { enableNotifications(); return; }
      if (action === 'xray-to-screen') {
        state.screen.query = screener.saveQuery({ ...DEFAULT_QUERY, q: state.xray.q, side: state.xray.side, sector: state.xray.sector });
        state.screen.limit = SCREEN_PAGE;
        setView('screen');
        toast('X-Ray filters copied to the screener', 'info');
        return;
      }
      if (action === 'replay-start') { startReplay(); return; }
      if (action === 'replay-play') { state.replay?.playing ? pauseReplay() : playReplay(); return; }
      if (action === 'replay-step') { stepReplay(Number(actionBtn.dataset.step) || 0); return; }
      if (action === 'replay-exit') { exitReplay(); return; }
      if (action === 'alerts-clear-triggered') {
        const removed = watch.clearTriggered();
        if (removed) { renderWatch(); toast(`${removed} triggered alert${removed === 1 ? '' : 's'} cleared`, 'info'); }
        else toast('No triggered alerts to clear', 'info');
        return;
      }
      if (action === 'close-trade') {
        const trade = journal.all().find(t => t.id === actionBtn.dataset.id);
        if (trade) showCloseModal(trade);
        return;
      }
      if (action === 'delete-trade') {
        const trade = journal.all().find(t => t.id === actionBtn.dataset.id);
        if (trade && window.confirm(`Delete the ${trade.symbol} journal entry? This cannot be undone.`)) {
          journal.remove(trade.id);
          renderJournal();
          toast('Trade deleted', 'info');
        }
        return;
      }
      if (action === 'export-journal') {
        downloadFile(`stockie-journal-${new Date().toISOString().slice(0, 10)}.csv`, journal.exportCsv(), 'text/csv');
        toast('Journal exported as CSV', 'success');
        return;
      }
      if (action === 'clear-journal') {
        if (!journal.all().length) { toast('Journal is already empty', 'info'); return; }
        if (window.confirm('Clear every journal entry in this browser? Export first if you need a copy.')) {
          journal.clear();
          renderJournal();
          toast('Journal cleared', 'info');
        }
        return;
      }
      if (action === 'paper-close') {
        const trade = paperBook.all().find(t => t.id === actionBtn.dataset.id);
        if (trade) showPaperCloseModal(trade);
        return;
      }
      if (action === 'paper-delete') {
        const trade = paperBook.all().find(t => t.id === actionBtn.dataset.id);
        if (trade && window.confirm(`Delete the ${trade.symbol} paper trade? This cannot be undone.`)) {
          paperBook.remove(trade.id);
          renderPaper();
          renderChrome();
          toast('Paper trade deleted', 'info');
        }
        return;
      }
      if (action === 'paper-clear') {
        if (!paperBook.closedTrades().length) { toast('No closed paper trades to clear', 'info'); return; }
        if (window.confirm('Clear every closed paper trade? Open positions are kept.')) {
          const removed = paperBook.clearClosed();
          renderPaper();
          renderChrome();
          toast(`${removed} closed paper trade${removed === 1 ? '' : 's'} cleared`, 'info');
        }
        return;
      }
      if (action === 'paper-live') { setPaperLivePrice(); return; }
    }

    const boardBtn = e.target.closest('[data-board-view]');
    if (boardBtn) { state.boardView = boardBtn.dataset.boardView; applyBoardView(); return; }

    const tradeTab = e.target.closest('[data-trade-tab]');
    if (tradeTab) { state.journalTab = tradeTab.dataset.tradeTab; renderJournal(); return; }

    const ledgerFilter = e.target.closest('[data-ledger-filter]');
    if (ledgerFilter) { state.ledgerFilter = ledgerFilter.dataset.ledgerFilter; renderLedger(); return; }

    const sortBtn = e.target.closest('[data-sort]');
    if (sortBtn) {
      const key = sortBtn.dataset.sort;
      if (state.xray.sort === key) state.xray.dir *= -1;
      else { state.xray.sort = key; state.xray.dir = key === 'symbol' || key === 'sector' ? 1 : -1; }
      renderXray();
      return;
    }

    if (e.target.closest('[data-xray-more]')) {
      state.xray.limit = (state.xray.limit || XRAY_PAGE) + XRAY_PAGE;
      renderXray();
      return;
    }

    if (e.target.closest('[data-screen-more]')) {
      state.screen.limit = (state.screen.limit || SCREEN_PAGE) + SCREEN_PAGE;
      renderScreener();
      return;
    }

    const searchItem = e.target.closest('.search-item');
    if (searchItem) { openDetail(searchItem.dataset.symbol); return; }

    const symbolNode = e.target.closest('[data-symbol]');
    if (symbolNode && !e.target.closest('[data-action]')) {
      openDetail(symbolNode.dataset.symbol);
      return;
    }

    if (e.target.closest('[data-close-modal]') === e.target) closeModal();
  });

  document.addEventListener('keydown', e => {
    if (state.replay) {
      const tag = document.activeElement && document.activeElement.tagName;
      const typing = ['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON'].includes(tag);
      if (e.key === ' ' && !typing) {
        e.preventDefault();
        state.replay.playing ? pauseReplay() : playReplay();
        return;
      }
      if (e.key === 'ArrowLeft' && !typing) { e.preventDefault(); stepReplay(-1); return; }
      if (e.key === 'ArrowRight' && !typing) { e.preventDefault(); stepReplay(1); return; }
    }
    const step = viewStepForKey(e.key);
    if (step
      && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)
      && !($('#sheet-root') && $('#sheet-root').childElementCount)
      && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const next = neighborView(VIEW_ORDER, state.view, step);
      if (next && next !== state.view) {
        e.preventDefault();
        setView(next);
      }
      return;
    }
    if (e.key === 'Escape') {
      if ($('#sheet-root') && $('#sheet-root').childElementCount) {
        closeExportSheet();
        return;
      }
      closeModal();
      closeSearch();
    }
    if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) {
      e.preventDefault();
      $('#search-input')?.focus();
      $('#search-input')?.select();
    }
    if (e.key === 'Enter' && document.activeElement?.matches('.board-row, .ledger-row, .watch-row, .alert-sym, .screen-table tbody tr')) {
      openDetail(document.activeElement.dataset.symbol);
    }
  });

  document.addEventListener('input', e => {
    if (!e.target.matches('#replay-range') || !state.replay) return;
    const rep = state.replay;
    rep.cursor = Math.max(6, Math.min(rep.total, Number(e.target.value) || 6));
    rep.playing = false;
    if (rep.timer) { clearTimeout(rep.timer); rep.timer = null; }
    if (rep.scrubTimer) clearTimeout(rep.scrubTimer);
    updateReplayUI();
    rep.scrubTimer = setTimeout(() => {
      if (state.replay === rep) loadReplayFrame(rep.cursor);
    }, 140);
  });

  const input = $('#search-input');
  if (input) {
    input.addEventListener('input', () => showSearch(input.value));
    input.addEventListener('focus', () => { if (input.value) showSearch(input.value); });
    input.addEventListener('keydown', e => {
      const box = $('#search-results');
      const items = $$('.search-item', box);
      const current = items.findIndex(item => item.classList.contains('sel'));
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (!items.length) return;
        const next = e.key === 'ArrowDown'
          ? (current + 1) % items.length
          : (current - 1 + items.length) % items.length;
        items.forEach((item, i) => item.classList.toggle('sel', i === next));
        items[next].scrollIntoView({ block: 'nearest' });
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const pick = items[Math.max(0, current)] || items[0];
        if (pick) openDetail(pick.dataset.symbol);
      } else if (e.key === 'Escape') {
        closeSearch();
        input.blur();
      }
    });
    document.addEventListener('click', e => {
      if (!e.target.closest('.tb-search')) {
        const box = $('#search-results');
        if (box) box.classList.add('hide');
      }
    });
  }

  $('#xray-q')?.addEventListener('input', debounce(e => { state.xray.q = e.target.value; state.xray.limit = XRAY_PAGE; renderXray(); }, 140));
  $('#xray-side')?.addEventListener('change', e => { state.xray.side = e.target.value; state.xray.limit = XRAY_PAGE; renderXray(); });
  $('#xray-sector')?.addEventListener('change', e => { state.xray.sector = e.target.value; state.xray.limit = XRAY_PAGE; renderXray(); });
  $('#xray-reset')?.addEventListener('click', () => {
    state.xray = { q: '', side: 'all', sector: 'all', sort: 'rank', dir: 1, limit: XRAY_PAGE };
    const q = $('#xray-q'); if (q) q.value = '';
    renderXray();
  });

  $('#screen-q')?.addEventListener('input', debounce(e => patchScreen({ q: e.target.value }), 140));
  $('#screen-score')?.addEventListener('input', debounce(e => patchScreen({ minScore: e.target.value }), 140));
  $('#screen-move')?.addEventListener('input', debounce(e => patchScreen({ minMove: e.target.value }), 140));
  $('#screen-turnover')?.addEventListener('input', debounce(e => patchScreen({ minTurnover: e.target.value }), 140));
  $('#screen-side')?.addEventListener('change', e => patchScreen({ side: e.target.value }));
  $('#screen-sector')?.addEventListener('change', e => patchScreen({ sector: e.target.value }));
  $('#screen-rs')?.addEventListener('change', e => patchScreen({ rs: e.target.value }));
  $('#screen-name')?.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveCurrentScreen();
    }
  });

  const alertForm = $('#alert-form');
  if (alertForm) {
    alertForm.addEventListener('submit', e => {
      e.preventDefault();
      try {
        const alert = watch.addAlert({
          symbol: $('#alert-symbol')?.value,
          metric: $('#alert-metric')?.value,
          op: $('#alert-op')?.value,
          value: $('#alert-value')?.value,
        });
        const input = $('#alert-value');
        if (input) input.value = '';
        renderWatch();
        toast(`${alert.symbol} alert armed · ${describeAlert(alert)}`, 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }
  $('#alert-symbol')?.addEventListener('change', updateAlertHint);
  $('#alert-op')?.addEventListener('change', updateAlertHint);
  $('#alert-metric')?.addEventListener('change', e => {
    const metric = metricByKey(e.target.value);
    const input = $('#alert-value');
    if (input && metric) {
      input.step = metric.step;
      input.value = '';
      if (metric.min != null) input.min = String(metric.min); else input.removeAttribute('min');
      if (metric.max != null) input.max = String(metric.max); else input.removeAttribute('max');
    }
    updateAlertHint();
  });

  const journalForm = $('#journal-form');
  if (journalForm) {
    // populate symbol suggestions from the live universe once data lands
    const fillDatalist = () => {
      const list = $('#symbol-list');
      const rows = universeRowsAll();
      if (!list || !rows.length) return;
      list.innerHTML = rows.map(r => `<option value="${escapeHtml(r.symbol)}">${escapeHtml(r.name)} · ${escapeHtml(r.sector)}</option>`).join('');
    };
    fillDatalist();
    state.fillDatalist = fillDatalist;

    journalForm.addEventListener('submit', e => {
      e.preventDefault();
      try {
        const trade = journal.add({
          symbol: $('#j-symbol').value,
          side: $('#j-side').value,
          entry: $('#j-entry').value,
          stop: $('#j-stop').value,
          target: $('#j-target').value,
          qty: $('#j-qty').value,
          note: $('#j-note').value,
          source: 'terminal',
        });
        journalForm.reset();
        renderJournal();
        toast(`${trade.symbol} added to the journal`, 'success');
      } catch (err) {
        toast(err.message, 'error');
      }
    });
    journalForm.addEventListener('reset', () => setTimeout(() => renderJournal(), 0));
  }

  const paperForm = $('#paper-form');
  if (paperForm) {
    paperForm.addEventListener('input', renderPaperReadout);
    paperForm.addEventListener('change', e => {
      if (e.target.id === 'p-equity' || e.target.id === 'p-risk') {
        const settings = paperBook.updateSettings({ equity: $('#p-equity').value, riskPct: $('#p-risk').value });
        $('#p-equity').value = settings.equity;
        $('#p-risk').value = settings.riskPct;
      }
      if (e.target.id === 'paper-symbol') {
        const symbol = e.target.value.trim().toUpperCase();
        const row = rowsForUniverse().find(r => r.symbol === symbol);
        if (row) $('#paper-entry').value = row.price;
      }
      renderPaperReadout();
    });
    paperForm.addEventListener('submit', e => {
      e.preventDefault();
      const settings = paperBook.updateSettings({ equity: $('#p-equity').value, riskPct: $('#p-risk').value });
      $('#p-equity').value = settings.equity;
      $('#p-risk').value = settings.riskPct;
      const plan = riskPlan(paperFormValues());
      if (!plan.ok) { toast(plan.errors[0] || 'Check the risk inputs', 'error'); return; }
      const symbol = $('#paper-symbol').value.trim().toUpperCase();
      const row = rowsForUniverse().find(r => r.symbol === symbol);
      try {
        const trade = paperBook.open({
          symbol,
          name: row ? row.name : '',
          side: plan.side,
          qty: plan.qty,
          entry: plan.entry,
          stop: plan.stop,
          target: plan.target,
          note: `Sized at ${plan.riskPct}% of ${inr(plan.equity)}`,
        });
        $('#paper-entry').value = '';
        $('#paper-stop').value = '';
        $('#paper-target').value = '';
        renderPaper();
        renderChrome();
        toast(`${trade.symbol} paper ${trade.side === 'bull' ? 'long' : 'short'} opened · ${num(plan.qty, 0)} @ ${price(plan.entry)}`, 'success');
      } catch (err) { toast(err.message, 'error'); }
    });
  }

  window.addEventListener('hashchange', () => {
    const name = location.hash.slice(1);
    if (VIEWS[name] && name !== state.view) setView(name);
  });

  wireGestures();
  wirePwa();

  window.addEventListener('resize', debounce(() => {
    if (state.view === 'journal') renderJournal();
  }, 220));

  window.addEventListener('stockie:theme', () => {
    if (state.view === 'journal') renderJournal();
  });

  renderJournal();
  const pathView = location.pathname.replace(/^\/+|\/+$/g, '');
  const initialView = location.hash.slice(1) || (VIEWS[pathView] ? pathView : 'pulse');
  setView(initialView, { scroll: false });
}

/* -------------------------------------------------------------------- init */
function takeLinkedSymbol() {
  let params;
  try {
    params = new URLSearchParams(location.search);
  } catch (_) {
    return null;
  }
  const raw = String(params.get('symbol') || '').trim().toUpperCase();
  if (!raw) return null;
  params.delete('symbol');
  const query = params.toString();
  try {
    history.replaceState(null, '', `${location.pathname}${query ? `?${query}` : ''}${location.hash}`);
  } catch (_) { /* ignore */ }
  return raw.replace(/[^A-Z0-9&-]/g, '').slice(0, 24) || null;
}

async function init() {
  wire();
  const linkedSymbol = takeLinkedSymbol();
  bootProgress('Connecting to the data engine', 12);
  await loadData({ initial: true });
  if (state.fillDatalist) state.fillDatalist();
  const boot = $('#boot');
  if (boot && state.booted) boot.classList.add('done');
  if (linkedSymbol) openDetail(linkedSymbol);
  maybeGestureHint();
}

init();
