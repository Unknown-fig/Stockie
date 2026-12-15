'use strict';

/**
 * Yahoo Finance public chart/spark endpoints.
 *
 * No API key, no cookie, no crumb. The provider is deliberately defensive:
 * every call has a timeout, a small retry budget, a global concurrency cap and
 * an inflight/cache map so dozens of browser tabs still produce one upstream
 * request. When Yahoo fails, callers keep serving the last good snapshot.
 */

const { istDateKey } = require('./time');

const BASE = 'https://query1.finance.yahoo.com';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
const SPARK_BATCH = 20;
const MAX_CONCURRENCY = 4;
// Intraday first (latest session), then a daily-candle fallback for listed names
// that are too illiquid for Yahoo's 5-minute endpoint to return anything.
const CHART_ATTEMPTS = Object.freeze([
  { range: '1d', interval: '5m' },
  { range: '5d', interval: '5m' },
  { range: '1mo', interval: '1d', daily: true },
]);

const stats = {
  requests: 0,
  failures: 0,
  sparkCalls: 0,
  chartCalls: 0,
  lastError: null,
  lastQuoteAt: null,
  lastChartAt: null,
};

/* ---------------------------------------------------------------- queue */
let active = 0;
const waiting = [];
function schedule(fn) {
  return new Promise((resolve, reject) => {
    const run = () => {
      active++;
      Promise.resolve()
        .then(fn)
        .then(resolve, reject)
        .finally(() => {
          active--;
          const next = waiting.shift();
          if (next) next();
        });
    };
    if (active < MAX_CONCURRENCY) run();
    else waiting.push(run);
  });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function requestJson(url, attempt = 0, maxAttempts = 3) {
  stats.requests++;
  try {
    const res = await schedule(() => fetch(url, {
      headers: {
        'User-Agent': UA,
        'Accept': 'application/json,text/plain,*/*',
        'Accept-Language': 'en-IN,en;q=0.9',
      },
      signal: AbortSignal.timeout(16000),
    }));
    if (res.status === 429 || res.status === 503) {
      throw Object.assign(new Error('rate limited (' + res.status + ')'), { retry: true, status: res.status });
    }
    if (!res.ok) throw Object.assign(new Error('HTTP ' + res.status), { status: res.status });
    return await res.json();
  } catch (err) {
    // Yahoo sometimes answers a throttled chart request with 404. Back off and retry
    // rather than declaring a perfectly good symbol unavailable.
    const isChart = url.includes('/finance/chart/');
    const retryable = err.retry || err.name === 'TimeoutError' || err.name === 'AbortError'
      || !err.status || err.status >= 500 || (isChart && err.status === 404);
    if (attempt < maxAttempts - 1 && retryable) {
      await sleep(700 + attempt * 1100 + Math.floor(Math.random() * 450));
      return requestJson(url, attempt + 1, maxAttempts);
    }
    stats.failures++;
    stats.lastError = err.message || String(err);
    throw err;
  }
}

/* ---------------------------------------------------------------- spark */
function readSpark(item) {
  const response = item && item.response && item.response[0];
  if (!response) return null;
  const meta = response.meta || {};
  const ts = Array.isArray(response.timestamp) ? response.timestamp : [];
  const quote = response.indicators && response.indicators.quote && response.indicators.quote[0];
  const closes = quote && Array.isArray(quote.close) ? quote.close : [];
  const series = [];
  const n = Math.min(ts.length, closes.length);
  for (let i = 0; i < n; i++) {
    const c = closes[i];
    if (c == null || !isFinite(c)) continue;
    series.push({ t: ts[i], c });
  }
  if (!series.length) return null;
  return { symbol: item.symbol, meta, series };
}

/**
 * Fetch close-only intraday series for a list of Yahoo symbols.
 * Returns Map<YahooSymbol, {symbol, meta, series}>
 */
async function fetchSparks(yahooSymbols) {
  const unique = [...new Set(yahooSymbols)];
  const chunks = [];
  for (let i = 0; i < unique.length; i += SPARK_BATCH) chunks.push(unique.slice(i, i + SPARK_BATCH));
  const out = new Map();
  stats.sparkCalls++;

  const workers = Math.min(4, chunks.length);
  let cursor = 0;
  async function worker() {
    while (cursor < chunks.length) {
      const chunk = chunks[cursor++];
      const url = `${BASE}/v7/finance/spark?symbols=${chunk.map(encodeURIComponent).join(',')}&range=1d&interval=5m`;
      try {
        const json = await requestJson(url);
        const results = (json.spark && json.spark.result) || [];
        for (const item of results) {
          const parsed = readSpark(item);
          if (parsed) out.set(parsed.symbol, parsed);
        }
      } catch (err) {
        // A single failed batch must not abort the board.
        stats.lastError = err.message;
      }
    }
  }
  await Promise.all(Array.from({ length: workers }, worker));
  if (out.size) stats.lastQuoteAt = new Date().toISOString();
  return out;
}

/* ---------------------------------------------------------------- chart */
const chartCache = new Map();      // yahooSymbol -> { at, data }
const chartInflight = new Map();
const CHART_TTL = 45 * 1000;

const historyCache = new Map();    // symbol:interval:range -> { at, data }
const historyInflight = new Map();
const HISTORY_TTL = 4 * 60 * 1000;

function parseResult(json) {
  const result = json && json.chart && json.chart.result && json.chart.result[0];
  if (!result || !Array.isArray(result.timestamp)) return null;
  const quote = result.indicators && result.indicators.quote && result.indicators.quote[0];
  if (!quote) return null;
  const candles = [];
  const { timestamp } = result;
  for (let i = 0; i < timestamp.length; i++) {
    const o = quote.open && quote.open[i];
    const h = quote.high && quote.high[i];
    const l = quote.low && quote.low[i];
    const c = quote.close && quote.close[i];
    const v = quote.volume && quote.volume[i];
    if (o == null || h == null || l == null || c == null) continue;
    candles.push({ t: timestamp[i], o, h, l, c, v: v || 0 });
  }
  if (!candles.length) return null;
  return { meta: result.meta || {}, candles };
}

function groupSessions(candles) {
  const groups = new Map();
  for (const candle of candles) {
    const key = istDateKey(candle.t);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(candle);
  }
  return [...groups.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, list]) => ({ date, candles: list }));
}

/**
 * Convert a Yahoo chart response into the chart shape the engine uses.
 * Intraday keeps only the last session's candles. The daily fallback keeps
 * every daily candle in the range and flags the chart so the UI can label it.
 */
function parseChart(json, { daily = false } = {}) {
  const parsed = parseResult(json);
  if (!parsed) return null;
  if (daily) {
    const lastCandle = parsed.candles[parsed.candles.length - 1];
    return {
      meta: parsed.meta,
      candles: parsed.candles,
      sessionDate: istDateKey(lastCandle.t),
      daily: true,
    };
  }
  const sessions = groupSessions(parsed.candles);
  if (!sessions.length) return null;
  const last = sessions[sessions.length - 1];
  return { meta: parsed.meta, candles: last.candles, sessionDate: last.date, daily: false };
}

function chartUrl(yahooSymbol, attempt) {
  return `${BASE}/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=${attempt.interval}&range=${attempt.range}&includePrePost=false&events=div%2Csplits`;
}

async function getChart(yahooSymbol, opts = {}) {
  if (!yahooSymbol || typeof yahooSymbol !== 'string') throw new Error('chart: missing Yahoo symbol');
  const maxAge = opts.maxAge != null ? opts.maxAge : CHART_TTL;
  const cached = chartCache.get(yahooSymbol);
  if (!opts.force && cached && Date.now() - cached.at < maxAge) return cached.data;
  if (chartInflight.has(yahooSymbol)) return chartInflight.get(yahooSymbol);

  const job = (async () => {
    let lastErr;
    for (const attempt of CHART_ATTEMPTS) {
      const url = chartUrl(yahooSymbol, attempt);
      try {
        stats.chartCalls++;
        const json = await requestJson(url);
        const parsed = parseChart(json, { daily: !!attempt.daily });
        if (parsed && parsed.candles.length >= 2) {
          const daily = !!attempt.daily;
          const data = {
            ...parsed,
            range: attempt.range,
            interval: attempt.interval,
            daily,
            fetchedAt: Date.now(),
          };
          chartCache.set(yahooSymbol, { at: Date.now(), data });
          stats.lastChartAt = new Date().toISOString();
          return data;
        }
        lastErr = new Error('empty chart');
      } catch (err) {
        lastErr = err;
      }
    }
    // Serve a stale copy before failing: a zone from ten minutes ago beats an empty modal.
    if (cached) return cached.data;
    throw lastErr || new Error('chart unavailable');
  })().finally(() => chartInflight.delete(yahooSymbol));

  chartInflight.set(yahooSymbol, job);
  return job;
}

/**
 * Multi-session intraday history. Unlike getChart(), this keeps every trading
 * day in the requested range. Used by the signal ledger to grade a plan against
 * the sessions that printed after it was published.
 */
async function getHistory(yahooSymbol, opts = {}) {
  if (!yahooSymbol || typeof yahooSymbol !== 'string') throw new Error('history: missing Yahoo symbol');
  const interval = opts.interval || '5m';
  const range = opts.range || '1mo';
  const maxAge = opts.maxAge != null ? opts.maxAge : HISTORY_TTL;
  const key = `${yahooSymbol}:${interval}:${range}`;
  const cached = historyCache.get(key);
  if (!opts.force && cached && Date.now() - cached.at < maxAge) return cached.data;
  if (historyInflight.has(key)) return historyInflight.get(key);

  const job = (async () => {
    const url = `${BASE}/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=${interval}&range=${range}&includePrePost=false&events=div%2Csplits`;
    stats.chartCalls++;
    const json = await requestJson(url);
    const parsed = parseResult(json);
    if (!parsed) throw new Error('empty history');
    const data = {
      meta: parsed.meta,
      sessions: groupSessions(parsed.candles),
      interval,
      range,
      fetchedAt: Date.now(),
    };
    historyCache.set(key, { at: Date.now(), data });
    stats.lastChartAt = new Date().toISOString();
    return data;
  })().finally(() => historyInflight.delete(key));

  historyInflight.set(key, job);
  return job;
}

function cacheSize() {
  return { charts: chartCache.size, history: historyCache.size };
}

module.exports = {
  fetchSparks, getChart, getHistory, stats, cacheSize,
  SPARK_BATCH, CHART_ATTEMPTS, parseChart, chartUrl,
};
