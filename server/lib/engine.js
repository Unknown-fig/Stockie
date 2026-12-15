'use strict';

const fs = require('fs');
const path = require('path');
const {
  UNIVERSE, resolveSymbol, refreshUniverse, getUniverseMeta,
} = require('./universe');
const provider = require('./provider');
const {
  buildRows, buildBoard, buildSectors, buildFlow, buildMarket, buildContext, INDEX_SYMBOLS,
} = require('./scoring');
const { analyze } = require('./orderblocks');
const { marketState, istDateKey } = require('./time');
const { buildDemo } = require('./demo');
const ledger = require('./ledger');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const SNAPSHOT_FILE = path.join(DATA_DIR, 'snapshot.json');
const REFRESH_OPEN_MS = 60 * 1000;
const REFRESH_CLOSED_MS = 5 * 60 * 1000;
const ANALYSIS_TTL_MS = 4.5 * 60 * 1000;

let state = freshState();
let refreshing = false;
let timer = null;
let subscribers = new Set();
let lastManual = 0;
let demoCharts = null;

function freshState() {
  return {
    ready: false,
    warming: true,
    version: 0,
    updatedAt: null,
    source: 'yahoo',
    sessionDate: null,
    market: null,
    sectors: [],
    board: { bull: [], bear: [] },
    picks: { bull: [], bear: [] },
    rowsBySymbol: new Map(),
    analyses: new Map(),
    rowsPublic: [],
    activeSymbols: [],
    errors: [],
    progress: { step: 'starting', pct: 4, detail: 'Starting data engine' },
    lastChartAt: null,
  };
}

/* ---------------------------------------------------------------- utils */
async function mapLimit(items, limit, fn) {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      await fn(items[i], i);
    }
  });
  await Promise.all(workers);
}

function log(msg) {
  console.log(`[stockie ${new Date().toISOString().slice(11, 19)}] ${msg}`);
}

function pushError(message) {
  state.errors.unshift({ at: new Date().toISOString(), message: String(message).slice(0, 240) });
  state.errors = state.errors.slice(0, 6);
}

function publicRow(row) {
  if (!row) return null;
  const { _closes, _series, _meta, yahoo, ...rest } = row;
  return rest;
}

function slimAnalysis(a) {
  if (!a) return null;
  return {
    side: a.side,
    metrics: a.metrics,
    setup: a.setup,
    sweeps: a.sweeps || [],
    sweep: a.sweep || null,
    blocks: a.blocks,
    updatedAt: a.updatedAt,
    rule: a.rule || null,
    pick: !!a.pick,
    pickRank: a.pickRank || null,
  };
}

function pickSet() {
  return new Set([...state.picks.bull, ...state.picks.bear].map(p => p.symbol));
}

/* ---------------------------------------------------------------- picks */
function selectPicks(board, analyses) {
  const out = { bull: [], bear: [] };
  for (const side of ['bull', 'bear']) {
    const counts = new Map();
    const used = new Set();
    const take = (allowProvisional) => {
      for (const row of board[side]) {
        if (out[side].length >= 3) break;
        if (used.has(row.symbol) || row.eventRisk) continue;
        const a = analyses.get(row.symbol);
        if (!a || !a.setup) continue;
        if (a.setup.provisional && !allowProvisional) continue;
        const count = counts.get(row.sector) || 0;
        if (count >= 2) continue;
        counts.set(row.sector, count + 1);
        used.add(row.symbol);
        out[side].push({ row, analysis: a });
      }
    };
    take(false);
    if (out[side].length < 3) take(true);
  }
  return out;
}

function applyRules(board, picks, analyses) {
  const pickIndex = new Map();
  picks.bull.forEach((p, i) => pickIndex.set(p.row.symbol, { side: 'bull', rank: i + 1 }));
  picks.bear.forEach((p, i) => pickIndex.set(p.row.symbol, { side: 'bear', rank: i + 1 }));

  for (const side of ['bull', 'bear']) {
    const sectorCounts = new Map();
    picks[side].forEach(p => sectorCounts.set(p.row.sector, (sectorCounts.get(p.row.sector) || 0) + 1));

    board[side].forEach(row => {
      const a = analyses.get(row.symbol);
      const pick = pickIndex.get(row.symbol);
      let rule;
      if (pick) rule = `PICK · ${side.toUpperCase()} #${pick.rank}`;
      else if (row.eventRisk) rule = 'EVENT RISK · NO PICK';
      else if (!a) rule = 'NO CLEAN SETUP';
      else if (a.setup && a.setup.provisional) rule = 'NO CLEAN SETUP';
      else if (row.rank > 3) rule = 'NOT PICKED · outside top 3';
      else if ((sectorCounts.get(row.sector) || 0) >= 2) rule = 'NOT PICKED · sector cap';
      else rule = 'NOT PICKED · lower conviction';

      row.rule = rule;
      row.pick = !!pick;
      row.pickRank = pick ? pick.rank : null;
      if (a) {
        a.rule = rule;
        a.pick = !!pick;
        a.pickRank = pick ? pick.rank : null;
        a.rank = row.rank;
        a.percentile = row.percentile;
      }
    });
  }
}

/* ---------------------------------------------------------------- apply */
async function buildAndApply(sparkMap, getChartForRow, source) {
  const activeUniverse = UNIVERSE.filter(u => sparkMap.has(u.yahoo));
  if (activeUniverse.length < 10) throw new Error('Too few quotes returned (' + activeUniverse.length + ')');

  state.progress = { step: 'quotes', pct: 20, detail: `Ranking ${activeUniverse.length} NSE-listed stocks` };
  const rows = buildRows(sparkMap, activeUniverse);
  if (rows.length < 10) throw new Error('Too few usable quotes (' + rows.length + ')');
  const context = buildContext(sparkMap);
  if (context && context.benchmark && Number.isFinite(context.benchmark.pct)) {
    for (const row of rows) row.rs = Number((row.pct - context.benchmark.pct).toFixed(2));
  }
  const ranked = buildBoard(rows);
  const sectors = buildSectors(rows);

  state.progress = { step: 'breadth', pct: 38, detail: 'Building the market picture' };
  const flow = buildFlow(sparkMap, activeUniverse);
  const market = buildMarket(rows, sectors, flow);
  if (context) market.context = context;
  const rowMap = new Map(rows.map(r => [r.symbol, r]));

  market.dots = rows.map(r => ({
    symbol: r.symbol,
    name: r.name,
    sector: r.sector,
    pct: r.pct,
    price: r.price,
    score: r.score,
    side: r.side,
    percentile: r.percentile,
    eventRisk: r.eventRisk,
    choppy: r.choppy,
    rs: r.rs,
    pick: false,
  }));

  const sessionRow = rows.find(r => r._meta && r._meta.currentTradingPeriod && r._meta.currentTradingPeriod.regular)
    || rows[0];
  const sessionTs = sessionRow._meta && sessionRow._meta.currentTradingPeriod
    ? sessionRow._meta.currentTradingPeriod.regular.start
    : sessionRow._series[sessionRow._series.length - 1].t;
  const sessionDate = istDateKey(sessionTs);

  /* ---- choose a manageable set to run the order-block engine on ---- */
  const candidates = [];
  const seen = new Set();
  const add = row => {
    if (!row || seen.has(row.symbol)) return;
    seen.add(row.symbol);
    candidates.push(row);
  };
  ranked.bull.slice(0, 10).forEach(add);
  ranked.bear.slice(0, 10).forEach(add);
  [...state.picks.bull, ...state.picks.bear].forEach(p => add(rowMap.get(p.symbol)));

  const analyses = new Map(state.analyses);
  let chartCount = 0;
  let chartFails = 0;
  state.progress = { step: 'zones', pct: 55, detail: `Marking order blocks (0/${candidates.length})` };

  await mapLimit(candidates, 4, async row => {
    const prev = analyses.get(row.symbol);
    if (prev && prev._at && prev.side === row.side && Date.now() - prev._at < ANALYSIS_TTL_MS) {
      return;
    }
    try {
      const chart = await getChartForRow(row);
      if (!chart || !chart.candles || chart.candles.length < 3) return;
      const a = analyze(chart, row);
      a._at = Date.now();
      a._lastT = chart.candles[chart.candles.length - 1].t;
      a.sessionDate = sessionDate;
      analyses.set(row.symbol, a);
      chartCount++;
    } catch (err) {
      chartFails++;
      pushError(`${row.symbol}: ${err.message}`);
    }
    await new Promise(r => setTimeout(r, 60));
  });
  log(`charts: ${candidates.length} candidates · ${chartCount} analysed · ${chartFails} failed`);

  for (const row of rows) {
    const a = analyses.get(row.symbol);
    row.sweep = a && a.sweep ? a.sweep : null;
  }

  const picks = selectPicks(ranked, analyses);
  applyRules(ranked, picks, analyses);

  state.progress = { step: 'publish', pct: 88, detail: 'Publishing the board' };

  const analysisFor = symbol => analyses.get(symbol);
  const board = {
    bull: ranked.bull.map(row => ({ ...publicRow(row), analysis: slimAnalysis(analysisFor(row.symbol)) })),
    bear: ranked.bear.map(row => ({ ...publicRow(row), analysis: slimAnalysis(analysisFor(row.symbol)) })),
  };

  const pickPayload = side => picks[side].map(({ row, analysis }) => ({
    ...publicRow(row),
    analysis: {
      ...slimAnalysis(analysis),
      candles: analysis.candles,
      vwap: analysis.vwap,
    },
    candles: analysis.candles,
    vwap: analysis.vwap,
  }));

  state.picks = { bull: pickPayload('bull'), bear: pickPayload('bear') };
  if (source === 'yahoo' && marketState().state === 'closed') {
    ledger.recordSession(sessionDate, state.picks, source);
  }
  const chosen = pickSet();
  market.dots.forEach(d => { d.pick = chosen.has(d.symbol); });
  market.sessionDate = sessionDate;

  const analysesSlim = new Map();
  for (const [symbol, a] of analyses) analysesSlim.set(symbol, slimAnalysis(a));

  state.ready = true;
  state.warming = false;
  state.version++;
  state.updatedAt = new Date().toISOString();
  state.source = source;
  state.sessionDate = sessionDate;
  state.market = market;
  state.sectors = sectors;
  state.board = board;
  state.rowsBySymbol = rowMap;
  state.rowsPublic = rows.map(publicRow);
  state.activeSymbols = activeUniverse.map(u => u.yahoo);
  state.analyses = analyses;
  state.lastChartAt = chartCount ? new Date().toISOString() : state.lastChartAt;
  state.progress = { step: 'ready', pct: 100, detail: 'Board is live' };

  log(`${source}: ${rows.length} quotes · ${chartCount} charts · ${state.picks.bull.length + state.picks.bear.length} picks · v${state.version}`);
  saveSnapshot();
  broadcast('update', {
    version: state.version,
    updatedAt: state.updatedAt,
    source: state.source,
    bullCount: market.bullCount,
    bearCount: market.bearCount,
  });
}

/* ---------------------------------------------------------------- refresh */
async function refresh({ reason = 'timer' } = {}) {
  if (refreshing) return { skipped: true };
  refreshing = true;
  const started = Date.now();
  try {
    // Daily TTL check: pulls the NSE listed-equity master when stale, otherwise a no-op.
    const universeUpdate = await refreshUniverse().catch(err => ({ ok: false, error: err.message }));
    if (universeUpdate && universeUpdate.changed) {
      log(`universe refreshed from NSE: ${universeUpdate.count} listed stocks`);
    } else if (universeUpdate && universeUpdate.ok === false) {
      log('universe refresh skipped: ' + universeUpdate.error);
    }

    state.progress = { step: 'quotes', pct: 8, detail: `Fetching quotes for ${UNIVERSE.length} NSE-listed stocks` };
    const symbols = [...UNIVERSE.map(u => u.yahoo), ...INDEX_SYMBOLS];
    const sparkMap = await provider.fetchSparks(symbols);

    if (sparkMap.size < 20) throw new Error('Yahoo returned only ' + sparkMap.size + ' symbols');

    await buildAndApply(sparkMap, row => provider.getChart(row.yahoo), 'yahoo');
    log(`refresh done in ${Math.round((Date.now() - started) / 100) / 10}s (${reason})`);
    return { ok: true };
  } catch (err) {
    pushError(err.message);
    log('refresh failed: ' + err.message);
    if (!state.ready) {
      log('falling back to demo data');
      await useDemo();
    }
    return { ok: false, error: err.message };
  } finally {
    refreshing = false;
    state.progress = state.ready
      ? { step: 'ready', pct: 100, detail: 'Board is live' }
      : state.progress;
  }
}

async function useDemo() {
  try {
    const demo = buildDemo();
    demoCharts = demo.charts;
    await buildAndApply(demo.sparkMap, row => demoCharts.get(row.symbol), 'demo');
    state.progress = { step: 'ready', pct: 100, detail: 'Demo data (live feed unavailable)' };
  } catch (err) {
    pushError('demo: ' + err.message);
    log('demo failed: ' + err.message);
  }
}

/* ---------------------------------------------------------------- snapshot */
let saveTimer = null;
function saveSnapshot() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    try {
      await fs.promises.mkdir(DATA_DIR, { recursive: true });
      const payload = {
        savedAt: new Date().toISOString(),
        version: state.version,
        updatedAt: state.updatedAt,
        source: state.source,
        sessionDate: state.sessionDate,
        market: state.market,
        sectors: state.sectors,
        board: state.board,
        picks: state.picks,
        rows: state.rowsPublic,
      };
      const tmp = SNAPSHOT_FILE + '.tmp';
      await fs.promises.writeFile(tmp, JSON.stringify(payload));
      await fs.promises.rename(tmp, SNAPSHOT_FILE);
    } catch (err) {
      pushError('snapshot: ' + err.message);
    }
  }, 400);
}

function loadSnapshot() {
  try {
    if (!fs.existsSync(SNAPSHOT_FILE)) return false;
    const raw = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8'));
    if (!raw || !Array.isArray(raw.board?.bull) || !Array.isArray(raw.rows)) return false;
    // An F&O-only snapshot from before the listed-universe expansion must not
    // be served as the board for 2,600+ stocks; wait for the live scan instead.
    const needed = Math.floor(UNIVERSE.length * 0.5);
    if (raw.rows.length < needed) {
      log(`snapshot ignored: ${raw.rows.length} rows for a ${UNIVERSE.length}-stock universe`);
      return false;
    }
    state.ready = true;
    state.warming = false;
    state.version = raw.version || 1;
    state.updatedAt = raw.updatedAt || raw.savedAt;
    state.source = raw.source || 'yahoo';
    state.sessionDate = raw.sessionDate || null;
    state.market = raw.market || null;
    state.sectors = raw.sectors || [];
    state.board = raw.board;
    state.picks = raw.picks || { bull: [], bear: [] };
    state.rowsPublic = raw.rows;
    state.rowsBySymbol = new Map(raw.rows.map(r => [r.symbol, r]));
    state.activeSymbols = raw.rows.map(r => r.symbol + '.NS');
    for (const side of ['bull', 'bear']) {
      for (const row of raw.board[side] || []) {
        if (row.analysis) state.analyses.set(row.symbol, { ...row.analysis, symbol: row.symbol });
      }
    }
    state.progress = { step: 'ready', pct: 100, detail: 'Loaded last snapshot' };
    log(`snapshot restored: ${raw.rows.length} rows, ${raw.board.bull.length}/${raw.board.bear.length} board (${state.updatedAt})`);
    return true;
  } catch (err) {
    log('snapshot load failed: ' + err.message);
    return false;
  }
}

/* ---------------------------------------------------------------- payloads */
function getMarket() {
  const m = marketState();
  return {
    ...(state.market || {}),
    phase: m.state,
    state: m.state,
    label: m.label,
    detail: m.detail,
    ist: m.ist,
    serverDate: m.ymd,
    sessionDate: state.sessionDate,
  };
}

function getStatus() {
  return {
    ready: state.ready,
    warming: state.warming,
    refreshing,
    version: state.version,
    source: state.source,
    updatedAt: state.updatedAt,
    sessionDate: state.sessionDate,
    phase: marketState(),
    quotes: state.activeSymbols.length,
    universe: UNIVERSE.length,
    universeMeta: getUniverseMeta(),
    analyzed: state.analyses.size,
    progress: state.progress,
    provider: provider.stats,
    cache: provider.cacheSize(),
    errors: state.errors,
  };
}

function getBoardPayload() {
  if (!state.ready) {
    return {
      ok: true,
      ready: false,
      warming: true,
      source: state.source,
      progress: state.progress,
      status: getStatus(),
    };
  }
  return {
    ok: true,
    ready: true,
    version: state.version,
    updatedAt: state.updatedAt,
    source: state.source,
    market: getMarket(),
    sectors: state.sectors,
    board: state.board,
    picks: state.picks,
    status: getStatus(),
  };
}

function getUniverse() {
  const rows = [];
  if (state.ready) {
    for (const stock of UNIVERSE) {
      const row = state.rowsBySymbol.get(stock.symbol);
      if (row) {
        rows.push(publicRow(row));
        continue;
      }
      // Every listed company stays searchable even when Yahoo returned no quote.
      const stub = {
        symbol: stock.symbol,
        name: stock.name,
        sector: stock.sector,
        series: stock.series || 'EQ',
        noQuote: true,
        price: null,
        change: null,
        pct: null,
        score: null,
        spark: [],
      };
      if (stock.aliases) stub.aliases = stock.aliases;
      rows.push(stub);
    }
  }
  return {
    ok: true,
    ready: state.ready,
    updatedAt: state.updatedAt,
    source: state.source,
    total: UNIVERSE.length,
    quoted: state.rowsBySymbol.size,
    rows,
  };
}

async function getDetail(rawSymbol) {
  const { symbol, stock } = resolveSymbol(rawSymbol);
  if (!stock) return { ok: false, error: 'Unknown symbol', status: 404 };

  let row = state.rowsBySymbol.get(symbol);
  let chart;
  try {
    if (state.source === 'demo' && demoCharts) chart = demoCharts.get(symbol);
    else chart = await provider.getChart(stock.yahoo, { maxAge: 30 * 1000 });
    if (!chart) throw new Error('No chart data');
  } catch (err) {
    pushError(`${symbol} detail: ${err.message}`);
    return { ok: false, error: 'Chart unavailable: ' + err.message, status: 503 };
  }
  if (!row) {
    // A quote may have failed while the chart is still available.
    const meta = chart.meta || {};
    const price = meta.regularMarketPrice || chart.candles[chart.candles.length - 1].c;
    const prev = meta.previousClose || meta.chartPreviousClose || price;
    const pct = ((price - prev) / prev) * 100;
    row = {
      symbol, name: stock.name, sector: stock.sector,
      side: pct >= 0 ? 'bull' : 'bear', price, pct,
      score: 50, metrics: {}, spark: [],
    };
  }

  const analysis = analyze(chart, row);
  const boardRow = [...state.board.bull, ...state.board.bear].find(r => r.symbol === symbol);
  if (boardRow) {
    analysis.rule = boardRow.rule || null;
    analysis.pick = !!boardRow.pick;
    analysis.pickRank = boardRow.pickRank || null;
    analysis.rank = boardRow.rank;
    analysis.percentile = boardRow.percentile;
    analysis.sectorRank = state.sectors.find(s => s.name === stock.sector)?.rank || null;
  } else {
    analysis.rule = 'LIVE ANALYSIS';
    analysis.pick = false;
  }

  return {
    ok: true,
    symbol,
    name: stock.name,
    sector: stock.sector,
    source: state.source,
    updatedAt: new Date().toISOString(),
    market: getMarket(),
    row: publicRow(row),
    analysis,
    candles: analysis.candles,
    vwap: analysis.vwap,
    rule: analysis.rule,
    rank: analysis.rank || null,
    percentile: analysis.percentile || null,
    pick: analysis.pick,
    daily: !!chart.daily,
    interval: chart.interval || '5m',
    range: chart.range || '1d',
  };
}

/* ------------------------------------------------------------- history / replay */
function findStock(rawSymbol) {
  return resolveSymbol(rawSymbol);
}

/**
 * Five-minute history across sessions, used by the higher-timeframe tabs. The
 * browser aggregates it locally so one request feeds 15m, 30m and 60m views.
 */
async function getHistory(rawSymbol) {
  const { symbol, stock } = findStock(rawSymbol);
  if (!stock) return { ok: false, error: 'Unknown symbol', status: 404 };

  if (state.source === 'demo' && demoCharts) {
    const chart = demoCharts.get(symbol);
    if (!chart) return { ok: false, error: 'History unavailable for this symbol', status: 503 };
    return {
      ok: true,
      symbol,
      source: 'demo',
      interval: '5m',
      sessions: [{ date: chart.sessionDate, candles: chart.candles }],
      bars: chart.candles.length,
      meta: chart.meta || {},
    };
  }

  try {
    const history = await provider.getHistory(stock.yahoo, {
      interval: '5m', range: '5d', maxAge: 2 * 60 * 1000,
    });
    return {
      ok: true,
      symbol,
      source: state.source,
      interval: history.interval,
      sessions: history.sessions,
      bars: history.sessions.reduce((n, s) => n + s.candles.length, 0),
      meta: history.meta || {},
    };
  } catch (err) {
    pushError(`${symbol} history: ${err.message}`);
    return { ok: false, error: 'History unavailable: ' + err.message, status: 503 };
  }
}

/**
 * A single replay frame: the session truncated to the first `bars` candles and
 * re-analyzed with the same order-block engine. The row is neutralised so the
 * completed session's score cannot leak into earlier conviction numbers.
 */
async function getReplayFrame(rawSymbol, rawBars) {
  const { symbol, stock } = findStock(rawSymbol);
  if (!stock) return { ok: false, error: 'Unknown symbol', status: 404 };

  let chart;
  try {
    if (state.source === 'demo' && demoCharts) chart = demoCharts.get(symbol);
    else chart = await provider.getChart(stock.yahoo, { maxAge: 45 * 1000 });
    if (!chart || !Array.isArray(chart.candles) || !chart.candles.length) throw new Error('No chart data');
  } catch (err) {
    pushError(`${symbol} replay: ${err.message}`);
    return { ok: false, error: 'Replay unavailable: ' + err.message, status: 503 };
  }

  const total = chart.candles.length;
  const requested = Number(rawBars);
  const bars = Math.max(3, Math.min(total, Number.isFinite(requested) && requested > 0 ? Math.floor(requested) : total));
  const row = state.rowsBySymbol.get(symbol) || null;
  const neutralRow = row
    ? { ...row, score: 55, metrics: {} }
    : { symbol, name: stock.name, sector: stock.sector, side: 'bull', score: 55, metrics: {} };

  const analysis = analyze({ ...chart, candles: chart.candles.slice(0, bars) }, neutralRow);
  return {
    ok: true,
    symbol,
    source: state.source,
    sessionDate: chart.sessionDate,
    bars,
    total,
    analysis: {
      side: analysis.side,
      metrics: analysis.metrics,
      setup: analysis.setup,
      blocks: analysis.blocks,
      vwap: analysis.vwap,
      candles: analysis.candles,
    },
  };
}

/* ---------------------------------------------------------------- stream */
function subscribe(fn) {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}

function broadcast(event, data) {
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const fn of subscribers) {
    try { fn(payload); } catch (_) { /* a dead browser tab */ }
  }
}

function startStreamHeartbeat() {
  setInterval(() => {
    const payload = `event: ping\ndata: ${JSON.stringify({ t: Date.now(), version: state.version })}\n\n`;
    for (const fn of subscribers) { try { fn(payload); } catch (_) { } }
  }, 25000).unref?.();
}

/* ---------------------------------------------------------------- lifecycle */
async function manualRefresh() {
  const now = Date.now();
  if (now - lastManual < 12000) return { ok: false, error: 'Please wait a few seconds before refreshing again', cooldown: 12000 - (now - lastManual) };
  lastManual = now;
  const r = await refresh({ reason: 'manual' });
  return r;
}

function scheduleNext() {
  clearTimeout(timer);
  const open = marketState().state === 'open';
  const delay = open ? REFRESH_OPEN_MS : REFRESH_CLOSED_MS;
  timer = setTimeout(async () => {
    await refresh({ reason: open ? 'market' : 'closed' });
    scheduleNext();
  }, delay);
  timer.unref?.();
}

function boot() {
  const restored = loadSnapshot();
  startStreamHeartbeat();
  if (restored) {
    setTimeout(() => refresh({ reason: 'startup' }), 1200).unref?.();
  } else {
    refresh({ reason: 'startup' });
  }
  scheduleNext();
}

module.exports = {
  boot, refresh, manualRefresh, getBoardPayload, getUniverse, getDetail,
  getHistory, getReplayFrame, getStatus, subscribe, state, UNIVERSE,
};
