'use strict';

/**
 * Money-flow estimate tests: close location, pressure, per-stock net flow,
 * totals, sorting, shared scale and display formatting; no DOM and no browser.
 *
 *   npm test
 */

import assert from 'node:assert/strict';
import {
  FLOW_WEIGHTS, closeLocation, flowPressure, flowForRow, buildMoneyFlow,
  formatFlowCr, describeFlowRow,
} from '../public/js/lib/moneyflow.js';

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

function row(overrides = {}) {
  return {
    symbol: 'TEST',
    name: 'Test Ltd',
    sector: 'TEST',
    price: 100,
    pct: 0,
    turnoverCr: 100,
    metrics: { rangePos: 50 },
    ...overrides,
  };
}

test('close location prefers the scored range position and clamps it', () => {
  assert.equal(closeLocation(row({ metrics: { rangePos: 100 } })), 1);
  assert.equal(closeLocation(row({ metrics: { rangePos: 0 } })), 0);
  assert.equal(closeLocation(row({ metrics: { rangePos: 25 } })), 0.25);
  assert.equal(closeLocation(row({ metrics: { rangePos: 140 } })), 1);
  assert.equal(closeLocation(row({ metrics: { rangePos: -20 } })), 0);
});

test('close location falls back to price against day high and low', () => {
  const r = row({ metrics: {}, price: 115, dayHigh: 120, dayLow: 100, pct: 3 });
  assert.equal(closeLocation(r), 0.75);
  assert.equal(closeLocation(row({ metrics: {}, price: 200, dayHigh: 120, dayLow: 100 })), 1);
  assert.equal(closeLocation(row({ metrics: {}, price: 50, dayHigh: 120, dayLow: 100 })), 0);
});

test('close location defaults to mid-range when inputs are unusable', () => {
  assert.equal(closeLocation(row({ metrics: {}, price: 100, dayHigh: 100, dayLow: 100 })), 0.5);
  assert.equal(closeLocation(row({ metrics: {}, price: null, dayHigh: 120, dayLow: 100 })), 0.5);
  assert.equal(closeLocation(null), 0.5);
  assert.equal(closeLocation(row({ metrics: { rangePos: 'nope' }, price: 'x' })), 0.5);
});

test('pressure runs from full inflow to full outflow', () => {
  assert.equal(FLOW_WEIGHTS.closeLocation, 0.6);
  assert.equal(FLOW_WEIGHTS.sessionMove, 0.4);
  assert.equal(FLOW_WEIGHTS.moveFullScalePct, 3);
  assert.equal(flowPressure(row({ pct: 3, metrics: { rangePos: 100 } })), 1);
  assert.equal(flowPressure(row({ pct: -3, metrics: { rangePos: 0 } })), -1);
  assert.equal(flowPressure(row({ pct: 0, metrics: { rangePos: 50 } })), 0);
});

test('pressure blends close location and session move', () => {
  // clv = 0, move = +0.5 -> 0.4 * 0.5
  assert.equal(flowPressure(row({ pct: 1.5, metrics: { rangePos: 50 } })), 0.2);
  // clv = 1, move = -1 -> 0.6 - 0.4
  assert.equal(flowPressure(row({ pct: -3, metrics: { rangePos: 100 } })), 0.2);
  // clv = -1, move = +1 -> -0.6 + 0.4
  assert.equal(flowPressure(row({ pct: 3, metrics: { rangePos: 0 } })), -0.2);
});

test('session move is capped at three percent', () => {
  assert.equal(flowPressure(row({ pct: 12, metrics: { rangePos: 50 } })), 0.4);
  assert.equal(flowPressure(row({ pct: -12, metrics: { rangePos: 50 } })), -0.4);
  assert.equal(flowPressure(row({ pct: 4, metrics: { rangePos: 100 } })), 1);
  assert.equal(flowPressure(null), 0);
});

test('a gap-up that closes at the low can still be estimated outflow', () => {
  const f = flowForRow(row({ symbol: 'GAPUP', pct: 5, metrics: { rangePos: 0 }, turnoverCr: 200 }));
  assert.ok(f.pressure < 0);
  assert.equal(f.side, 'out');
  assert.ok(f.netCr < 0);
  assert.equal(f.outflowCr, -f.netCr);
  assert.equal(f.inflowCr, 0);
  assert.equal(f.closeLocationPct, 0);
});

test('flowForRow splits turnover into inflow or outflow', () => {
  const inflow = flowForRow(row({ symbol: 'IN', pct: 3, metrics: { rangePos: 100 }, turnoverCr: 250 }));
  assert.equal(inflow.side, 'in');
  assert.equal(inflow.pressure, 1);
  assert.equal(inflow.netCr, 250);
  assert.equal(inflow.inflowCr, 250);
  assert.equal(inflow.outflowCr, 0);

  const outflow = flowForRow(row({ symbol: 'OUT', pct: -3, metrics: { rangePos: 0 }, turnoverCr: 80 }));
  assert.equal(outflow.side, 'out');
  assert.equal(outflow.netCr, -80);
  assert.equal(outflow.outflowCr, 80);
  assert.equal(outflow.inflowCr, 0);
});

test('flat and invalid rows are handled without NaN', () => {
  const flat = flowForRow(row({ symbol: 'FLAT', pct: 0, metrics: { rangePos: 50 }, turnoverCr: 90 }));
  assert.equal(flat.side, 'flat');
  assert.equal(flat.netCr, 0);
  assert.equal(flowForRow(row({ symbol: 'NOVOL', pct: 3, metrics: { rangePos: 100 }, turnoverCr: 0 })).side, 'flat');
  assert.equal(flowForRow(row({ symbol: 'BADVOL', pct: 3, metrics: { rangePos: 100 }, turnoverCr: -50 })).turnoverCr, 0);
  assert.equal(flowForRow(row({ symbol: 'NANVOL', pct: 3, metrics: { rangePos: 100 }, turnoverCr: 'x' })).netCr, 0);
  assert.equal(flowForRow(null), null);
  assert.equal(flowForRow({}), null);
});

test('buildMoneyFlow sorts each side and pairs the two lists', () => {
  const flow = buildMoneyFlow([
    row({ symbol: 'IN_SMALL', pct: 3, metrics: { rangePos: 100 }, turnoverCr: 20 }),
    row({ symbol: 'OUT_BIG', pct: -3, metrics: { rangePos: 0 }, turnoverCr: 150 }),
    row({ symbol: 'IN_BIG', pct: 3, metrics: { rangePos: 100 }, turnoverCr: 90 }),
    row({ symbol: 'FLAT', pct: 0, metrics: { rangePos: 50 }, turnoverCr: 30 }),
    row({ symbol: 'OUT_SMALL', pct: -3, metrics: { rangePos: 0 }, turnoverCr: 40 }),
  ]);
  assert.equal(flow.count, 5);
  assert.deepEqual(flow.inflow.map(f => f.symbol), ['IN_BIG', 'IN_SMALL']);
  assert.deepEqual(flow.outflow.map(f => f.symbol), ['OUT_BIG', 'OUT_SMALL']);
  assert.deepEqual(flow.flat.map(f => f.symbol), ['FLAT']);
  assert.equal(flow.pairCount, 2);
  assert.equal(flow.inflowCount, 2);
  assert.equal(flow.outflowCount, 2);
  assert.equal(flow.flatCount, 1);
});

test('tied stocks sort alphabetically', () => {
  const flow = buildMoneyFlow([
    row({ symbol: 'ZED', pct: 3, metrics: { rangePos: 100 }, turnoverCr: 50 }),
    row({ symbol: 'ALPHA', pct: 3, metrics: { rangePos: 100 }, turnoverCr: 50 }),
    row({ symbol: 'BETA', pct: -3, metrics: { rangePos: 0 }, turnoverCr: 50 }),
    row({ symbol: 'AA', pct: -3, metrics: { rangePos: 0 }, turnoverCr: 50 }),
  ]);
  assert.deepEqual(flow.inflow.map(f => f.symbol), ['ALPHA', 'ZED']);
  assert.deepEqual(flow.outflow.map(f => f.symbol), ['AA', 'BETA']);
});

test('buildMoneyFlow totals, shares and shared scale are exact', () => {
  const flow = buildMoneyFlow([
    row({ symbol: 'A', pct: 3, metrics: { rangePos: 100 }, turnoverCr: 100 }),
    row({ symbol: 'B', pct: -3, metrics: { rangePos: 0 }, turnoverCr: 50 }),
    row({ symbol: 'C', pct: 0, metrics: { rangePos: 50 }, turnoverCr: 20 }),
  ]);
  assert.equal(flow.inflowCr, 100);
  assert.equal(flow.outflowCr, 50);
  assert.equal(flow.netCr, 50);
  assert.equal(flow.turnoverCr, 170);
  assert.equal(flow.directionalCr, 150);
  assert.ok(Math.abs(flow.buySharePct - 66.6667) < 0.001);
  assert.ok(Math.abs(flow.sellSharePct - 33.3333) < 0.001);
  assert.equal(flow.maxAbsCr, 100);
});

test('maxAbsCr is shared across both sides', () => {
  const flow = buildMoneyFlow([
    row({ symbol: 'IN', pct: 3, metrics: { rangePos: 100 }, turnoverCr: 30 }),
    row({ symbol: 'OUT', pct: -3, metrics: { rangePos: 0 }, turnoverCr: 120 }),
  ]);
  assert.equal(flow.maxAbsCr, 120);
  assert.equal(Math.abs(flow.outflow[0].netCr) / flow.maxAbsCr, 1);
  assert.equal(flow.inflow[0].netCr / flow.maxAbsCr, 0.25);
});

test('net flow can be negative when sellers dominate', () => {
  const flow = buildMoneyFlow([
    row({ symbol: 'A', pct: -3, metrics: { rangePos: 0 }, turnoverCr: 100 }),
    row({ symbol: 'B', pct: -3, metrics: { rangePos: 0 }, turnoverCr: 20 }),
    row({ symbol: 'C', pct: 3, metrics: { rangePos: 100 }, turnoverCr: 10 }),
  ]);
  assert.equal(flow.inflowCr, 10);
  assert.equal(flow.outflowCr, 120);
  assert.equal(flow.netCr, -110);
  assert.ok(flow.buySharePct < 10);
});

test('empty and invalid input produce a safe empty dataset', () => {
  for (const input of [[], null, undefined, 'nope', [null, {}, 5]]) {
    const flow = buildMoneyFlow(input);
    assert.equal(flow.count, 0);
    assert.equal(flow.inflowCount + flow.outflowCount + flow.flatCount, 0);
    assert.equal(flow.netCr, 0);
    assert.equal(flow.maxAbsCr, 0);
    assert.equal(flow.buySharePct, 50);
    assert.equal(flow.pairCount, 0);
  }
});

test('all-neutral input keeps zero totals and a 50/50 split', () => {
  const flow = buildMoneyFlow([
    row({ symbol: 'A', pct: 0, metrics: { rangePos: 50 }, turnoverCr: 100 }),
    row({ symbol: 'B', pct: 0, metrics: { rangePos: 50 }, turnoverCr: 40 }),
  ]);
  assert.equal(flow.count, 2);
  assert.equal(flow.flatCount, 2);
  assert.equal(flow.directionalCr, 0);
  assert.equal(flow.turnoverCr, 140);
  assert.equal(flow.maxAbsCr, 0);
  assert.equal(flow.buySharePct, 50);
  assert.equal(flow.pairCount, 0);
});

test('formatFlowCr handles signs, units, rounding and Indian grouping', () => {
  assert.equal(formatFlowCr(1240.4), '+₹1,240 cr');
  assert.equal(formatFlowCr(-841.6), '-₹842 cr');
  assert.equal(formatFlowCr(41230), '+₹41,230 cr');
  assert.equal(formatFlowCr(123456), '+₹1,23,456 cr');
  assert.equal(formatFlowCr(12.34), '+₹12.3 cr');
  assert.equal(formatFlowCr(5.5), '+₹5.5 cr');
  assert.equal(formatFlowCr(5), '+₹5 cr');
  assert.equal(formatFlowCr(0), '₹0 cr');
  assert.equal(formatFlowCr(0, { unit: false }), '0');
  assert.equal(formatFlowCr(-0.04, { unit: false }), '0');
  assert.equal(formatFlowCr(1240.4, { sign: false }), '₹1,240 cr');
  assert.equal(formatFlowCr(-980, { unit: false }), '-980');
  assert.equal(formatFlowCr(980, { unit: false }), '+980');
  assert.equal(formatFlowCr(null), '—');
  assert.equal(formatFlowCr('abc'), '—');
});

test('describeFlowRow explains direction, pressure and range position', () => {
  const f = flowForRow(row({ symbol: 'RELIANCE', name: 'Reliance', sector: 'OIL', pct: 3, metrics: { rangePos: 100 }, turnoverCr: 1200 }));
  const text = describeFlowRow(f);
  assert.match(text, /^RELIANCE · Reliance · OIL · est\. inflow \+₹1,200 cr/);
  assert.match(text, /turnover ₹1,200 cr/);
  assert.match(text, /buying pressure 100%/);
  assert.match(text, /move \+3\.00%/);
  assert.match(text, /closed at 100% of day range/);

  const sell = describeFlowRow(flowForRow(row({ symbol: 'X', pct: -1.5, metrics: { rangePos: 25 }, turnoverCr: 10 })));
  assert.match(sell, /est\. outflow/);
  assert.match(sell, /selling pressure/);
  assert.match(sell, /move -1\.50%/);
  assert.equal(describeFlowRow(null), '');
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const { name, err } of failures) {
    console.error(`\n${name}\n${err.stack || err}`);
  }
  process.exit(1);
}
