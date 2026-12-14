import {
  DEFAULT_SETTINGS, PaperBook, createTrade, riskPlan, sanitizeSettings, tradePnl, tradeR,
} from '../public/js/lib/paper.js';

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

function near(actual, expected, message) {
  if (Math.abs(actual - expected) > 0.011) throw new Error(`${message || 'expected'} ${expected}, got ${actual}`);
}

function memoryStorage() {
  const data = new Map();
  return {
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    removeItem: key => data.delete(key),
    dump: () => data,
  };
}

const base = { equity: 500000, riskPct: 1 };

ok('long sizing uses the risk budget in whole shares', () => {
  const plan = riskPlan({ ...base, side: 'bull', entry: 100, stop: 95, target: 110 });
  eq(plan.ok, true);
  near(plan.riskPerShare, 5);
  near(plan.riskAmount, 5000);
  eq(plan.qty, 1000);
  near(plan.position, 100000);
  near(plan.riskAtStop, 5000);
  near(plan.reward, 10000);
  near(plan.rr, 2);
  eq(plan.warnings.length, 0);
});

ok('short sizing mirrors the geometry', () => {
  const plan = riskPlan({ ...base, side: 'bear', entry: 200, stop: 205, target: 190 });
  eq(plan.ok, true);
  near(plan.riskPerShare, 5);
  eq(plan.qty, 1000);
  near(plan.reward, 10000);
  near(plan.rr, 2);
});

ok('quantity is capped by capital when the stop is tight', () => {
  const plan = riskPlan({ ...base, side: 'bull', entry: 400000, stop: 399000, target: 405000 });
  eq(plan.ok, true);
  eq(plan.qtyByRisk, 5);
  eq(plan.qtyByCapital, 1);
  eq(plan.qty, 1);
  eq(plan.cappedByCapital, true);
  assert(plan.warnings.some(w => w.includes('capped by capital')), 'should explain the capital cap');
});

ok('wrong-side stops are rejected for both directions', () => {
  const long = riskPlan({ ...base, side: 'bull', entry: 100, stop: 105 });
  const short = riskPlan({ ...base, side: 'bear', entry: 100, stop: 95 });
  eq(long.ok, false);
  assert(long.errors.some(e => e.includes('below entry')), 'long error');
  eq(short.ok, false);
  assert(short.errors.some(e => e.includes('above entry')), 'short error');
});

ok('targets on the wrong side are rejected', () => {
  const long = riskPlan({ ...base, side: 'bull', entry: 100, stop: 95, target: 90 });
  const short = riskPlan({ ...base, side: 'bear', entry: 100, stop: 105, target: 110 });
  eq(long.ok, false);
  eq(short.ok, false);
  assert(long.errors.some(e => e.includes('target must be above')), 'long target error');
  assert(short.errors.some(e => e.includes('target must be below')), 'short target error');
});

ok('an optional target leaves R:R unknown but still sizes the trade', () => {
  const plan = riskPlan({ ...base, side: 'bull', entry: 100, stop: 95 });
  eq(plan.ok, true);
  eq(plan.rr, null);
  eq(plan.reward, null);
  assert(plan.warnings.some(w => w.includes('Add a target')), 'target warning');
});

ok('sub-1.5R and high-risk plans warn without blocking', () => {
  const thin = riskPlan({ ...base, side: 'bull', entry: 100, stop: 95, target: 106 });
  const hot = riskPlan({ ...base, riskPct: 8, side: 'bull', entry: 100, stop: 95, target: 110 });
  eq(thin.ok, true);
  assert(thin.warnings.some(w => w.includes('1.5R')), 'thin R warning');
  eq(hot.ok, true);
  assert(hot.warnings.some(w => w.includes('5%')), 'risk warning');
});

ok('settings are clamped to sensible defaults', () => {
  eq(sanitizeSettings({}).equity, DEFAULT_SETTINGS.equity);
  eq(sanitizeSettings({ equity: -4, riskPct: 0 }).riskPct, DEFAULT_SETTINGS.riskPct);
  eq(sanitizeSettings({ equity: '250000', riskPct: '2' }).equity, 250000);
});

ok('createTrade normalises the symbol and validates quantity and target', () => {
  const trade = createTrade({ symbol: 'reliance.ns', side: 'bull', entry: 100, stop: 95, target: 110, qty: 10 });
  eq(trade.symbol, 'RELIANCE');
  eq(trade.status, 'open');
  let threw = 0;
  for (const bad of [
    { symbol: 'X', side: 'bull', entry: 100, stop: 95, qty: 1.5 },
    { symbol: 'X', side: 'bull', entry: 100, stop: 105, qty: 1 },
    { symbol: 'X', side: 'bull', entry: 100, stop: 95, target: 90, qty: 1 },
    { symbol: '', side: 'bull', entry: 100, stop: 95, qty: 1 },
  ]) {
    try { createTrade(bad); } catch (_) { threw++; }
  }
  eq(threw, 4);
});

ok('a long closes with the right P&L and R', () => {
  const storage = memoryStorage();
  const book = new PaperBook(storage);
  const trade = book.open({ symbol: 'AAA', side: 'bull', entry: 100, stop: 95, target: 120, qty: 100 });
  const closed = book.close(trade.id, 110, 'manual', '2026-12-11T10:00:00.000Z');
  eq(closed.status, 'closed');
  near(closed.pnl, 1000);
  near(closed.rMultiple, 2);
  eq(book.openTrades().length, 0);
  eq(book.closedTrades().length, 1);
});

ok('a short closes with the right P&L and R', () => {
  const storage = memoryStorage();
  const book = new PaperBook(storage);
  const trade = book.open({ symbol: 'BBB', side: 'bear', entry: 200, stop: 205, target: 180, qty: 50 });
  const closed = book.close(trade.id, 190);
  near(closed.pnl, 500);
  near(closed.rMultiple, 2);
  near(tradePnl(closed, 190), 500);
  near(tradeR(closed, 190), 2);
});

ok('marking closes at a crossed target and does not duplicate', () => {
  const storage = memoryStorage();
  const book = new PaperBook(storage);
  book.open({ symbol: 'AAA', side: 'bull', entry: 100, stop: 95, target: 110, qty: 10 });
  const closed = book.mark({ AAA: { price: 112 } }, '2026-12-11T10:05:00.000Z');
  eq(closed.length, 1);
  eq(closed[0].exitReason, 'target');
  near(closed[0].exit, 112);
  near(closed[0].pnl, 120);
  near(closed[0].mfe, 112);
  eq(book.mark({ AAA: { price: 120 } }).length, 0);
  eq(book.closedTrades().length, 1);
});

ok('marking closes a short at a crossed stop', () => {
  const storage = memoryStorage();
  const book = new PaperBook(storage);
  book.open({ symbol: 'BBB', side: 'bear', entry: 200, stop: 205, target: 180, qty: 10 });
  const closed = book.mark({ BBB: { price: 207 } });
  eq(closed.length, 1);
  eq(closed[0].exitReason, 'stop');
  near(closed[0].pnl, -70);
  near(closed[0].rMultiple, -1.4);
  near(closed[0].mae, 207);
});

ok('missing quotes leave an open trade untouched', () => {
  const storage = memoryStorage();
  const book = new PaperBook(storage);
  const trade = book.open({ symbol: 'CCC', side: 'bull', entry: 100, stop: 95, target: 110, qty: 10 });
  eq(book.mark({}).length, 0);
  eq(book.openTrades()[0].status, 'open');
  near(trade.last, 100);
});

ok('stats combine open risk, unrealised marks and closed outcomes', () => {
  const storage = memoryStorage();
  const book = new PaperBook(storage);
  book.open({ symbol: 'AAA', side: 'bull', entry: 100, stop: 95, target: 120, qty: 10 });
  const done = book.open({ symbol: 'BBB', side: 'bull', entry: 200, stop: 190, target: 220, qty: 5 });
  book.close(done.id, 220);
  book.mark({ AAA: { price: 103 } });
  const stats = book.stats();
  eq(stats.openCount, 1);
  eq(stats.closedCount, 1);
  near(stats.openRisk, 50);
  near(stats.unrealized, 30);
  near(stats.openR, 0.6);
  near(stats.realized, 100);
  near(stats.totalR, 2);
  near(stats.winRate, 100);
  near(stats.profitFactor, Infinity, 'profit factor with no losses');
});

ok('the book rehydrates settings and closed trades from storage', () => {
  const storage = memoryStorage();
  const first = new PaperBook(storage);
  first.updateSettings({ equity: 250000, riskPct: 2 });
  const trade = first.open({ symbol: 'AAA', side: 'bull', entry: 100, stop: 95, target: 110, qty: 10 });
  first.close(trade.id, 105, 'manual', '2026-12-11T10:00:00.000Z');

  const second = new PaperBook(storage);
  eq(second.settings.equity, 250000);
  eq(second.settings.riskPct, 2);
  eq(second.closedTrades().length, 1);
  const restored = second.closedTrades()[0];
  near(restored.exit, 105);
  near(restored.pnl, 50);
  near(restored.rMultiple, 1);
});

ok('malformed stored rows are dropped instead of poisoning the book', () => {
  const storage = memoryStorage();
  storage.setItem('stockie.paper.v1', JSON.stringify({
    settings: { equity: 'nope', riskPct: 1 },
    trades: [
      { symbol: 'AAA', side: 'bull', entry: 100, stop: 95, qty: 10, status: 'open' },
      { symbol: 'BAD', side: 'bull', entry: 100, stop: 101, qty: 10 },
      { symbol: 'BAD2', side: 'bear', entry: 100, stop: 99, qty: 10 },
      { symbol: 'BAD3', side: 'bull', entry: 100, stop: 95, qty: 0 },
      null,
    ],
  }));
  const book = new PaperBook(storage);
  eq(book.all().length, 1);
  eq(book.all()[0].symbol, 'AAA');
  eq(book.settings.equity, DEFAULT_SETTINGS.equity);
});

ok('clearClosed removes history but keeps open positions', () => {
  const storage = memoryStorage();
  const book = new PaperBook(storage);
  const open = book.open({ symbol: 'AAA', side: 'bull', entry: 100, stop: 95, qty: 10 });
  const done = book.open({ symbol: 'BBB', side: 'bull', entry: 200, stop: 190, qty: 5 });
  book.close(done.id, 210);
  eq(book.clearClosed(), 1);
  eq(book.closedTrades().length, 0);
  eq(book.openTrades().length, 1);
  eq(book.openTrades()[0].id, open.id);
});

ok('manual close rejects a bad price and a double close', () => {
  const storage = memoryStorage();
  const book = new PaperBook(storage);
  const trade = book.open({ symbol: 'AAA', side: 'bull', entry: 100, stop: 95, qty: 10 });
  let threw = 0;
  try { book.close(trade.id, 0); } catch (_) { threw++; }
  book.close(trade.id, 101);
  try { book.close(trade.id, 102); } catch (_) { threw++; }
  eq(threw, 2);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
