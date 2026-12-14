'use strict';

function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

function sum(arr) { let s = 0; for (const v of arr) s += v; return s; }
function avg(arr) { return arr.length ? sum(arr) / arr.length : 0; }
function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
function stdev(arr) {
  if (arr.length < 2) return 0;
  const m = avg(arr);
  return Math.sqrt(avg(arr.map(v => (v - m) ** 2)));
}

/** Cumulative intraday VWAP, one value per candle. */
function vwapSeries(candles) {
  let pv = 0;
  let vol = 0;
  return candles.map(c => {
    const tp = (c.h + c.l + c.c) / 3;
    const v = Math.max(0, c.v || 0);
    pv += tp * v;
    vol += v;
    return vol > 0 ? pv / vol : c.c;
  });
}

/** Wilder-style ATR, one value per candle (null until enough data). */
function atrSeries(candles, period = 14) {
  const out = new Array(candles.length).fill(null);
  if (candles.length < 2) return out;
  const trs = [];
  for (let i = 0; i < candles.length; i++) {
    const c = candles[i];
    if (i === 0) { trs.push(c.h - c.l); continue; }
    const p = candles[i - 1].c;
    trs.push(Math.max(c.h - c.l, Math.abs(c.h - p), Math.abs(c.l - p)));
  }
  let atr = avg(trs.slice(0, Math.min(period, trs.length)));
  out[Math.min(period, trs.length) - 1] = atr;
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
    out[i] = atr;
  }
  const last = [...out].reverse().find(v => v != null) || avg(trs) || 0;
  return out.map(v => (v == null ? last : v));
}

/** Fractal swing points; confirmed `wing` bars to the right. */
function findSwings(candles, wing = 2) {
  const swings = [];
  for (let i = wing; i < candles.length - wing; i++) {
    const h = candles[i].h;
    const l = candles[i].l;
    let isHigh = true;
    let isLow = true;
    for (let j = i - wing; j <= i + wing; j++) {
      if (j === i) continue;
      if (candles[j].h >= h) isHigh = false;
      if (candles[j].l <= l) isLow = false;
      if (!isHigh && !isLow) break;
    }
    if (isHigh) swings.push({ i, price: h, type: 'high' });
    if (isLow) swings.push({ i, price: l, type: 'low' });
  }
  return swings;
}

/** |net displacement| / total path length. 0 = pure noise, 1 = straight line. */
function pathEfficiency(closes) {
  if (closes.length < 2) return 0;
  let path = 0;
  for (let i = 1; i < closes.length; i++) path += Math.abs(closes[i] - closes[i - 1]);
  if (path <= 1e-9) return 0;
  return Math.abs(closes[closes.length - 1] - closes[0]) / path;
}

/** Percentile rank (0-100) of `value` inside an ascending sorted array. */
function percentileRank(sorted, value) {
  if (!sorted.length) return 50;
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (sorted[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  const below = lo;
  let equal = 0;
  for (let i = lo; i < sorted.length && sorted[i] === value; i++) equal++;
  return ((below + equal * 0.5) / sorted.length) * 100;
}

/** A sensible round-number step for Indian equity prices. */
function roundStep(price) {
  if (price < 50) return 1;
  if (price < 200) return 2;
  if (price < 500) return 5;
  if (price < 1500) return 10;
  if (price < 3000) return 25;
  if (price < 8000) return 50;
  return 100;
}

function r2(v) { return Math.round(v * 100) / 100; }

function dedupeLevels(levels, tolerance = 0.0012) {
  const out = [];
  for (const level of levels.sort((a, b) => a.price - b.price)) {
    const near = out.find(x => Math.abs(x.price - level.price) / Math.max(1, level.price) < tolerance);
    if (near) {
      if (level.kind === 'target' && near.kind !== 'target') Object.assign(near, level);
      continue;
    }
    out.push(level);
  }
  return out;
}

module.exports = {
  clamp, sum, avg, median, stdev,
  vwapSeries, atrSeries, findSwings, pathEfficiency, percentileRank,
  roundStep, r2, dedupeLevels,
};
