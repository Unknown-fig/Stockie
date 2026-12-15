'use strict';

const {
  clamp, avg, median, pathEfficiency, percentileRank, r2,
} = require('./indicators');
const { istTimeLabel } = require('./time');

const SCORE_WEIGHTS = [
  { key: 'magnitude', label: 'Move magnitude', weight: 0.30 },
  { key: 'efficiency', label: 'Path efficiency', weight: 0.24 },
  { key: 'closeLocation', label: 'Close location', weight: 0.18 },
  { key: 'consistency', label: 'Bar consistency', weight: 0.10 },
  { key: 'thrust', label: 'Recent thrust', weight: 0.09 },
  { key: 'meanAlignment', label: 'Mean alignment', weight: 0.05 },
  { key: 'sessionMove', label: 'Session follow-through', weight: 0.04 },
];

const INDEX_DEFS = [
  { key: 'nifty', label: 'NIFTY 50', yahoo: '^NSEI' },
  { key: 'banknifty', label: 'BANKNIFTY', yahoo: '^NSEBANK' },
  { key: 'vix', label: 'INDIA VIX', yahoo: '^INDIAVIX' },
];
const INDEX_SYMBOLS = INDEX_DEFS.map(def => def.yahoo);

/**
 * The board score.
 *
 * One number per stock, per side, answering a single question: is today's move
 * clean and one-directional, or is it noise? A stock that ran up and gave it
 * all back is not strong, however large its range was. Choppy names score zero
 * and fall off the board.
 *
 * Inputs come from the free 5-minute close series plus the session meta:
 * change, close location in the day's range, path efficiency, bar-to-bar
 * consistency, recent momentum and VWAP-proxy alignment.
 */
function scoreStock({ pct, open, price, high, low, closes, volume, prevClose }) {
  const absPct = Math.abs(pct);
  const side = pct >= 0 ? 'bull' : 'bear';
  const first = open || closes[0];
  const max = Math.max(...closes, high);
  const min = Math.min(...closes, low);
  const span = Math.max(max - min, price * 0.0005);
  const sessionMovePct = first ? ((price - first) / first) * 100 : 0;

  const eff = pathEfficiency(closes);
  const rangePos = clamp((price - low) / Math.max(high - low, price * 0.0005), 0, 1);
  const closeNearExtreme = side === 'bull' ? rangePos : 1 - rangePos;
  const giveBack = side === 'bull' ? (max - price) / span : (price - min) / span;
  const mean = avg(closes);
  const meanAligned = side === 'bull' ? price > mean : price < mean;

  let up = 0;
  let down = 0;
  for (let i = 1; i < closes.length; i++) {
    if (closes[i] > closes[i - 1]) up++;
    else if (closes[i] < closes[i - 1]) down++;
  }
  const ratio = side === 'bull' ? up / Math.max(1, up + down) : down / Math.max(1, up + down);

  const recent = closes.length > 7 ? ((price / closes[closes.length - 7]) - 1) * 100 : sessionMovePct;
  const recentAligned = side === 'bull' ? recent > 0 : recent < 0;

  const magScore = clamp(absPct / 3.2, 0, 1);
  const effScore = clamp((eff - 0.08) / 0.4, 0, 1);
  const closeScore = clamp((closeNearExtreme - 0.18) / 0.82, 0, 1);
  const consScore = clamp((ratio - 0.38) / 0.48, 0, 1);
  const recentScore = recentAligned ? clamp(Math.abs(recent) / 0.9, 0, 1) : 0;
  const meanScore = meanAligned ? 1 : 0;
  const sessionScore = clamp(Math.abs(sessionMovePct) / 2.4, 0, 1);

  let score = 100 * (
    0.30 * magScore +
    0.24 * effScore +
    0.18 * closeScore +
    0.10 * consScore +
    0.09 * recentScore +
    0.05 * meanScore +
    0.04 * sessionScore
  );

  const baseScore = score;
  const penaltyFactor = clamp(giveBack, 0, 0.85) * 0.55;

  // Fade penalty: a strong open that gave back most of the range is a trap, not strength.
  score *= 1 - penaltyFactor;

  const pathPct = closes.length > 1
    ? closes.reduce((s, c, i) => (i ? s + Math.abs(c - closes[i - 1]) : s), 0) / price * 100
    : 0;

  const choppyReasons = [];
  if (absPct < 0.12) choppyReasons.push(`move under 0.12% (${absPct.toFixed(2)}%)`);
  if (eff < 0.10) choppyReasons.push(`path efficiency ${r2(eff * 100)}%`);
  if (closeNearExtreme < 0.24) choppyReasons.push(`closed away from the extreme (${r2(closeNearExtreme * 100)}%)`);
  if (giveBack > 0.64) choppyReasons.push(`gave back ${r2(giveBack * 100)}% of the range`);
  if (pathPct < 0.06) choppyReasons.push(`travel under 0.06% (${r2(pathPct)}%)`);

  const choppy = choppyReasons.length > 0;
  if (choppy) score = 0;

  const rawScores = {
    magnitude: magScore,
    efficiency: effScore,
    closeLocation: closeScore,
    consistency: consScore,
    thrust: recentScore,
    meanAlignment: meanScore,
    sessionMove: sessionScore,
  };
  const scoreDetails = {
    magnitude: `${absPct.toFixed(2)}% absolute session move`,
    efficiency: `${r2(eff * 100)}% of price travel was net direction`,
    closeLocation: side === 'bull'
      ? `closed at ${r2(rangePos * 100)}% of the day's range`
      : `closed ${r2((1 - rangePos) * 100)}% down from the high`,
    consistency: `${r2(ratio * 100)}% of bars moved with the ${side}`,
    thrust: recentAligned ? `${r2(Math.abs(recent))}% over the last seven bars` : 'last seven bars opposed the side',
    meanAlignment: meanAligned ? `price ${side === 'bull' ? 'above' : 'below'} the session mean` : 'price on the wrong side of the session mean',
    sessionMove: `${r2(sessionMovePct)}% from the session open`,
  };
  const components = SCORE_WEIGHTS.map(w => ({
    key: w.key,
    label: w.label,
    weight: r2(w.weight * 100),
    raw: r2(rawScores[w.key] * 100),
    points: r2(w.weight * rawScores[w.key] * 100),
    detail: scoreDetails[w.key],
  }));

  const gapPct = prevClose ? ((first - prevClose) / prevClose) * 100 : 0;
  const eventRisk = absPct >= 8 || gapPct <= -6;

  return {
    side,
    score: Math.round(clamp(score, 0, 100)),
    choppy,
    eventRisk,
    explain: {
      base: r2(baseScore),
      final: Math.round(clamp(score, 0, 100)),
      penaltyPct: r2(penaltyFactor * 100),
      penaltyPoints: r2(baseScore * penaltyFactor),
      giveBackPct: r2(giveBack * 100),
      components,
      choppy,
      choppyReasons,
    },
    metrics: {
      efficiency: r2(eff * 100),
      rangePos: r2(rangePos * 100),
      giveBack: r2(giveBack * 100),
      consistency: r2(ratio * 100),
      recentPct: r2(recent),
      gapPct: r2(gapPct),
      sessionPct: r2(sessionMovePct),
      meanAligned,
      pathPct: r2(pathPct),
    },
  };
}

/** Downsample an array to n points while keeping the first and last. */
function sample(arr, n = 48) {
  if (!arr || arr.length <= n) return arr || [];
  const out = [];
  const step = (arr.length - 1) / (n - 1);
  for (let i = 0; i < n; i++) out.push(arr[Math.round(i * step)]);
  return out;
}

function buildRows(sparkMap, universe) {
  const rows = [];
  for (const stock of universe) {
    const spark = sparkMap.get(stock.yahoo);
    if (!spark || !spark.meta || !spark.series || spark.series.length < 2) continue;
    const meta = spark.meta;
    const price = Number(meta.regularMarketPrice);
    if (!isFinite(price) || price <= 0) continue;
    const prevClose = Number(meta.previousClose || meta.chartPreviousClose) || null;
    const closes = spark.series.map(x => x.c);
    const open = closes[0];
    const calcPct = prevClose ? ((price - prevClose) / prevClose) * 100 : 0;
    const pct = Number.isFinite(meta.regularMarketChangePercent) ? Number(meta.regularMarketChangePercent) : calcPct;
    const high = Number(meta.regularMarketDayHigh) || Math.max(...closes);
    const low = Number(meta.regularMarketDayLow) || Math.min(...closes);
    const volume = Number(meta.regularMarketVolume) || 0;

    const scored = scoreStock({ pct, open, price, high, low, closes, volume, prevClose });
    const change = prevClose ? price - prevClose : 0;

    rows.push({
      symbol: stock.symbol,
      name: stock.name,
      sector: stock.sector,
      ...(stock.aliases ? { aliases: stock.aliases } : {}),
      series: stock.series || 'EQ',
      yahoo: stock.yahoo,
      side: scored.side,
      price: r2(price),
      change: r2(change),
      pct: r2(pct),
      open: r2(open),
      prevClose: prevClose ? r2(prevClose) : null,
      dayHigh: r2(high),
      dayLow: r2(low),
      volume,
      turnoverCr: r2(volume * price / 1e7),
      score: scored.score,
      choppy: scored.choppy,
      eventRisk: scored.eventRisk,
      explain: scored.explain,
      metrics: scored.metrics,
      spark: sample(closes, 52).map(r2),
      _closes: closes,
      _series: spark.series,
      _meta: meta,
    });
  }
  return rows;
}

/** Attach ranks + percentile and slice the two 20-stock boards. */
function buildBoard(rows) {
  const pcts = rows.map(r => r.pct).sort((a, b) => a - b);
  for (const row of rows) {
    row.percentile = Math.round(percentileRank(pcts, row.pct) * 10) / 10;
  }

  const sortFn = (a, b) => (b.score - a.score) || (Math.abs(b.pct) - Math.abs(a.pct));
  const bullAll = rows.filter(r => r.side === 'bull').sort(sortFn);
  const bearAll = rows.filter(r => r.side === 'bear').sort(sortFn);

  const pickBoard = all => {
    const scored = all.filter(r => r.score > 0);
    return (scored.length >= 5 ? scored : all).slice(0, 20);
  };

  const bull = pickBoard(bullAll);
  const bear = pickBoard(bearAll);
  bull.forEach((r, i) => { r.rank = i + 1; });
  bear.forEach((r, i) => { r.rank = i + 1; });

  return { bull, bear, bullAll, bearAll };
}

function buildSectors(rows) {
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.sector)) map.set(row.sector, []);
    map.get(row.sector).push(row);
  }
  const sectors = [];
  for (const [name, list] of map) {
    const avgPct = avg(list.map(r => r.pct));
    const bull = list.filter(r => r.pct > 0).length;
    const bear = list.filter(r => r.pct < 0).length;
    sectors.push({
      name,
      avg: r2(avgPct),
      bull,
      bear,
      total: list.length,
      breadth: Math.round((bull / list.length) * 100),
      cells: list.slice().sort((a, b) => b.pct - a.pct).map(r => ({
        symbol: r.symbol, name: r.name, pct: r.pct,
      })),
    });
  }
  sectors.sort((a, b) => b.avg - a.avg);
  sectors.forEach((s, i) => { s.rank = i + 1; });
  return sectors;
}

function buildFlow(sparkMap, universe) {
  const ref = universe
    .map(s => sparkMap.get(s.yahoo))
    .filter(s => s && s.series && s.series.length)
    .sort((a, b) => b.series.length - a.series.length)[0];
  if (!ref) return [];

  const stocks = [];
  for (const stock of universe) {
    const spark = sparkMap.get(stock.yahoo);
    if (!spark || !spark.series || spark.series.length < 2) continue;
    const meta = spark.meta || {};
    const prevClose = Number(meta.previousClose || meta.chartPreviousClose) || null;
    stocks.push({
      series: spark.series,
      open: spark.series[0].c,
      prevClose,
      sameShape: spark.series.length === ref.series.length,
      byTime: null,
    });
  }

  const points = [];
  for (let i = 0; i < ref.series.length; i++) {
    const t = ref.series[i].t;
    let bull = 0;
    let bear = 0;
    let sum = 0;
    let counted = 0;
    for (const stock of stocks) {
      let close;
      if (stock.sameShape) close = stock.series[i] && stock.series[i].c;
      else {
        if (!stock.byTime) stock.byTime = new Map(stock.series.map(x => [x.t, x.c]));
        // latest observation at or before t
        for (let j = stock.series.length - 1; j >= 0; j--) {
          if (stock.series[j].t <= t) { close = stock.series[j].c; break; }
        }
      }
      if (close == null) continue;
      if (close > stock.open) bull++;
      else if (close < stock.open) bear++;
      const base = stock.prevClose || stock.open;
      if (base) { sum += ((close - base) / base) * 100; counted++; }
    }
    if (bull + bear === 0) continue;
    points.push({
      t,
      label: istTimeLabel(t),
      bull,
      bear,
      avgPct: r2(counted ? sum / counted : 0),
    });
  }
  return sample(points, 48);
}

/** Volatility regime for India VIX. Thresholds are deliberately plain. */
function vixRegime(value) {
  if (!Number.isFinite(value)) return null;
  if (value < 12) return { label: 'calm', tone: 'calm', note: 'complacent tape' };
  if (value < 18) return { label: 'normal', tone: 'normal', note: 'orderly tape' };
  if (value < 25) return { label: 'elevated', tone: 'warn', note: 'wider swings' };
  return { label: 'fear', tone: 'fear', note: 'stress' };
}

/**
 * Index context from the same spark map as the board. NIFTY 50 is the benchmark
 * for relative strength; BANKNIFTY shows whether the move is broad and INDIA
 * VIX describes the volatility regime.
 */
function buildContext(sparkMap) {
  if (!sparkMap) return null;
  const indexes = [];
  for (const def of INDEX_DEFS) {
    const spark = sparkMap.get(def.yahoo);
    const series = spark && Array.isArray(spark.series) ? spark.series.filter(s => Number.isFinite(s.c)) : [];
    if (!series.length) {
      indexes.push({ key: def.key, label: def.label, missing: true });
      continue;
    }
    const meta = spark.meta || {};
    const closes = series.map(s => s.c);
    const last = Number.isFinite(Number(meta.regularMarketPrice))
      ? Number(meta.regularMarketPrice)
      : closes[closes.length - 1];
    const prev = Number(meta.previousClose || meta.chartPreviousClose);
    const reportedPct = Number(meta.regularMarketChangePercent);
    const pct = Number.isFinite(reportedPct)
      ? reportedPct
      : (Number.isFinite(prev) && prev ? ((last - prev) / prev) * 100 : 0);
    const item = {
      key: def.key,
      label: def.label,
      price: r2(last),
      pct: r2(pct),
      change: Number.isFinite(prev) ? r2(last - prev) : null,
      dayHigh: r2(Number(meta.regularMarketDayHigh) || Math.max(...closes)),
      dayLow: r2(Number(meta.regularMarketDayLow) || Math.min(...closes)),
      spark: sample(closes, 36).map(r2),
      asOf: meta.regularMarketTime || null,
    };
    if (def.key === 'vix') item.regime = vixRegime(last);
    if (def.key === 'nifty') item.series = series.map(s => ({ t: s.t, c: r2(s.c) }));
    indexes.push(item);
  }
  const bench = indexes.find(i => i.key === 'nifty');
  if (!bench || bench.missing || !Number.isFinite(bench.price)) return null;
  return {
    benchmark: { key: 'nifty', label: 'NIFTY 50', price: bench.price, pct: bench.pct },
    indexes,
    updatedAt: new Date().toISOString(),
  };
}

function buildMarket(rows, sectors, flow) {
  const bull = rows.filter(r => r.pct > 0).length;
  const bear = rows.filter(r => r.pct < 0).length;
  const flat = rows.length - bull - bear;
  const avgPct = r2(avg(rows.map(r => r.pct)));
  const participation = r2((rows.filter(r => Math.abs(r.pct) >= 1).length / Math.max(1, rows.length)) * 100);
  const leading = sectors[0] || null;
  const lagging = sectors[sectors.length - 1] || null;

  const dots = rows.slice().sort((a, b) => b.pct - a.pct).map(r => ({
    symbol: r.symbol, name: r.name, sector: r.sector, pct: r.pct, rs: r.rs,
    score: r.score, side: r.side, pick: false, eventRisk: r.eventRisk,
  }));

  return {
    total: rows.length,
    bullCount: bull,
    bearCount: bear,
    flatCount: flat,
    avgPct,
    breadthPct: Math.round((bull / Math.max(1, bull + bear)) * 100),
    participation,
    medianPct: r2(median(rows.map(r => r.pct))),
    leading: leading ? { sector: leading.name, avg: leading.avg } : null,
    lagging: lagging ? { sector: lagging.name, avg: lagging.avg } : null,
    dots,
    flow,
    strongest: rows.slice().sort((a, b) => b.score - a.score).slice(0, 6).map(r => r.symbol),
  };
}

module.exports = {
  scoreStock, buildRows, buildBoard, buildSectors, buildFlow, buildMarket, buildContext,
  sample, SCORE_WEIGHTS, INDEX_DEFS, INDEX_SYMBOLS, vixRegime,
};
