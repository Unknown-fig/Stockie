import {
  TIMEFRAMES, aggregateBars, aggregateSessions, ema, trendOf, trendStack, alignmentOf,
} from '../public/js/lib/timeframe.js';

let passed = 0;
let failed = 0;

function ok(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok  ' + name);
  } catch (err) {
    failed++;
    console.error('  FAIL ' + name + '\n       ' + err.message);
  }
}

function assert(cond, message) {
  if (!cond) throw new Error(message || 'assertion failed');
}

function eq(actual, expected, message) {
  if (actual !== expected) throw new Error(`${message || 'expected'} ${expected}, got ${actual}`);
}

const t0 = Date.UTC(2026, 11, 11, 3, 45) / 1000; // 09:15 IST
const bar = (i, o, h, l, c, v = 100) => ({ t: t0 + i * 300, o, h, l, c, v });

function session(date, count = 25) {
  const candles = [];
  for (let i = 0; i < count; i++) {
    const base = 100 + i * 0.4;
    candles.push(bar(i, base, base + 0.8, base - 0.6, base + 0.3, 100 + i));
  }
  return { date, candles };
}

ok('timeframes are exposed in ascending order', () => {
  eq(TIMEFRAMES.map(t => t.key).join(','), '5m,15m,30m,60m');
});

ok('15-minute buckets combine three 5-minute candles', () => {
  const candles = session('2026-12-11', 6).candles;
  const bars = aggregateBars(candles, 15, '2026-12-11');
  eq(bars.length, 2);
  eq(bars[0].o, candles[0].o);
  eq(bars[0].c, candles[2].c);
  eq(bars[0].h, Math.max(...candles.slice(0, 3).map(k => k.h)));
  eq(bars[0].l, Math.min(...candles.slice(0, 3).map(k => k.l)));
  eq(bars[0].v, 100 + 101 + 102);
  eq(bars[0].t, candles[0].t);
  eq(bars[1].t, candles[0].t + 900);
  eq(bars[1].sessionDate, '2026-12-11');
});

ok('a partial bucket at the close is kept', () => {
  const candles = session('2026-12-11', 25).candles;
  const bars = aggregateBars(candles, 60, '2026-12-11');
  eq(bars.length, 3);
  eq(bars[2].o, candles[24].o);
  eq(bars[2].c, candles[24].c);
});

ok('sessions reset the bucket grid instead of merging across days', () => {
  const sessions = [session('2026-12-10', 6), session('2026-12-11', 6)];
  const bars = aggregateSessions(sessions, 15);
  eq(bars.length, 4);
  eq(bars[2].t, sessions[1].candles[0].t);
  eq(bars[2].sessionDate, '2026-12-11');
});

ok('empty or malformed input does not throw', () => {
  eq(aggregateBars([], 15).length, 0);
  eq(aggregateBars(null, 15).length, 0);
  eq(aggregateSessions([{ date: 'x', candles: [] }, null], 15).length, 0);
});

ok('EMA seeds on the first full window and follows the series', () => {
  const values = [1, 2, 3, 4, 5, 6];
  const out = ema(values, 3);
  eq(out[0], null);
  eq(out[1], null);
  eq(out[2], 2);
  assert(out[5] > out[4] && out[4] > out[3], 'EMA should keep rising');
});

ok('a clean rising series reads up and a falling one reads down', () => {
  const rise = Array.from({ length: 40 }, (_, i) => ({ c: 100 + i }));
  const fall = rise.map(k => ({ c: 200 - k.c }));
  eq(trendOf(rise).dir, 'up');
  eq(trendOf(fall).dir, 'down');
});

ok('a flat, noisy series reads range', () => {
  const choppy = Array.from({ length: 40 }, (_, i) => ({ c: 100 + (i % 2 ? 0.05 : -0.05) }));
  eq(trendOf(choppy).dir, 'flat');
});

ok('short series fall back to the net move', () => {
  const short = Array.from({ length: 10 }, (_, i) => ({ c: 100 + i }));
  const trend = trendOf(short);
  eq(trend.dir, 'up');
  eq(trend.bars, 10);
  assert(trend.change > 0, 'change should be positive');
});

ok('trend stack covers every timeframe from the same history', () => {
  const sessions = [session('2026-12-10', 25), session('2026-12-11', 25)];
  const stack = trendStack(sessions);
  eq(stack.length, 4);
  eq(stack.map(t => t.key).join(','), '5m,15m,30m,60m');
  eq(stack[0].candles, 50);
  eq(stack[1].candles, 18);
  eq(stack[2].candles, 10);
  eq(stack[3].candles, 6);
  assert(stack.every(t => ['up', 'down', 'flat'].includes(t.dir)), 'every trend needs a direction');
});

ok('alignment reports full agreement and mixed reads', () => {
  const up = [{ dir: 'up' }, { dir: 'up' }, { dir: 'up' }];
  const mixed = [{ dir: 'up' }, { dir: 'down' }, { dir: 'flat' }];
  eq(alignmentOf(up).dir, 'up');
  eq(alignmentOf(up).count, 3);
  eq(alignmentOf(mixed).dir, 'mixed');
  eq(alignmentOf([]).dir, 'flat');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
