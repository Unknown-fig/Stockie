'use strict';

/**
 * Watchlist and alert tests. Pure data + a memory storage shim; no browser.
 *
 *   npm test
 */

import assert from 'node:assert/strict';
import {
  Watchlist, evaluateAlert, describeAlert, formatMetric, metricByKey, metricValue,
  METRICS, WATCH_LIMIT, ALERT_LIMIT,
} from '../public/js/lib/watchlist.js';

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

function memoryStorage() {
  const map = new Map();
  return {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, value),
  };
}

console.log('\nwatchlist alerts');

test('metrics expose the five supported conditions', () => {
  assert.deepEqual(METRICS.map(m => m.key), ['price', 'pct', 'rs', 'score', 'sweep']);
  assert.equal(metricByKey('rs').unit, 'pp');
  assert.equal(metricByKey('sweep').max, 100);
  assert.equal(metricByKey('nope'), null);
});

test('formatMetric signs moves and rounds scores', () => {
  assert.equal(formatMetric('price', 123.456), '123.46');
  assert.equal(formatMetric('pct', 2.345), '+2.35%');
  assert.equal(formatMetric('rs', -1.2), '-1.20pp');
  assert.equal(formatMetric('score', 72.6), '73');
  assert.equal(formatMetric('sweep', 72.6), '73');
  assert.equal(formatMetric('score', null), '—');
});

test('price alerts trigger at the level, above and below', () => {
  const above = { symbol: 'TCS', metric: 'price', op: 'above', value: 100 };
  assert.equal(evaluateAlert(above, { price: 100 }).triggered, true);
  assert.equal(evaluateAlert(above, { price: 99.99 }).triggered, false);
  const below = { ...above, op: 'below' };
  assert.equal(evaluateAlert(below, { price: 100 }).triggered, true);
  assert.equal(evaluateAlert(below, { price: 100.01 }).triggered, false);
});

test('move, RS, score and sweep conditions use the row values', () => {
  assert.equal(evaluateAlert({ metric: 'pct', op: 'above', value: 2 }, { pct: 2.1 }).triggered, true);
  assert.equal(evaluateAlert({ metric: 'rs', op: 'below', value: -0.5 }, { rs: -0.6 }).triggered, true);
  assert.equal(evaluateAlert({ metric: 'score', op: 'above', value: 70 }, { score: 70 }).triggered, true);
  const sweep = { sweep: { dir: 'bear', label: 'ORH', score: 74 } };
  assert.equal(metricValue(sweep, 'sweep'), 74);
  assert.equal(evaluateAlert({ metric: 'sweep', op: 'above', value: 70 }, sweep).triggered, true);
  assert.equal(evaluateAlert({ metric: 'sweep', op: 'above', value: 80 }, sweep).triggered, false);
  assert.equal(evaluateAlert({ metric: 'sweep', op: 'above', value: 10 }, { sweep: null }).reason, 'missing');
});

test('missing data and invalid metrics stay quiet', () => {
  assert.equal(evaluateAlert({ metric: 'price', op: 'above', value: 10 }, null).reason, 'missing');
  assert.equal(evaluateAlert({ metric: 'nope', op: 'above', value: 10 }, { price: 20 }).reason, 'invalid-metric');
  assert.equal(evaluateAlert({ metric: 'price', op: 'above', value: 'x' }, { price: 20 }).reason, 'invalid-level');
});

test('describeAlert reads like a sentence', () => {
  assert.equal(describeAlert({ symbol: 'TCS', metric: 'price', op: 'above', value: 4000 }), 'Price above 4,000.00');
  assert.equal(describeAlert({ symbol: 'TCS', metric: 'rs', op: 'below', value: -1 }), 'Relative strength below -1.00pp');
  assert.equal(describeAlert({ symbol: 'TCS', metric: 'sweep', op: 'above', value: 70 }), 'Sweep quality above 70');
});

test('watchlist toggles, persists and caps names', () => {
  const storage = memoryStorage();
  const watch = new Watchlist(storage);
  assert.equal(watch.toggle('tcs'), true);
  assert.equal(watch.has('TCS'), true);
  assert.deepEqual(watch.symbols, ['TCS']);
  const restored = new Watchlist(storage);
  assert.equal(restored.has('TCS'), true);
  assert.equal(watch.toggle('TCS'), false);
  assert.equal(watch.has('TCS'), false);

  const small = new Watchlist(memoryStorage());
  for (let i = 0; i < WATCH_LIMIT; i++) small.toggle(`S${i}`);
  assert.throws(() => small.toggle('ONE-MORE'), /capped/);
});

test('alerts validate, reject duplicates and survive a reload', () => {
  const storage = memoryStorage();
  const watch = new Watchlist(storage);
  assert.throws(() => watch.addAlert({ symbol: '', metric: 'price', op: 'above', value: 1 }), /contract/);
  assert.throws(() => watch.addAlert({ symbol: 'TCS', metric: 'price', op: 'above', value: 'x' }), /numeric/);
  assert.throws(() => watch.addAlert({ symbol: 'TCS', metric: 'score', op: 'above', value: 120 }), /cannot be above/);
  const alert = watch.addAlert({ symbol: 'tcs', metric: 'price', op: 'above', value: 4000 });
  assert.equal(alert.status, 'active');
  assert.equal(alert.symbol, 'TCS');
  assert.throws(() => watch.addAlert({ symbol: 'TCS', metric: 'price', op: 'above', value: 4000 }), /identical/);

  const restored = new Watchlist(storage);
  assert.equal(restored.alerts.length, 1);
  assert.equal(restored.alerts[0].value, 4000);
});

test('evaluate fires once, records the value and can be re-armed', () => {
  const watch = new Watchlist(memoryStorage());
  const alert = watch.addAlert({ symbol: 'TCS', metric: 'price', op: 'above', value: 4000 });
  const rows = new Map([['TCS', { symbol: 'TCS', price: 4010 }]]);
  const first = watch.evaluate(rows);
  assert.equal(first.length, 1);
  assert.equal(first[0].value, 4010);
  assert.equal(watch.alerts[0].status, 'triggered');
  assert.equal(watch.evaluate(rows).length, 0, 'a triggered alert must not repeat');
  assert.equal(watch.rearmAlert(alert.id), true);
  assert.equal(watch.alerts[0].status, 'active');
  assert.equal(watch.evaluate(rows).length, 1, 're-armed alert fires again');
  assert.equal(watch.clearTriggered(), 1);
  assert.equal(watch.alerts.length, 0);
});

test('evaluate leaves alerts quiet when the row is missing', () => {
  const watch = new Watchlist(memoryStorage());
  watch.addAlert({ symbol: 'TCS', metric: 'price', op: 'above', value: 4000 });
  assert.equal(watch.evaluate(new Map()).length, 0);
  assert.equal(watch.alerts[0].status, 'active');
});

test('alert list caps at the documented limit', () => {
  const watch = new Watchlist(memoryStorage());
  for (let i = 0; i < ALERT_LIMIT; i++) {
    watch.addAlert({ symbol: 'TCS', metric: 'price', op: 'above', value: 1000 + i });
  }
  assert.throws(() => watch.addAlert({ symbol: 'TCS', metric: 'price', op: 'above', value: 9999 }), /capped/);
});

const failed = failures.length;
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) {
  for (const { name, err } of failures) console.error(`\n${name}\n${err.stack}`);
  process.exit(1);
}
