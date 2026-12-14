'use strict';

const {
  clamp, avg, atrSeries, vwapSeries, findSwings, roundStep, r2,
} = require('./indicators');
const { istTimeLabel, istDateKey } = require('./time');
const { detectSweeps, summarizeSweeps } = require('./sweeps');

/**
 * Order-block engine.
 *
 * A block is the last opposite candle before a displacement that broke
 * structure - an earlier swing, or the first 15-minute range. Everything is
 * computed from finished 5-minute candles, so a zone can only change on a
 * 5-minute boundary. Blocks are kept after they are used and marked invalid
 * once price closes through their far side: the chart then shows the day's
 * structure, not just the current setup.
 */

function avgVolume(candles, end, back = 10) {
  const list = [];
  for (let i = Math.max(0, end - back); i < end; i++) list.push(candles[i].v || 0);
  return avg(list);
}

function overlapRatio(a, b) {
  const top = Math.min(a.top, b.top);
  const bottom = Math.max(a.bottom, b.bottom);
  const inter = Math.max(0, top - bottom);
  const union = Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom);
  return union > 0 ? inter / union : 0;
}

function detectBlocks(candles, atr, swings) {
  const n = candles.length;
  const blocks = [];
  const broken = new Set();
  const orHigh = Math.max(...candles.slice(0, Math.min(3, n)).map(c => c.h));
  const orLow = Math.min(...candles.slice(0, Math.min(3, n)).map(c => c.l));
  let orHighBroken = false;
  let orLowBroken = false;
  const highs = swings.filter(s => s.type === 'high');
  const lows = swings.filter(s => s.type === 'low');

  function addBlock(dir, j, breakIdx, reason) {
    const c = candles[j];
    const top = c.h;
    const bottom = c.l;
    const range = top - bottom;
    if (range <= 0) return;
    if (range > atr * 2.2) return; // a news candle is not a clean institutional footprint

    const breakCandle = candles[breakIdx];
    const move = dir === 'bull' ? breakCandle.c - top : bottom - breakCandle.c;
    if (move < atr * 0.22) return;
    const body = Math.abs(breakCandle.c - breakCandle.o);
    if (body < atr * 0.18 && move < atr * 0.4) return;

    const volBase = avgVolume(candles, Math.max(1, j));
    const volRatio = volBase > 0 ? (breakCandle.v || 0) / volBase : 1;
    const strength = clamp((move / atr) * 0.7 + (volRatio - 0.7) * 0.3, 0, 4);

    // Reject a duplicate within the same impulse: keep the stronger footprint.
    for (const existing of blocks) {
      if (existing.dir === dir && Math.abs(existing.idx - j) <= 7 && overlapRatio(existing, { top, bottom }) > 0.5) {
        if (strength > existing.strength) {
          Object.assign(existing, { idx: j, breakIdx, top, bottom, strength, reason, endIdx: n - 1 });
        }
        return;
      }
    }

    blocks.push({
      id: `${dir}-${j}-${breakIdx}`,
      dir,
      idx: j,
      breakIdx,
      top: r2(top),
      bottom: r2(bottom),
      strength: r2(strength),
      reason,
      status: 'fresh',
      touched: false,
      endIdx: n - 1,
    });
  }

  for (let i = 4; i < n; i++) {
    const c = candles[i];
    const prev = candles[i - 1];

    /* ---------------- bullish breaks ---------------- */
    let bullBreak = null;
    for (let k = highs.length - 1; k >= 0; k--) {
      const swing = highs[k];
      if (swing.i > i - 2) continue;
      if (broken.has('h' + swing.i)) continue;
      if (c.c > swing.price && prev.c <= swing.price) {
        bullBreak = { price: swing.price, reason: 'swing high' };
        broken.add('h' + swing.i);
        break;
      }
    }
    if (!bullBreak && !orHighBroken && i >= 3 && c.c > orHigh && prev.c <= orHigh) {
      bullBreak = { price: orHigh, reason: 'opening range high' };
      orHighBroken = true;
    }
    if (bullBreak) {
      let j = null;
      for (let k = i - 1; k >= Math.max(0, i - 7); k--) {
        if (candles[k].c < candles[k].o) { j = k; break; }
      }
      if (j != null && candles[j].h <= bullBreak.price * 1.006) addBlock('bull', j, i, bullBreak.reason);
    }

    /* ---------------- bearish breaks ---------------- */
    let bearBreak = null;
    for (let k = lows.length - 1; k >= 0; k--) {
      const swing = lows[k];
      if (swing.i > i - 2) continue;
      if (broken.has('l' + swing.i)) continue;
      if (c.c < swing.price && prev.c >= swing.price) {
        bearBreak = { price: swing.price, reason: 'swing low' };
        broken.add('l' + swing.i);
        break;
      }
    }
    if (!bearBreak && !orLowBroken && i >= 3 && c.c < orLow && prev.c >= orLow) {
      bearBreak = { price: orLow, reason: 'opening range low' };
      orLowBroken = true;
    }
    if (bearBreak) {
      let j = null;
      for (let k = i - 1; k >= Math.max(0, i - 7); k--) {
        if (candles[k].c > candles[k].o) { j = k; break; }
      }
      if (j != null && candles[j].l >= bearBreak.price * 0.994) addBlock('bear', j, i, bearBreak.reason);
    }
  }

  /* ---------------- life cycle ---------------- */
  for (const block of blocks) {
    for (let k = block.breakIdx + 1; k < n; k++) {
      const c = candles[k];
      if (block.dir === 'bull') {
        if (c.c < block.bottom - atr * 0.05) {
          block.status = 'invalid';
          block.endIdx = k;
          break;
        }
        if (c.l <= block.top) block.touched = true;
      } else {
        if (c.c > block.top + atr * 0.05) {
          block.status = 'invalid';
          block.endIdx = k;
          break;
        }
        if (c.h >= block.bottom) block.touched = true;
      }
    }
    if (block.status !== 'invalid') {
      block.status = block.touched ? 'tested' : 'fresh';
      block.endIdx = n - 1;
    }
  }

  blocks.sort((a, b) => a.breakIdx - b.breakIdx);
  return { blocks, openingRange: { high: r2(orHigh), low: r2(orLow) } };
}

function chooseBlock(blocks, side, price) {
  const list = blocks.filter(b => b.dir === side && b.status !== 'invalid' && b.idx < b.breakIdx);
  let best = null;
  let bestScore = -1;
  for (const b of list) {
    let dist;
    if (side === 'bull') {
      if (b.top > price * 1.004) continue;
      dist = (price - b.top) / price;
    } else {
      if (b.bottom < price * 0.996) continue;
      dist = (b.bottom - price) / price;
    }
    const proximity = 1 / (1 + Math.max(0, dist) * 90);
    const statusW = b.status === 'fresh' ? 1 : 0.72;
    const strengthW = clamp(b.strength / 2.5, 0, 1);
    const recency = b.idx / Math.max(1, blocks.length);
    const score = 0.50 * proximity + 0.18 * statusW + 0.20 * strengthW + 0.12 * recency;
    if (score > bestScore) { bestScore = score; best = b; }
  }
  return best;
}

function provisionalBlock(candles, swings, side, price, atr) {
  const candidates = swings.filter(s => (side === 'bull' ? s.type === 'low' : s.type === 'high'));
  let source = null;
  for (let i = candidates.length - 1; i >= 0; i--) {
    const s = candidates[i];
    if (side === 'bull' && s.price <= price) { source = s; break; }
    if (side === 'bear' && s.price >= price) { source = s; break; }
  }
  const idx = source ? source.i : Math.max(0, candles.length - 6);
  const anchor = source ? source.price : price;
  const top = side === 'bull' ? Math.min(price * 0.9985, anchor + atr * 0.2) : anchor + atr * 0.45;
  const bottom = side === 'bull' ? anchor - atr * 0.4 : Math.max(price * 1.0015, anchor - atr * 0.2);
  return {
    id: `prov-${side}-${idx}`,
    dir: side,
    idx,
    breakIdx: idx,
    endIdx: candles.length - 1,
    top: r2(Math.max(top, bottom + atr * 0.1)),
    bottom: r2(Math.min(bottom, top - atr * 0.1)),
    strength: 0.5,
    reason: 'last swing',
    status: 'provisional',
    touched: false,
  };
}

function roundLevels(price, count, direction) {
  const step = roundStep(price);
  const base = direction === 'up' ? Math.ceil(price / step) * step : Math.floor(price / step) * step;
  const out = [];
  for (let i = 1; i <= count; i++) {
    const p = direction === 'up' ? base + (i - 1) * step : base - (i - 1) * step;
    if (p > 0) out.push(r2(p));
  }
  return out;
}

function buildSetup(block, side, candles, swings, blocks, atr, meta, row) {
  const n = candles.length;
  const last = candles[n - 1];
  const price = last.c;
  const prevClose = Number(meta.previousClose || meta.chartPreviousClose) || null;
  const dayOpen = candles[0].o;
  const rangeHigh = Math.max(...candles.map(c => c.h));
  const rangeLow = Math.min(...candles.map(c => c.l));
  const vwap = vwapSeries(candles);
  const vwapNow = vwap[vwap.length - 1];

  const entry = side === 'bull' ? block.top : block.bottom;
  let stop = side === 'bull' ? block.bottom - atr * 0.25 : block.top + atr * 0.25;
  let risk = Math.abs(entry - stop);
  const minRisk = Math.max(atr * 0.35, price * 0.002);
  if (risk < minRisk) {
    stop = side === 'bull' ? entry - minRisk : entry + minRisk;
    risk = minRisk;
  }

  const opposing = blocks.filter(b => b.dir !== side && b.status !== 'invalid');
  const targetCandidates = [];
  for (const swing of swings) {
    if (side === 'bull' && swing.type === 'high' && swing.price > price + atr * 0.08) targetCandidates.push(swing.price);
    if (side === 'bear' && swing.type === 'low' && swing.price < price - atr * 0.08) targetCandidates.push(swing.price);
  }
  if (side === 'bull') {
    if (rangeHigh > price + atr * 0.08) targetCandidates.push(rangeHigh);
    for (const b of opposing) if (b.bottom > price + atr * 0.08) targetCandidates.push(b.bottom);
    targetCandidates.push(...roundLevels(price, 4, 'up'));
  } else {
    if (rangeLow < price - atr * 0.08) targetCandidates.push(rangeLow);
    for (const b of opposing) if (b.top < price - atr * 0.08) targetCandidates.push(b.top);
    targetCandidates.push(...roundLevels(price, 4, 'down'));
  }

  const unique = [...new Set(targetCandidates.map(r2))]
    .filter(p => (side === 'bull' ? p > entry + risk * 0.30 : p < entry - risk * 0.30))
    .sort((a, b) => (side === 'bull' ? a - b : b - a));

  let targets = unique.slice(0, 2).map(p => ({ price: p }));
  if (targets.length < 2) {
    const fallback1 = side === 'bull' ? entry + risk * 1.5 : entry - risk * 1.5;
    const fallback2 = side === 'bull' ? entry + risk * 2.5 : entry - risk * 2.5;
    if (!targets[0]) targets = [{ price: r2(fallback1) }, { price: r2(fallback2) }];
    else targets.push({ price: r2(fallback2) });
  }
  if (side === 'bull' && targets[1].price <= targets[0].price) targets[1].price = r2(targets[0].price + risk);
  if (side === 'bear' && targets[1].price >= targets[0].price) targets[1].price = r2(targets[0].price - risk);

  const rr = side === 'bull'
    ? (targets[1].price - entry) / risk
    : (entry - targets[1].price) / risk;

  /* ---- liquidity levels beyond the invalidation, in the adverse direction ---- */
  const liqCandidates = [];
  if (prevClose && Math.abs((dayOpen - prevClose) / prevClose) > 0.0025) {
    liqCandidates.push({ price: prevClose, source: 'gap' });
  }
  liqCandidates.push({ price: dayOpen, source: 'day open' });
  for (const swing of swings) {
    if (side === 'bull' && swing.type === 'low' && swing.price < price) liqCandidates.push({ price: swing.price, source: 'swing' });
    if (side === 'bear' && swing.type === 'high' && swing.price > price) liqCandidates.push({ price: swing.price, source: 'swing' });
  }
  liqCandidates.push({ price: side === 'bull' ? rangeLow : rangeHigh, source: side === 'bull' ? 'day low' : 'day high' });
  const rounds = roundLevels(price, 5, side === 'bull' ? 'down' : 'up');
  rounds.forEach(p => liqCandidates.push({ price: p, source: 'round' }));

  const liquidity = [];
  for (const cand of liqCandidates) {
    if (!isFinite(cand.price) || cand.price <= 0) continue;
    if (side === 'bull') {
      if (cand.price >= stop * 0.999) continue;
    } else {
      if (cand.price <= stop * 1.001) continue;
    }
    if (liquidity.some(x => Math.abs(x.price - cand.price) / price < 0.0018)) continue;
    liquidity.push({ price: r2(cand.price), source: cand.source });
  }
  liquidity.sort((a, b) => (side === 'bull' ? b.price - a.price : a.price - b.price));
  liquidity.splice(4);

  const distancePct = Math.abs((price - entry) / entry) * 100;
  const extended = distancePct > 3.2;
  const vwapAligned = side === 'bull' ? price > vwapNow : price < vwapNow;
  const fresh = block.status === 'fresh' ? 1 : block.status === 'tested' ? 0.6 : 0.3;
  const baseScore = row && row.score != null ? row.score : 55;

  let conviction = 0;
  conviction += baseScore * 0.50;
  conviction += distancePct <= 0.5 ? 18 : distancePct <= 1.5 ? 13 : distancePct <= 3.2 ? 7 : 2;
  conviction += vwapAligned ? 10 : 0;
  conviction += clamp((rr - 0.8) / 2.2, 0, 1) * 14;
  conviction += fresh * 6;
  if (extended) conviction -= 8;
  if (block.status === 'provisional') conviction -= 10;
  conviction = Math.round(clamp(conviction, 5, 99));

  const liquidityLabels = side === 'bull'
    ? liquidity.map((x, i) => ({ ...x, label: 'S' + (i + 2) }))
    : liquidity.map((x, i) => ({ ...x, label: 'R' + (i + 2) }));

  const levels = [
    { price: r2(entry), label: 'Z', kind: 'entry' },
    { price: r2(stop), label: side === 'bull' ? 'S1' : 'R1', kind: 'stop' },
    { price: r2(targets[0].price), label: side === 'bull' ? 'R1' : 'S1', kind: 'target' },
    { price: r2(targets[1].price), label: side === 'bull' ? 'R2' : 'S2', kind: 'target' },
    ...liquidityLabels.map(x => ({ price: x.price, label: x.label, kind: 'liq' })),
  ];

  const gapPct = prevClose ? ((dayOpen - prevClose) / prevClose) * 100 : 0;
  const midpoint = side === 'bull' ? block.bottom : block.top;

  return {
    side,
    entry: r2(entry),
    zoneTop: r2(Math.max(block.top, block.bottom)),
    zoneBottom: r2(Math.min(block.top, block.bottom)),
    stop: r2(stop),
    risk: r2(risk),
    riskPct: r2((risk / entry) * 100),
    targets: targets.map((t, i) => ({
      label: side === 'bull' ? 'R' + (i + 1) : 'S' + (i + 1),
      price: r2(t.price),
      movePct: r2((Math.abs(t.price - entry) / entry) * 100),
    })),
    rr: Math.round(rr * 10) / 10,
    extended,
    distancePct: r2(distancePct),
    conviction,
    vwap: r2(vwapNow),
    vwapAligned,
    atr: r2(atr),
    atrPct: r2((atr / price) * 100),
    dayOpen: r2(dayOpen),
    rangeHigh: r2(rangeHigh),
    rangeLow: r2(rangeLow),
    openingRange: null,
    gapPct: r2(gapPct),
    liquidity: liquidityLabels,
    levels,
    block: {
      top: block.top,
      bottom: block.bottom,
      idx: block.idx,
      breakIdx: block.breakIdx,
      endIdx: block.endIdx,
      status: block.status,
      reason: block.reason,
      strength: block.strength,
    },
    invalidation: side === 'bull' ? 'A 5-minute close below ' + r2(stop) : 'A 5-minute close above ' + r2(stop),
    vwapContext: `${vwapAligned ? 'With' : 'Against'} VWAP (${r2(vwapNow)})`,
    midpoint: r2(midpoint),
    trend: price > vwapNow && price > dayOpen ? 'up' : price < vwapNow && price < dayOpen ? 'down' : 'range',
  };
}

function analyze(chart, row) {
  const { candles, meta, sessionDate } = chart;
  const atrSeriesValues = atrSeries(candles, 14);
  const atr = atrSeriesValues[atrSeriesValues.length - 1] || candles[0].c * 0.005;
  const swings = findSwings(candles, 2);
  const { blocks, openingRange } = detectBlocks(candles, atr, swings);
  const sweeps = detectSweeps(candles, { atr: atrSeriesValues, swings });
  const sweep = summarizeSweeps(sweeps);
  const vwap = vwapSeries(candles);
  const price = candles[candles.length - 1].c;

  const side = row ? row.side : (Number(meta.regularMarketChangePercent) >= 0 ? 'bull' : 'bear');
  let block = chooseBlock(blocks, side, price);
  let provisional = false;
  if (!block) {
    block = provisionalBlock(candles, swings, side, price, atr);
    provisional = true;
  }

  const setup = buildSetup(block, side, candles, swings, blocks, atr, meta, row);
  setup.openingRange = openingRange;
  setup.provisional = provisional;
  setup.liquiditySource = 'prior swings, day open, open gaps and round numbers';

  const vwapNow = vwap[vwap.length - 1];
  const dayOpen = candles[0].o;
  const prevClose = Number(meta.previousClose || meta.chartPreviousClose) || null;
  const changePct = prevClose ? ((price - prevClose) / prevClose) * 100 : 0;

  const metrics = {
    price: r2(price),
    changePct: r2(changePct),
    vwap: r2(vwapNow),
    priceVsVwapPct: r2(((price - vwapNow) / vwapNow) * 100),
    atr: r2(atr),
    atrPct: r2((atr / price) * 100),
    dayOpen: r2(dayOpen),
    dayHigh: r2(Math.max(...candles.map(c => c.h))),
    dayLow: r2(Math.min(...candles.map(c => c.l))),
    bars: candles.length,
    lastBar: istTimeLabel(candles[candles.length - 1].t),
    sessionDate,
    swingHigh: (() => { const h = swings.filter(s => s.type === 'high'); return h.length ? r2(h[h.length - 1].price) : null; })(),
    swingLow: (() => { const l = swings.filter(s => s.type === 'low'); return l.length ? r2(l[l.length - 1].price) : null; })(),
    efficiency: row && row.metrics ? row.metrics.efficiency : null,
  };

  // Previous blocks, newest last, capped so the chart stays readable.
  const displayBlocks = blocks.slice(-10).map(b => ({
    top: b.top,
    bottom: b.bottom,
    idx: b.idx,
    breakIdx: b.breakIdx,
    endIdx: b.endIdx,
    dir: b.dir,
    status: b.status,
    reason: b.reason,
  }));

  return {
    symbol: row ? row.symbol : null,
    side,
    metrics,
    setup,
    sweeps,
    sweep,
    blocks: displayBlocks,
    vwap: vwap.map((v, i) => ({ t: candles[i].t, v: r2(v) })),
    candles: candles.map(c => ({ t: c.t, o: r2(c.o), h: r2(c.h), l: r2(c.l), c: r2(c.c), v: c.v })),
    updatedAt: new Date().toISOString(),
  };
}

module.exports = { analyze, detectBlocks, findSwings, buildSetup };
