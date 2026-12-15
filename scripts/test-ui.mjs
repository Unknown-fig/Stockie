'use strict';

/**
 * Shared formatting tests. NSE quotes tick in paise, so every stock price
 * renders with exactly two decimals regardless of magnitude — never ₹216 or
 * ₹1,31,280. Pure helpers; no DOM and no browser.
 *
 *   npm test
 */

import assert from 'node:assert/strict';
import { price, num, pct, signed } from '../public/js/lib/ui.js';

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

test('price always keeps two decimals for sub-10, 100-999 and 1000+ quotes', () => {
  assert.equal(price(11.5), '11.50');
  assert.equal(price(216), '216.00');
  assert.equal(price(216.2), '216.20');
  assert.equal(price(216.02), '216.02');
  assert.equal(price(963.7), '963.70');
  assert.equal(price(2042.6), '2,042.60');
  assert.equal(price(131280), '1,31,280.00');
});

test('price uses Indian grouping without dropping paise on large quotes', () => {
  assert.equal(price(58000), '58,000.00');
  assert.equal(price(131280.55), '1,31,280.55');
  assert.equal(price(25900.6), '25,900.60');
  assert.equal(price(64081.75), '64,081.75');
});

test('price returns an em dash for missing or invalid values and handles zero', () => {
  assert.equal(price(null), '—');
  assert.equal(price(undefined), '—');
  assert.equal(price('nope'), '—');
  assert.equal(price(NaN), '—');
  assert.equal(price(0), '0.00');
});

test('non-price helpers keep their existing formats', () => {
  assert.equal(num(1234.5), '1,234.50');
  assert.equal(num(1246.8, 0), '1,247');
  assert.equal(pct(5.78), '+5.78%');
  assert.equal(pct(-0.12), '-0.12%');
  assert.equal(signed(1.03), '+1.03');
  assert.equal(signed(-0.42), '-0.42');
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) process.exit(1);
