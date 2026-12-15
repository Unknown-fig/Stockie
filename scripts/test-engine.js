'use strict';

/**
 * Engine smoke tests. No network, no server: everything runs on synthetic
 * candles and the deterministic demo market.
 *
 *   npm test
 */

const assert = require('node:assert/strict');

const {
  clamp, r2, percentileRank, pathEfficiency, findSwings,
} = require('../server/lib/indicators');
const {
  scoreStock, buildRows, buildBoard, buildSectors, buildFlow, buildMarket, buildContext,
  vixRegime, sample, INDEX_SYMBOLS,
} = require('../server/lib/scoring');
const { detectBlocks, analyze } = require('../server/lib/orderblocks');
const { detectSweeps, summarizeSweeps } = require('../server/lib/sweeps');
const { buildDemo } = require('../server/lib/demo');
const {
  UNIVERSE, STOCKS, ALIASES, SNAPSHOT_FILE, parseEquityCsv, cleanCompanyName,
  mergeUniverse, normalizeSymbol, resolveSymbol, getActiveUniverse, getUniverseMeta,
} = require('../server/lib/universe');
const provider = require('../server/lib/provider');
const fs = require('node:fs');
const { gradeEntry } = require('../server/lib/ledger');

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.log(`  FAIL ${name}`);
    console.log(`       ${err.message.split('\n').join('\n       ')}`);
  }
}

function spark(prevClose, closes) {
  const last = closes[closes.length - 1];
  const high = Math.max(...closes) * 1.004;
  const low = Math.min(...closes) * 0.996;
  return {
    meta: {
      regularMarketPrice: last,
      previousClose: prevClose,
      chartPreviousClose: prevClose,
      regularMarketDayHigh: high,
      regularMarketDayLow: low,
      regularMarketVolume: 1_000_000,
      regularMarketChangePercent: ((last - prevClose) / prevClose) * 100,
    },
    series: closes.map((c, i) => ({ t: 1_765_000_000 + i * 300, c })),
  };
}

/* ------------------------------------------------------------------ inputs */
console.log('\nindicators');

test('clamp and r2 round predictably', () => {
  assert.equal(clamp(4, 0, 3), 3);
  assert.equal(clamp(-4, 0, 3), 0);
  assert.equal(r2(12.345), 12.35);
  assert.equal(r2(12.344), 12.34);
});

test('percentileRank handles low, high and ties', () => {
  const sorted = [10, 20, 20, 30];
  assert.equal(percentileRank(sorted, 10), 12.5);
  assert.equal(percentileRank(sorted, 30), 87.5);
  assert.equal(percentileRank(sorted, 20), 50);
  assert.equal(percentileRank([], 99), 50);
});

test('pathEfficiency is 1 for a straight line and low for noise', () => {
  assert.equal(pathEfficiency([100, 101, 102, 103]), 1);
  const noisy = [100, 101, 100, 101, 100];
  assert.ok(pathEfficiency(noisy) < 0.2);
});

test('findSwings finds a clean peak and trough', () => {
  const candles = [1, 2, 3, 4, 5, 4, 3, 2, 1, 2, 3, 2, 1].map((p, i) => ({
    t: i, o: p, h: p + 0.2, l: p - 0.2, c: p, v: 100,
  }));
  const swings = findSwings(candles, 2);
  assert.ok(swings.some(s => s.type === 'high' && s.i === 4));
  assert.ok(swings.some(s => s.type === 'low' && s.i === 8));
});

test('sample keeps the ends and the requested length', () => {
  const input = Array.from({ length: 100 }, (_, i) => i);
  const out = sample(input, 10);
  assert.equal(out.length, 10);
  assert.equal(out[0], 0);
  assert.equal(out[out.length - 1], 99);
});

/* ------------------------------------------------------------------ scoring */
console.log('\nscoring');

test('score explainability sums back to the weighted base', () => {
  const closes = Array.from({ length: 50 }, (_, i) => 100 + i * 0.08);
  const last = closes[closes.length - 1];
  const scored = scoreStock({
    pct: ((last - 100) / 100) * 100,
    open: 100,
    price: last,
    high: last + 0.08,
    low: 99.9,
    closes,
    volume: 1_000_000,
    prevClose: 100,
  });
  const ex = scored.explain;
  assert.equal(ex.components.length, 7);
  const weights = ex.components.reduce((sum, c) => sum + c.weight, 0);
  assert.ok(Math.abs(weights - 100) < 0.01, `weights sum to ${weights}`);
  const points = ex.components.reduce((sum, c) => sum + c.points, 0);
  assert.ok(Math.abs(points - ex.base) < 0.2, `points ${points} vs base ${ex.base}`);
  assert.equal(ex.final, scored.score);
  assert.ok(ex.components.every(c => c.points >= 0 && c.points <= c.weight + 0.1));
});

test('a choppy session explains why it was zeroed', () => {
  const closes = Array.from({ length: 40 }, (_, i) => 100 + (i % 2 ? 0.02 : -0.02));
  const scored = scoreStock({
    pct: 0.04, open: 100, price: 100.01, high: 100.1, low: 99.9,
    closes, volume: 500_000, prevClose: 100,
  });
  assert.equal(scored.score, 0);
  assert.equal(scored.explain.choppy, true);
  assert.equal(scored.explain.final, 0);
  assert.ok(scored.explain.choppyReasons.length > 0);
});

test('a clean one-way session scores high and is not choppy', () => {
  const closes = Array.from({ length: 50 }, (_, i) => 100 + i * 0.08);
  const last = closes[closes.length - 1];
  const scored = scoreStock({
    pct: ((last - 100) / 100) * 100,
    open: 100,
    price: last,
    high: last + 0.08,
    low: 99.9,
    closes,
    volume: 1_000_000,
    prevClose: 100,
  });
  assert.equal(scored.side, 'bull');
  assert.equal(scored.choppy, false);
  assert.ok(scored.score > 80, `expected >80, got ${scored.score}`);
  assert.equal(scored.metrics.meanAligned, true);
});

test('a flat, noisy session scores zero and is flagged choppy', () => {
  const closes = Array.from({ length: 40 }, (_, i) => 100 + (i % 2 ? 0.02 : -0.02));
  const scored = scoreStock({
    pct: 0.04,
    open: 100,
    price: 100.01,
    high: 100.1,
    low: 99.9,
    closes,
    volume: 500_000,
    prevClose: 100,
  });
  assert.equal(scored.choppy, true);
  assert.equal(scored.score, 0);
});

test('an 8%+ move or a -6% gap marks event risk', () => {
  const closes = Array.from({ length: 30 }, (_, i) => 100 + i * 0.1);
  const big = scoreStock({ pct: 8.4, open: 100, price: 108.4, high: 108.6, low: 99.8, closes, volume: 1, prevClose: 100 });
  assert.equal(big.eventRisk, true);
  const gap = scoreStock({ pct: 0.5, open: 93, price: 100.5, high: 100.6, low: 92.8, closes, volume: 1, prevClose: 100 });
  assert.equal(gap.eventRisk, true);
});

test('buildRows keeps the Yahoo symbol on the row and skips missing feeds', () => {
  const universe = [
    { symbol: 'AAA', name: 'Alpha', sector: 'Auto', yahoo: 'AAA.NS' },
    { symbol: 'BBB', name: 'Beta', sector: 'Auto', yahoo: 'BBB.NS' },
    { symbol: 'CCC', name: 'Gamma', sector: 'Banks', yahoo: 'CCC.NS' },
  ];
  const map = new Map([
    ['AAA.NS', spark(100, Array.from({ length: 20 }, (_, i) => 100 + i * 0.2))],
    ['BBB.NS', spark(100, Array.from({ length: 20 }, (_, i) => 100 - i * 0.2))],
  ]);
  const rows = buildRows(map, universe);
  assert.equal(rows.length, 2);
  assert.equal(rows.find(r => r.symbol === 'AAA').yahoo, 'AAA.NS');
  assert.equal(rows.find(r => r.symbol === 'AAA').side, 'bull');
  assert.equal(rows.find(r => r.symbol === 'BBB').side, 'bear');
});

test('buildBoard ranks each side 1..20 and adds percentiles', () => {
  const rows = [];
  for (let i = 0; i < 25; i++) {
    rows.push({ symbol: `B${i}`, side: 'bull', pct: 1 + i * 0.1, score: 50 + i });
    rows.push({ symbol: `S${i}`, side: 'bear', pct: -(1 + i * 0.1), score: 50 + i });
  }
  const board = buildBoard(rows);
  assert.equal(board.bull.length, 20);
  assert.equal(board.bear.length, 20);
  assert.equal(board.bull[0].rank, 1);
  assert.equal(board.bull[19].rank, 20);
  assert.ok(board.bull[0].percentile >= 0 && board.bull[0].percentile <= 100);
});

test('buildSectors aggregates breadth, average and rank', () => {
  const rows = [
    { symbol: 'A', name: 'A', sector: 'Auto', pct: 2 },
    { symbol: 'B', name: 'B', sector: 'Auto', pct: -0.5 },
    { symbol: 'C', name: 'C', sector: 'Banks', pct: -1.5 },
    { symbol: 'D', name: 'D', sector: 'Banks', pct: -1 },
  ];
  const sectors = buildSectors(rows);
  const auto = sectors.find(s => s.name === 'Auto');
  const banks = sectors.find(s => s.name === 'Banks');
  assert.equal(auto.bull, 1);
  assert.equal(auto.bear, 1);
  assert.equal(auto.breadth, 50);
  assert.equal(auto.rank, 1);
  assert.equal(banks.rank, 2);
});

test('buildFlow tracks advancing vs declining names through the session', () => {
  const universe = [
    { symbol: 'A', name: 'A', sector: 'X', yahoo: 'A.NS' },
    { symbol: 'B', name: 'B', sector: 'X', yahoo: 'B.NS' },
    { symbol: 'C', name: 'C', sector: 'X', yahoo: 'C.NS' },
  ];
  const map = new Map([
    ['A.NS', spark(100, [100, 101, 102, 103])],
    ['B.NS', spark(100, [100, 99, 98, 97])],
    ['C.NS', spark(100, [100, 100.2, 100.3, 100.4])],
  ]);
  const flow = buildFlow(map, universe);
  // The first slice is skipped because every stock is still at its open.
  assert.equal(flow.length, 3);
  const last = flow[flow.length - 1];
  assert.equal(last.bull, 2);
  assert.equal(last.bear, 1);
  assert.ok(Number.isFinite(last.avgPct));
});

test('buildMarket produces dots, breadth and leading/lagging sectors', () => {
  const rows = [
    { symbol: 'A', name: 'A', sector: 'Auto', pct: 2, score: 80, side: 'bull', eventRisk: false },
    { symbol: 'B', name: 'B', sector: 'Auto', pct: 1, score: 60, side: 'bull', eventRisk: false },
    { symbol: 'C', name: 'C', sector: 'Banks', pct: -1, score: 55, side: 'bear', eventRisk: false },
  ];
  const sectors = buildSectors(rows);
  const market = buildMarket(rows, sectors, [{ bull: 2, bear: 1, avgPct: 0.4 }]);
  assert.equal(market.total, 3);
  assert.equal(market.bullCount, 2);
  assert.equal(market.bearCount, 1);
  assert.equal(market.breadthPct, 67);
  assert.equal(market.leading.sector, 'Auto');
  assert.equal(market.lagging.sector, 'Banks');
  assert.equal(market.dots[0].symbol, 'A');
  assert.equal(market.strongest[0], 'A');
});

test('buildContext summarises NIFTY, BANKNIFTY and the VIX regime', () => {
  const map = new Map([
    ['^NSEI', spark(24000, [24000, 24050, 24110, 24180, 24250])],
    ['^NSEBANK', spark(52000, [52000, 51900, 52100, 52300, 52400])],
    ['^INDIAVIX', spark(14, [14, 14.4, 14.1, 13.8, 13.5])],
  ]);
  const ctx = buildContext(map);
  assert.ok(ctx, 'expected a context block');
  assert.equal(ctx.benchmark.label, 'NIFTY 50');
  assert.equal(ctx.benchmark.price, 24250);
  assert.equal(ctx.indexes.length, 3);
  assert.equal(ctx.indexes[0].key, 'nifty');
  assert.equal(ctx.indexes[0].series.length, 5);
  assert.equal(ctx.indexes[1].label, 'BANKNIFTY');
  assert.equal(ctx.indexes[2].regime.label, 'normal');
  assert.equal(ctx.indexes[2].regime.tone, 'normal');
  assert.deepEqual(ctx.indexes[0].spark, [24000, 24050, 24110, 24180, 24250]);
  assert.equal(ctx.indexes[0].dayHigh, 24347);
});

test('buildContext marks a missing index and needs a live benchmark', () => {
  const partial = buildContext(new Map([
    ['^NSEBANK', spark(52000, [52000, 52100, 52200])],
    ['^INDIAVIX', spark(14, [14, 14.2, 14.1])],
  ]));
  assert.equal(partial, null, 'no NIFTY means no relative-strength benchmark');

  const map = new Map([
    ['^NSEI', spark(24000, [24000, 24050, 24100])],
    ['^NSEBANK', { meta: {}, series: [] }],
  ]);
  const ctx = buildContext(map);
  assert.ok(ctx);
  assert.equal(ctx.indexes[1].missing, true);
});

test('vixRegime buckets volatility into calm, normal, elevated and fear', () => {
  assert.equal(vixRegime(10).label, 'calm');
  assert.equal(vixRegime(15).label, 'normal');
  assert.equal(vixRegime(21).label, 'elevated');
  assert.equal(vixRegime(31).label, 'fear');
  assert.equal(vixRegime(null), null);
});

/* --------------------------------------------------------------- order block */
console.log('\norder blocks');

const blockCandles = [
  { t: 0, o: 100, c: 100.3, h: 100.5, l: 99.8, v: 1000 },
  { t: 1, o: 100.3, c: 100.4, h: 100.8, l: 100.1, v: 1000 },
  { t: 2, o: 100.4, c: 100.2, h: 100.6, l: 99.9, v: 1000 },
  { t: 3, o: 100.2, c: 99.7, h: 100.3, l: 99.5, v: 1200 },
  { t: 4, o: 99.7, c: 99.1, h: 99.8, l: 98.9, v: 1500 },
  { t: 5, o: 99.1, c: 99.3, h: 99.5, l: 98.8, v: 1200 },
  { t: 6, o: 99.3, c: 98.9, h: 99.4, l: 98.6, v: 1400 },
  { t: 7, o: 98.9, c: 98.95, h: 99.1, l: 98.5, v: 1300 },
  { t: 8, o: 99.0, c: 101.2, h: 101.4, l: 98.9, v: 3500 },
  { t: 9, o: 101.2, c: 101.6, h: 101.8, l: 101.0, v: 2500 },
  { t: 10, o: 101.6, c: 102.0, h: 102.2, l: 101.4, v: 2200 },
];

test('a displacement through the opening range creates a fresh demand block', () => {
  const { blocks, openingRange } = detectBlocks(blockCandles, 0.6, []);
  assert.equal(openingRange.high, 100.8);
  const block = blocks.find(b => b.dir === 'bull');
  assert.ok(block, 'expected a bull block');
  assert.equal(block.top, 99.4);
  assert.equal(block.bottom, 98.6);
  assert.equal(block.reason, 'opening range high');
  assert.equal(block.status, 'fresh');
});

test('analyze returns a complete setup with levels and targets', () => {
  const candles = [];
  let price = 100;
  for (let i = 0; i < 75; i++) {
    const open = price;
    const close = open + 0.06 + Math.sin(i / 4) * 0.05;
    const high = Math.max(open, close) + 0.08;
    const low = Math.min(open, close) - 0.08;
    candles.push({ t: 1_765_000_000 + i * 300, o: open, h: high, l: low, c: close, v: 100_000 + i * 1000 });
    price = close;
  }
  const analysis = analyze(
    { candles, meta: { previousClose: 100 }, sessionDate: '2026-12-11' },
    { symbol: 'TEST', side: 'bull', score: 80, metrics: { efficiency: 70 } },
  );
  const setup = analysis.setup;
  assert.equal(analysis.side, 'bull');
  assert.equal(setup.side, 'bull');
  assert.ok(setup.entry > 0);
  assert.ok(setup.stop < setup.entry);
  assert.equal(setup.targets.length, 2);
  assert.ok(setup.targets[0].price < setup.targets[1].price);
  assert.ok(setup.rr > 0);
  assert.ok(setup.risk > 0);
  assert.ok(setup.levels.some(l => l.label === 'Z' && l.kind === 'entry'));
  assert.ok(setup.levels.some(l => l.kind === 'stop'));
  assert.ok(setup.liquidity.every(l => /^[SR][2-9]$/.test(l.label)));
  assert.equal(analysis.candles.length, candles.length);
  assert.equal(analysis.vwap.length, candles.length);
});

/* ---------------------------------------------------------------- sweeps */
console.log('\nsweeps');

function sweepCandle(t, o, h, l, c) {
  return { t, o, h, l, c, v: 1000 };
}

const sweepBase = 1_765_000_000;
const bearSweepCandles = [
  sweepCandle(sweepBase, 100.0, 100.6, 99.6, 100.2),
  sweepCandle(sweepBase + 300, 100.2, 100.9, 99.8, 100.6),
  sweepCandle(sweepBase + 600, 100.6, 101.0, 99.9, 100.8),
  sweepCandle(sweepBase + 900, 100.8, 100.9, 100.3, 100.5),
  sweepCandle(sweepBase + 1200, 100.5, 100.9, 100.2, 100.4),
  sweepCandle(sweepBase + 1500, 100.4, 102.0, 100.1, 100.6),
  sweepCandle(sweepBase + 1800, 100.6, 100.7, 99.8, 99.9),
  sweepCandle(sweepBase + 2100, 99.9, 100.1, 99.7, 99.8),
];

const bullSweepCandles = [
  sweepCandle(sweepBase, 100.0, 100.6, 99.8, 100.2),
  sweepCandle(sweepBase + 300, 100.2, 100.9, 99.6, 100.4),
  sweepCandle(sweepBase + 600, 100.4, 101.0, 99.7, 100.8),
  sweepCandle(sweepBase + 900, 100.8, 100.9, 99.8, 100.5),
  sweepCandle(sweepBase + 1200, 100.5, 100.6, 99.7, 100.2),
  sweepCandle(sweepBase + 1500, 100.0, 100.2, 98.8, 99.9),
  sweepCandle(sweepBase + 1800, 99.9, 100.8, 99.8, 100.6),
  sweepCandle(sweepBase + 2100, 100.6, 100.9, 100.3, 100.8),
];

test('a wick above the opening range that closes back is a bear sweep', () => {
  const sweeps = detectSweeps(bearSweepCandles);
  assert.equal(sweeps.length, 1);
  const sweep = sweeps[0];
  assert.equal(sweep.dir, 'bear');
  assert.equal(sweep.kind, 'opening range high');
  assert.equal(sweep.label, 'ORH');
  assert.equal(sweep.level, 101);
  assert.equal(sweep.age, 2);
  assert.equal(sweep.timeLabel, '11:41');
  assert.equal(sweep.followThrough, true);
  assert.ok(sweep.score >= 60, `expected a strong sweep, got ${sweep.score}`);
  assert.ok(sweep.pierceAtr > 0);
});

test('a wick below the opening range that closes back is a bull sweep', () => {
  const sweeps = detectSweeps(bullSweepCandles);
  assert.equal(sweeps.length, 1);
  const sweep = sweeps[0];
  assert.equal(sweep.dir, 'bull');
  assert.equal(sweep.kind, 'opening range low');
  assert.equal(sweep.level, 99.6);
  assert.equal(sweep.followThrough, true);
  assert.ok(sweep.closeBack > 0);
});

test('a close through a level is a breakout, not a sweep', () => {
  const candles = bearSweepCandles.slice(0, 3).concat([
    sweepCandle(sweepBase + 900, 100.8, 102.0, 100.3, 101.6),
    sweepCandle(sweepBase + 1200, 101.6, 102.2, 101.2, 101.9),
    sweepCandle(sweepBase + 1500, 101.9, 102.5, 101.7, 102.2),
  ]);
  assert.deepEqual(detectSweeps(candles), []);
});

test('a confirmed swing low is tracked independently of the opening range', () => {
  const candles = [
    sweepCandle(sweepBase, 102.0, 105.0, 101.0, 104.0),
    sweepCandle(sweepBase + 300, 104.0, 104.8, 102.0, 103.0),
    sweepCandle(sweepBase + 600, 103.0, 105.0, 101.0, 104.0),
    sweepCandle(sweepBase + 900, 104.0, 104.5, 102.5, 103.0),
    sweepCandle(sweepBase + 1200, 103.0, 103.5, 101.5, 102.0),
    sweepCandle(sweepBase + 1500, 102.0, 102.5, 100.8, 101.5),
    sweepCandle(sweepBase + 1800, 101.5, 101.8, 100.2, 101.0),
    sweepCandle(sweepBase + 2100, 101.0, 101.4, 100.6, 100.9),
    sweepCandle(sweepBase + 2400, 100.9, 101.2, 100.5, 100.8),
    sweepCandle(sweepBase + 2700, 100.8, 101.0, 99.5, 100.8),
    sweepCandle(sweepBase + 3000, 100.8, 101.5, 100.7, 101.3),
    sweepCandle(sweepBase + 3300, 101.3, 101.9, 101.0, 101.6),
  ];
  const sweeps = detectSweeps(candles);
  const swing = sweeps.find(s => s.kind === 'swing low');
  assert.ok(swing, 'expected a swept swing low');
  assert.equal(swing.level, 100.2);
  assert.equal(swing.dir, 'bull');
  assert.equal(swing.followThrough, true);
});

test('a swept level is consumed and cannot fire twice', () => {
  const candles = bearSweepCandles.concat([
    sweepCandle(sweepBase + 2400, 99.8, 101.8, 99.6, 100.9),
    sweepCandle(sweepBase + 2700, 100.9, 101.0, 100.4, 100.6),
  ]);
  const orh = detectSweeps(candles).filter(s => s.kind === 'opening range high');
  assert.equal(orh.length, 1);
});

test('summarizeSweeps returns the latest event and respects the age cap', () => {
  const sweeps = [
    { idx: 2, age: 8, dir: 'bear', level: 101, score: 55, label: 'ORH' },
    { idx: 5, age: 5, dir: 'bull', level: 99, score: 71, label: 'ORL' },
  ];
  const latest = summarizeSweeps(sweeps);
  assert.equal(latest.dir, 'bull');
  assert.equal(latest.label, 'ORL');
  assert.equal(latest.score, 71);
  assert.equal(summarizeSweeps(sweeps, { maxAge: 4 }), null);
  assert.equal(summarizeSweeps([]), null);
});

test('short input and analysis integration are safe', () => {
  assert.deepEqual(detectSweeps([]), []);
  assert.deepEqual(detectSweeps(bearSweepCandles.slice(0, 3)), []);
  const analysis = analyze(
    { candles: bearSweepCandles, meta: { previousClose: 100.2 }, sessionDate: '2026-12-14' },
    { symbol: 'TEST', side: 'bear', score: 70, metrics: {} },
  );
  assert.ok(Array.isArray(analysis.sweeps));
  assert.ok(analysis.sweeps.length >= 1);
  assert.equal(analysis.sweep.label, 'ORH');
  assert.ok(Number.isFinite(analysis.sweep.score));
});

/* ---------------------------------------------------------------- ledger */
console.log('\nledger grading');

function plan(overrides = {}) {
  return {
    sessionDate: '2026-12-01',
    side: 'bull',
    entry: 100,
    stop: 98,
    target1: 104,
    status: 'waiting',
    ...overrides,
  };
}

function session(date, candles) {
  return {
    date,
    candles: candles.map((c, i) => ({
      t: Date.parse(`${date}T04:00:00Z`) / 1000 + i * 300,
      o: c[0], h: c[1], l: c[2], c: c[3], v: 1000,
    })),
  };
}

test('an untouched plan stays waiting', () => {
  const out = gradeEntry(plan(), []);
  assert.equal(out.status, 'waiting');
});

test('a fill followed by a target touch closes the plan at target', () => {
  const sessions = [session('2026-12-02', [[100, 101, 99.5, 100.5], [100.5, 104.4, 100.2, 104]])];
  const out = gradeEntry(plan(), sessions);
  assert.equal(out.status, 'target');
  assert.equal(out.exit, 104);
  assert.equal(out.rMultiple, 2);
  assert.equal(out.filledSession, '2026-12-02');
});

test('a bear plan fills on a rally and hits its downside target', () => {
  const sessions = [session('2026-12-02', [[100, 100.6, 99.8, 100.2], [100.2, 100.4, 95.6, 96]])];
  const out = gradeEntry(plan({ side: 'bear', stop: 102, target1: 96 }), sessions);
  assert.equal(out.status, 'target');
  assert.equal(out.exit, 96);
  assert.equal(out.rMultiple, 2);
});

test('a stop touch closes the plan at -1R', () => {
  const sessions = [session('2026-12-02', [[100, 100.4, 99.5, 99.8], [99.8, 100, 97.9, 98.2]])];
  const out = gradeEntry(plan(), sessions);
  assert.equal(out.status, 'stopped');
  assert.equal(out.exit, 98);
  assert.equal(out.rMultiple, -1);
});

test('when one bar spans stop and target, the stop is counted first', () => {
  const sessions = [session('2026-12-02', [[100, 104.6, 97.8, 101]])];
  const out = gradeEntry(plan(), sessions);
  assert.equal(out.status, 'stopped');
  assert.equal(out.rMultiple, -1);
});

test('a plan that never fills expires after five sessions', () => {
  const sessions = ['2026-12-02', '2026-12-03', '2026-12-04', '2026-12-07', '2026-12-08']
    .map(date => session(date, [[101, 101.5, 100.4, 101]]));
  const out = gradeEntry(plan(), sessions);
  assert.equal(out.status, 'expired');
  assert.match(out.reason, /not filled in 5 sessions/);
  assert.equal(out.rMultiple, null);
});

test('an open plan reports MFE, MAE and the last price', () => {
  const sessions = [session('2026-12-02', [[100, 103, 99, 102]])];
  const out = gradeEntry(plan({ target1: 110 }), sessions);
  assert.equal(out.status, 'open');
  assert.equal(out.exit, null);
  assert.equal(out.mfeR, 1.5);
  assert.equal(out.maeR, 0.5);
  assert.equal(out.lastPrice, 102);
  assert.equal(out.sessionsHeld, 1);
});

/* ------------------------------------------------------------------- demo */
console.log('\ndemo engine');

test('the demo market covers the universe and is deterministic', () => {
  const first = buildDemo();
  const second = buildDemo();
  assert.equal(first.sparkMap.size, UNIVERSE.length + INDEX_SYMBOLS.length);
  assert.equal(first.charts.size, UNIVERSE.length);
  assert.equal(first.source, 'demo');
  const ctx = buildContext(first.sparkMap);
  assert.ok(ctx, 'demo fallback should carry index context');
  assert.equal(ctx.indexes.length, 3);
  assert.ok(ctx.benchmark);
  assert.ok(ctx.indexes.every(ix => !ix.missing && ix.spark.length > 10));
  const symbol = UNIVERSE[0].symbol;
  const a = first.charts.get(symbol);
  const b = second.charts.get(symbol);
  assert.equal(a.candles[0].c, b.candles[0].c);
  assert.equal(a.candles.length, b.candles.length);
});

test('every demo chart can be analyzed into a valid setup', () => {
  const demo = buildDemo();
  for (const stock of UNIVERSE) {
    const chart = demo.charts.get(stock.symbol);
    const row = {
      symbol: stock.symbol,
      side: chart.candles[chart.candles.length - 1].c >= chart.candles[0].c ? 'bull' : 'bear',
      score: 55,
      metrics: { efficiency: 50 },
    };
    const analysis = analyze(chart, row);
    const s = analysis.setup;
    const fail = message => { throw new Error(`${stock.symbol}: ${message}`); };
    if (!s) fail('missing setup');
    if (!Number.isFinite(s.entry) || !Number.isFinite(s.stop)) fail('non-numeric entry/stop');
    if (s.side === 'bull' && !(s.stop < s.entry)) fail('bull stop above entry');
    if (s.side === 'bear' && !(s.stop > s.entry)) fail('bear stop below entry');
    if (!s.targets || s.targets.length !== 2) fail('expected two targets');
    if (!s.levels || s.levels.length < 4) fail('expected at least four levels');
    if (!(s.rr > 0)) fail('R:R is not positive');
  }
});

/* -------------------------------------------------------- universe & provider */
console.log('\nuniverse & provider');

test('parseEquityCsv handles BOM, CRLF, quoted fields and series priority', () => {
  const csv = '\uFEFFSYMBOL,NAME OF COMPANY,SERIES,DATE OF LISTING\r\n'
    + 'SUZLON,"Suzlon Energy, Limited",EQ,01-JAN-2000\r\n'
    + 'SUZLON,Suzlon Energy Limited,BE,01-JAN-2000\r\n'
    + 'BAD SYMBOL,Bad Symbol,EQ,01-JAN-2000\r\n'
    + 'ARE&M,"Amara Raja Energy & Mobility Limited",EQ,01-JAN-2000\r\n'
    + 'BOSCH-HCIL,BOSCH HOME COMFORT INDIA LIMITED,BE,01-JAN-2000\r\n'
    + '\r\n';
  const rows = parseEquityCsv(csv);
  assert.equal(rows.length, 3);
  const bySym = new Map(rows.map(r => [r.symbol, r]));
  assert.equal(bySym.get('SUZLON').series, 'EQ');
  assert.equal(bySym.get('SUZLON').name, 'Suzlon Energy, Limited');
  assert.equal(bySym.get('ARE&M').series, 'EQ');
  assert.equal(bySym.get('BOSCH-HCIL').series, 'BE');
  assert.equal(bySym.has('BAD SYMBOL'), false);
  assert.deepEqual(parseEquityCsv(''), []);
});

test('cleanCompanyName strips the corporate suffix and uppercases', () => {
  assert.equal(cleanCompanyName('Suzlon Energy Limited'), 'SUZLON ENERGY');
  assert.equal(cleanCompanyName('  Mahindra   & Mahindra Ltd. '), 'MAHINDRA & MAHINDRA');
  assert.equal(cleanCompanyName('BSE Limited.'), 'BSE');
  assert.equal(cleanCompanyName('One 97 Communications Ltd'), 'ONE 97 COMMUNICATIONS');
  assert.equal(cleanCompanyName(''), '');
});

test('mergeUniverse lets baseline labels win and drops stale symbols', () => {
  const listed = [
    { symbol: 'SUZLON', name: 'Suzlon Energy Limited', series: 'EQ' },
    { symbol: 'HDFCBANK', name: 'HDFC Bank Limited', series: 'EQ' },
    { symbol: 'LTM', name: 'LTM Limited', series: 'EQ' },
    { symbol: 'TMCV', name: 'Tata Motors Limited', series: 'EQ' },
    { symbol: 'BOSCH-HCIL', name: 'BOSCH HOME COMFORT INDIA LIMITED', series: 'BE' },
  ];
  const merged = mergeUniverse(listed, STOCKS);
  const bySym = new Map(merged.map(s => [s.symbol, s]));
  assert.equal(bySym.get('HDFCBANK').name, 'HDFC BANK');
  assert.equal(bySym.get('HDFCBANK').sector, 'BANK');
  assert.equal(bySym.get('SUZLON').name, 'SUZLON ENERGY');
  assert.equal(bySym.get('SUZLON').sector, 'NSE LISTED');
  assert.equal(bySym.get('SUZLON').yahoo, 'SUZLON.NS');
  assert.deepEqual(bySym.get('LTM').aliases, ['LTIM']);
  assert.equal(bySym.get('LTM').name, 'LTIM');
  assert.deepEqual(bySym.get('TMCV').aliases, ['TATAMOTORS']);
  assert.equal(bySym.get('BOSCH-HCIL').series, 'BE');
  assert.equal(bySym.has('LTIM'), false);
  assert.equal(bySym.has('GUJGASLTD'), false);
  assert.equal(bySym.has('SPICEJET'), false);
  assert.deepEqual(merged.map(s => s.symbol), [...merged.map(s => s.symbol)].sort());
  const fallback = mergeUniverse([], STOCKS);
  assert.equal(fallback.length, STOCKS.length);
  assert.ok(fallback.every(s => s.yahoo === `${s.symbol}.NS`));
});

test('resolveSymbol maps aliases, .NS suffixes and case', () => {
  assert.equal(normalizeSymbol(' ltim.ns '), 'LTM');
  const ltm = resolveSymbol('ltim');
  assert.equal(ltm.symbol, 'LTM');
  assert.equal(ltm.stock.symbol, 'LTM');
  assert.equal(resolveSymbol('tatamotors.ns').symbol, 'TMCV');
  assert.equal(resolveSymbol('hpcl').symbol, 'HINDPETRO');
  assert.equal(resolveSymbol('icicipruli').symbol, 'ICICILIFE');
  const suzlon = resolveSymbol('suzlon.ns');
  assert.equal(suzlon.symbol, 'SUZLON');
  assert.equal(suzlon.stock.sector, 'NSE LISTED');
  assert.equal(resolveSymbol('NOTREAL').stock, null);
  assert.ok(Object.keys(ALIASES).length >= 4);
});

test('the bundled NSE snapshot and live UNIVERSE are complete and sorted', () => {
  const raw = JSON.parse(fs.readFileSync(SNAPSHOT_FILE, 'utf8'));
  assert.ok(raw.rows.length >= 2000, `expected a full listed universe, got ${raw.rows.length}`);
  const snapSymbols = new Set(raw.rows.map(r => r[0]));
  assert.ok(snapSymbols.has('SUZLON'));
  assert.ok(snapSymbols.has('HDFCBANK'));
  assert.equal(UNIVERSE.length, raw.rows.length);
  assert.equal(getActiveUniverse(), UNIVERSE);
  assert.equal(getUniverseMeta().count, UNIVERSE.length);
  for (let i = 1; i < UNIVERSE.length; i++) {
    assert.ok(UNIVERSE[i - 1].symbol.localeCompare(UNIVERSE[i].symbol) <= 0);
  }
  assert.ok(UNIVERSE.every(s => s.yahoo === `${s.symbol}.NS`));
  const suzlon = UNIVERSE.find(s => s.symbol === 'SUZLON');
  assert.equal(suzlon.name, 'SUZLON ENERGY');
  assert.equal(suzlon.sector, 'NSE LISTED');
  const labelled = UNIVERSE.filter(s => s.sector !== 'NSE LISTED');
  assert.ok(labelled.length >= 230 && labelled.length <= 250);
});

test('provider batches 20 sparks and falls back from 5m to daily candles', () => {
  assert.equal(provider.SPARK_BATCH, 20);
  assert.deepEqual(provider.CHART_ATTEMPTS.map(a => `${a.range}/${a.interval}`), ['1d/5m', '5d/5m', '1mo/1d']);
  assert.equal(provider.CHART_ATTEMPTS[2].daily, true);
  assert.equal(provider.CHART_ATTEMPTS[0].daily, undefined);
  const url = provider.chartUrl('SUZLON.NS', provider.CHART_ATTEMPTS[2]);
  assert.match(url, /SUZLON\.NS\?interval=1d&range=1mo/);

  const day1 = Date.UTC(2026, 11, 14, 4, 0) / 1000; // 09:30 IST
  const day2 = Date.UTC(2026, 11, 15, 4, 0) / 1000;
  const json = {
    chart: {
      result: [{
        meta: { regularMarketPrice: 30, previousClose: 29 },
        timestamp: [day1, day1 + 300, day1 + 600, day2, day2 + 300, day2 + 600],
        indicators: {
          quote: [{
            open: [10, 10.2, 10.4, 11, 11.2, 11.4],
            high: [10.1, 10.3, 10.5, 11.1, 11.3, 11.5],
            low: [9.9, 10.1, 10.3, 10.9, 11.1, 11.3],
            close: [10, 10.2, 10.4, 11, 11.2, null],
            volume: [1, 1, 1, 1, 1, 1],
          }],
        },
      }],
    },
  };
  const intraday = provider.parseChart(json);
  assert.equal(intraday.daily, false);
  assert.equal(intraday.sessionDate, '2026-12-15');
  assert.equal(intraday.candles.length, 2);
  assert.equal(intraday.candles[0].c, 11);
  const daily = provider.parseChart(json, { daily: true });
  assert.equal(daily.daily, true);
  assert.equal(daily.sessionDate, '2026-12-15');
  assert.equal(daily.candles.length, 5);
  assert.equal(daily.candles[0].c, 10);
  assert.equal(provider.parseChart({ chart: { result: [] } }), null);
});

/* ------------------------------------------------------------------ report */
console.log('');
if (failures.length) {
  console.log(`${passed} passed, ${failures.length} failed\n`);
  for (const failure of failures) {
    console.log(`--- ${failure.name} ---`);
    console.log(failure.err.stack || failure.err.message);
  }
  process.exit(1);
}
console.log(`${passed} passed, 0 failed`);
