'use strict';

/**
 * Deterministic demo market used when Yahoo is unreachable (and by tests).
 * It is clearly labelled DEMO in the UI; it never pretends to be live data.
 */
const { UNIVERSE } = require('./universe');
const { istParts } = require('./time');

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function latestSessionDate() {
  const p = istParts();
  const d = new Date(Date.UTC(p.year, p.month - 1, p.day));
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function buildDemo() {
  const sessionDate = latestSessionDate();
  const [y, m, d] = sessionDate.split('-').map(Number);
  const startTs = Math.floor(Date.UTC(y, m - 1, d, 3, 45) / 1000); // 09:15 IST
  const sparkMap = new Map();
  const charts = new Map();
  const paths = [];

  for (const stock of UNIVERSE) {
    const rnd = mulberry32(hash(stock.symbol + sessionDate));
    const sectorBias = (hash(stock.sector) % 200 - 100) / 160; // -0.6..0.6
    const r = rnd();
    let kind = 'mildBull';
    if (r < 0.24) kind = 'strongBull';
    else if (r < 0.52) kind = 'mildBull';
    else if (r < 0.70) kind = 'choppy';
    else if (r < 0.90) kind = 'mildBear';
    else kind = 'strongBear';
    if (sectorBias > 0.35 && kind === 'mildBear') kind = 'choppy';
    if (sectorBias < -0.35 && kind === 'mildBull') kind = 'choppy';

    const prevClose = 40 + rnd() * 4200;
    const gapPct = (rnd() - 0.5) * 0.7 + (kind === 'strongBull' ? 0.25 : kind === 'strongBear' ? -0.25 : 0);
    const open = prevClose * (1 + gapPct / 100);
    const totalPct = {
      strongBull: 1.8 + rnd() * 3.0,
      mildBull: 0.35 + rnd() * 1.35,
      choppy: (rnd() - 0.5) * 0.55,
      mildBear: -(0.35 + rnd() * 1.35),
      strongBear: -(1.8 + rnd() * 3.2),
    }[kind];
    const volPct = 0.0012 + rnd() * 0.0022;
    const bars = 75;
    const candles = [];
    let price = open;
    let baseVol = 200000 + rnd() * 9000000;

    for (let i = 0; i < bars; i++) {
      const t = startTs + i * 300;
      const progress = i / (bars - 1);
      const drift = Math.log(1 + totalPct / 100) / bars;
      const wave = Math.sin(progress * Math.PI * (2 + rnd() * 0.01)) * volPct * (kind === 'choppy' ? 1.8 : 0.55);
      const noise = (rnd() - 0.5) * volPct * 2;
      const o = price;
      const c = Math.max(1, o * Math.exp(drift + noise + wave * 0.35));
      const spike = kind === 'choppy' ? 0.7 : 0.45;
      const h = Math.max(o, c) * (1 + rnd() * volPct * spike);
      const l = Math.min(o, c) * (1 - rnd() * volPct * spike);
      const v = Math.round(baseVol * (0.55 + rnd() * 0.9) * (i < 4 ? 1.8 : 1));
      candles.push({ t, o: +o.toFixed(2), h: +h.toFixed(2), l: +l.toFixed(2), c: +c.toFixed(2), v });
      price = c;
    }

    const last = candles[bars - 1];
    const high = Math.max(...candles.map(c => c.h));
    const low = Math.min(...candles.map(c => c.l));
    const meta = {
      currency: 'INR',
      symbol: stock.yahoo,
      exchangeName: 'NSI',
      fullExchangeName: 'NSE',
      instrumentType: 'EQUITY',
      regularMarketPrice: last.c,
      regularMarketDayHigh: high,
      regularMarketDayLow: low,
      regularMarketVolume: candles.reduce((s, c) => s + c.v, 0),
      previousClose: +prevClose.toFixed(2),
      chartPreviousClose: +prevClose.toFixed(2),
      regularMarketChangePercent: +(((last.c - prevClose) / prevClose) * 100).toFixed(3),
      regularMarketTime: last.t,
      currentTradingPeriod: { regular: { start: startTs, end: startTs + 375 * 60 } },
      shortName: stock.name,
      demo: true,
    };
    sparkMap.set(stock.yahoo, {
      symbol: stock.yahoo,
      meta,
      series: candles.map(c => ({ t: c.t, c: c.c })),
    });
    charts.set(stock.symbol, { meta, candles, sessionDate, range: 'demo', demo: true });
    paths.push({ sector: stock.sector, prevClose, closes: candles.map(c => c.c) });
  }

  addIndexSparks(sparkMap, paths, startTs, 75);
  return { sparkMap, charts, sessionDate, source: 'demo' };
}

/**
 * Synthetic index context for the demo fallback. Equally weighted universe and
 * bank paths keep NIFTY, BANKNIFTY and VIX coherent with the demo tape.
 */
function addIndexSparks(sparkMap, paths, startTs, bars) {
  if (!paths.length) return;
  const meanRatio = (list, i) => {
    let sum = 0;
    for (const p of list) sum += p.closes[i] / p.prevClose;
    return sum / list.length;
  };
  const indexSeries = (base, list) => {
    const out = [];
    for (let i = 0; i < bars; i++) {
      const wave = Math.sin(i / 11) * 0.0008 + (i / bars) * 0.0006;
      out.push(+(base * (meanRatio(list, i) + wave)).toFixed(2));
    }
    return out;
  };
  const bankPaths = paths.filter(p => p.sector === 'BANK' || p.sector === 'PSU BANK');
  const banks = bankPaths.length ? bankPaths : paths;

  const niftyCloses = indexSeries(24250, paths);
  const bankCloses = indexSeries(52400, banks);

  const vixCloses = [];
  for (let i = 0; i < bars; i++) {
    let mean = 0;
    for (const p of paths) mean += p.closes[i] / p.prevClose;
    mean /= paths.length;
    let variance = 0;
    for (const p of paths) {
      const d = p.closes[i] / p.prevClose - mean;
      variance += d * d;
    }
    const dispersion = Math.sqrt(variance / paths.length) * 100;
    const value = 12.6 + dispersion * 2.4 + Math.sin(i / 14) * 0.7 + (i / bars) * 0.4;
    vixCloses.push(+value.toFixed(2));
  }

  const push = (yahoo, name, closes, prevClose) => {
    const last = closes[closes.length - 1];
    const meta = {
      currency: 'INR',
      symbol: yahoo,
      exchangeName: 'NSI',
      fullExchangeName: 'NSE',
      instrumentType: 'INDEX',
      regularMarketPrice: last,
      regularMarketDayHigh: Math.max(...closes),
      regularMarketDayLow: Math.min(...closes),
      previousClose: prevClose,
      chartPreviousClose: prevClose,
      regularMarketChangePercent: +(((last - prevClose) / prevClose) * 100).toFixed(3),
      regularMarketTime: startTs + (bars - 1) * 300,
      currentTradingPeriod: { regular: { start: startTs, end: startTs + 375 * 60 } },
      shortName: name,
      demo: true,
    };
    sparkMap.set(yahoo, {
      symbol: yahoo,
      meta,
      series: closes.map((c, i) => ({ t: startTs + i * 300, c })),
    });
  };

  push('^NSEI', 'NIFTY 50', niftyCloses, 24250);
  push('^NSEBANK', 'BANKNIFTY', bankCloses, 52400);
  push('^INDIAVIX', 'INDIA VIX', vixCloses, 13.4);
}

module.exports = { buildDemo, hash, mulberry32 };
