'use strict';

/**
 * Screener tests. Pure filtering, sorting, presets and memory storage; no browser.
 *
 *   npm test
 */

import assert from 'node:assert/strict';
import {
  DEFAULT_QUERY, PRESETS, SORT_KEYS, MAX_SAVED, QUERY_KEY, SAVED_KEY,
  normalizeQuery, presetQuery, presetMatches, activeFilterCount,
  filterRows, sortRows, screenRows, summarize, ScreenerStore,
} from '../public/js/lib/screener.js';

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
    removeItem: key => map.delete(key),
    dump: () => map,
  };
}

const rows = [
  { symbol: 'ALPHA', name: 'Alpha Industries', sector: 'IT', side: 'bull', score: 72, pct: 2.4, rs: 1.2, turnoverCr: 150, choppy: false, eventRisk: false, pick: true, pickRank: 1, rank: 1, price: 100 },
  { symbol: 'BETA', name: 'Beta Bank', sector: 'BANK', side: 'bear', score: 61, pct: -1.8, rs: -0.9, turnoverCr: 30, choppy: false, eventRisk: false, pick: false, pickRank: null, rank: 4, price: 200 },
  { symbol: 'GAMMA', name: 'Gamma Metals', sector: 'METAL', side: 'bull', score: 0, pct: 0.2, rs: 0.1, turnoverCr: 300, choppy: true, eventRisk: false, pick: false, pickRank: null, rank: null, price: 50 },
  { symbol: 'DELTA', name: 'Delta Pharma', sector: 'PHARMA', side: 'bear', score: 48, pct: -0.4, rs: -0.2, turnoverCr: 10, choppy: false, eventRisk: true, pick: false, pickRank: null, rank: null, price: 300 },
  { symbol: 'EPSILON', name: 'Epsilon Energy', sector: 'ENERGY', side: 'bull', score: 55, pct: 0.9, rs: 0.3, turnoverCr: 90, choppy: false, eventRisk: false, pick: false, pickRank: null, rank: null, price: 400 },
  { symbol: 'ZETA', name: 'Zeta Auto', sector: 'AUTO', side: 'bull', score: 55, pct: 1.1, rs: null, turnoverCr: 60, choppy: false, eventRisk: false, pick: false, pickRank: null, rank: null, price: 500 },
];

const symbols = list => list.map(r => r.symbol);

console.log('\nscreener');

test('default query exposes every supported filter', () => {
  assert.deepEqual(Object.keys(DEFAULT_QUERY).sort(), [
    'dir', 'includeChoppy', 'includeEvent', 'minMove', 'minScore', 'minTurnover',
    'picksOnly', 'q', 'rs', 'sector', 'side', 'sort',
  ]);
  assert.equal(DEFAULT_QUERY.includeEvent, true);
  assert.equal(DEFAULT_QUERY.includeChoppy, false);
  assert.deepEqual(SORT_KEYS, ['score', 'move', 'rs', 'turnover', 'price', 'rank', 'symbol']);
});

test('normalizeQuery clamps, trims and rejects unknown values', () => {
  const q = normalizeQuery({
    q: '  tcs  ', side: 'sideways', sector: '  ', minScore: 140, minMove: -2,
    rs: 'up', minTurnover: 'abc', picksOnly: 'true', includeEvent: 'false',
    includeChoppy: 1, sort: 'nope', dir: 0,
  });
  assert.equal(q.q, 'tcs');
  assert.equal(q.side, 'all');
  assert.equal(q.sector, 'all');
  assert.equal(q.minScore, 100);
  assert.equal(q.minMove, 0);
  assert.equal(q.rs, 'any');
  assert.equal(q.minTurnover, 0);
  assert.equal(q.picksOnly, true);
  assert.equal(q.includeEvent, false);
  assert.equal(q.includeChoppy, true);
  assert.equal(q.sort, 'score');
  assert.equal(q.dir, -1);
});

test('symbol sort defaults to ascending, score to descending', () => {
  assert.equal(normalizeQuery({ sort: 'symbol' }).dir, 1);
  assert.equal(normalizeQuery({ sort: 'rank' }).dir, 1);
  assert.equal(normalizeQuery({ sort: 'score' }).dir, -1);
  assert.equal(normalizeQuery({ sort: 'symbol', dir: -1 }).dir, -1);
});

test('default screen hides choppy names but keeps event-risk names', () => {
  assert.deepEqual(symbols(filterRows(rows, DEFAULT_QUERY)), ['ALPHA', 'BETA', 'DELTA', 'EPSILON', 'ZETA']);
});

test('choppy and event toggles widen the universe independently', () => {
  assert.equal(filterRows(rows, { includeChoppy: true }).length, 6);
  assert.deepEqual(symbols(filterRows(rows, { includeEvent: false })), ['ALPHA', 'BETA', 'EPSILON', 'ZETA']);
  assert.deepEqual(symbols(filterRows(rows, { includeChoppy: true, includeEvent: false })), ['ALPHA', 'BETA', 'GAMMA', 'EPSILON', 'ZETA']);
});

test('picks-only returns exactly the published names', () => {
  assert.deepEqual(symbols(filterRows(rows, { picksOnly: true })), ['ALPHA']);
});

test('text search matches symbol, name and sector, case-insensitively', () => {
  assert.deepEqual(symbols(filterRows(rows, { q: 'alpha' })), ['ALPHA']);
  assert.deepEqual(symbols(filterRows(rows, { q: 'BANK' })), ['BETA']);
  assert.deepEqual(symbols(filterRows(rows, { q: 'energy' })), ['EPSILON']);
  assert.deepEqual(symbols(filterRows(rows, { q: 'nope' })), []);
});

test('side and sector narrow the list', () => {
  assert.deepEqual(symbols(filterRows(rows, { side: 'bear' })), ['BETA', 'DELTA']);
  assert.deepEqual(symbols(filterRows(rows, { sector: 'IT' })), ['ALPHA']);
});

test('score and absolute move thresholds are floors', () => {
  const out = filterRows(rows, { minScore: 55, minMove: 1 });
  assert.deepEqual(symbols(out), ['ALPHA', 'BETA', 'ZETA']);
});

test('RS modes separate outperformers from laggards', () => {
  assert.deepEqual(symbols(filterRows(rows, { rs: 'out' })), ['ALPHA', 'EPSILON']);
  assert.deepEqual(symbols(filterRows(rows, { rs: 'under' })), ['BETA', 'DELTA']);
});

test('turnover threshold reads the scanned crore value', () => {
  assert.deepEqual(symbols(filterRows(rows, { minTurnover: 100 })), ['ALPHA']);
  assert.deepEqual(symbols(filterRows(rows, { minTurnover: 100, includeChoppy: true })), ['ALPHA', 'GAMMA']);
});

test('sortRows orders by score, move, RS, turnover and symbol', () => {
  assert.deepEqual(symbols(sortRows(rows, 'score', -1)), ['ALPHA', 'BETA', 'EPSILON', 'ZETA', 'DELTA', 'GAMMA']);
  assert.deepEqual(symbols(sortRows(rows, 'move', -1)), ['ALPHA', 'BETA', 'ZETA', 'EPSILON', 'DELTA', 'GAMMA']);
  assert.deepEqual(symbols(sortRows(rows, 'rs', 1)), ['BETA', 'DELTA', 'GAMMA', 'EPSILON', 'ALPHA', 'ZETA']);
  assert.deepEqual(symbols(sortRows(rows, 'turnover', -1)), ['GAMMA', 'ALPHA', 'EPSILON', 'ZETA', 'BETA', 'DELTA']);
  assert.deepEqual(symbols(sortRows(rows, 'symbol', 1)), ['ALPHA', 'BETA', 'DELTA', 'EPSILON', 'GAMMA', 'ZETA']);
});

test('equal scores fall back to the symbol, not insertion order', () => {
  const out = sortRows(rows, 'score', -1);
  assert.deepEqual(symbols(out.filter(r => r.score === 55)), ['EPSILON', 'ZETA']);
});

test('screenRows filters and sorts without mutating the source', () => {
  const before = JSON.stringify(rows);
  const out = screenRows(rows, { side: 'bull', sort: 'score', dir: -1 });
  assert.deepEqual(symbols(out), ['ALPHA', 'EPSILON', 'ZETA']);
  assert.equal(JSON.stringify(rows), before);
});

test('summarize counts sides, picks, events, sectors and average score', () => {
  const summary = summarize(filterRows(rows, DEFAULT_QUERY));
  assert.deepEqual(summary, {
    count: 5, bulls: 3, bears: 2, picks: 1, events: 1, sectors: 5, avgScore: 58.2,
  });
  assert.deepEqual(summarize([]), {
    count: 0, bulls: 0, bears: 0, picks: 0, events: 0, sectors: 0, avgScore: null,
  });
});

test('activeFilterCount ignores sort and counts every real filter', () => {
  assert.equal(activeFilterCount(DEFAULT_QUERY), 0);
  assert.equal(activeFilterCount({ side: 'bear', minScore: 50, picksOnly: true }), 3);
  assert.equal(activeFilterCount({ includeEvent: false, includeChoppy: true }), 2);
  assert.equal(activeFilterCount({ sort: 'symbol', dir: 1 }), 0);
});

test('presets resolve to complete queries and match themselves', () => {
  const leaders = presetQuery('leaders');
  assert.equal(leaders.side, 'bull');
  assert.equal(leaders.minScore, 55);
  assert.equal(leaders.rs, 'out');
  assert.equal(leaders.includeEvent, false);
  assert.equal(presetMatches(leaders, PRESETS.find(p => p.key === 'leaders')), true);
  assert.equal(presetMatches({ ...leaders, q: 'TCS' }, PRESETS.find(p => p.key === 'leaders')), false);
  assert.deepEqual(presetQuery('unknown'), { ...DEFAULT_QUERY });
});

test('store loads defaults from empty or corrupt storage', () => {
  const store = new ScreenerStore(memoryStorage());
  assert.deepEqual(store.loadQuery(), { ...DEFAULT_QUERY });
  const broken = memoryStorage();
  broken.setItem(QUERY_KEY, '{not json');
  assert.deepEqual(new ScreenerStore(broken).loadQuery(), { ...DEFAULT_QUERY });
});

test('store persists the active query in normalized form', () => {
  const storage = memoryStorage();
  const store = new ScreenerStore(storage);
  const saved = store.saveQuery({ side: 'bear', minScore: 140, sort: 'symbol' });
  assert.equal(saved.minScore, 100);
  assert.equal(saved.dir, 1);
  assert.deepEqual(new ScreenerStore(storage).loadQuery(), saved);
});

test('saved screens add, update by name and remove', () => {
  const store = new ScreenerStore(memoryStorage());
  const first = store.saveScreen('  My   screen  ', { minScore: 50 });
  assert.equal(first.name, 'My screen');
  assert.equal(store.savedScreens().length, 1);
  const updated = store.saveScreen('my screen', { minScore: 70 });
  assert.equal(updated.id, first.id);
  assert.equal(store.savedScreens().length, 1);
  assert.equal(store.savedScreens()[0].query.minScore, 70);
  assert.equal(store.removeScreen(first.id), true);
  assert.equal(store.removeScreen(first.id), false);
  assert.equal(store.savedScreens().length, 0);
});

test('saved screens reject blank names and cap at the documented limit', () => {
  const store = new ScreenerStore(memoryStorage());
  assert.throws(() => store.saveScreen('   ', DEFAULT_QUERY), /name/);
  for (let i = 0; i < MAX_SAVED + 3; i++) store.saveScreen(`Screen ${i}`, { minScore: i });
  const list = store.savedScreens();
  assert.equal(list.length, MAX_SAVED);
  assert.equal(list[0].name, `Screen ${MAX_SAVED + 2}`);
  assert.equal(list[list.length - 1].name, 'Screen 3');
});

test('storage write failures never break the caller', () => {
  const store = new ScreenerStore({
    getItem: () => null,
    setItem: () => { throw new Error('quota'); },
  });
  assert.doesNotThrow(() => store.saveQuery(DEFAULT_QUERY));
  assert.equal(store.saveQuery(DEFAULT_QUERY).sort, 'score');
  assert.equal(store.removeScreen('nope'), false);
});

test('exported storage keys stay stable for existing browsers', () => {
  assert.equal(QUERY_KEY, 'stockie.screen.v1');
  assert.equal(SAVED_KEY, 'stockie.screen.saved.v1');
});

const failed = failures.length;
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) {
  for (const { name, err } of failures) console.error(`\n${name}\n${err.stack}`);
  process.exit(1);
}
