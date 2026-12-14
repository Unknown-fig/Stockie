'use strict';

/**
 * Mobile gesture tests. Swipe classification, view neighbors, pull thresholds,
 * keyboard step and the one-time hint rule; no DOM and no browser.
 *
 *   npm test
 */

import assert from 'node:assert/strict';
import {
  SWIPE_MIN_DISTANCE, PULL_THRESHOLD,
  swipeDirection, neighborIndex, neighborView, pullProgress, pullLabel,
  viewStepForKey, shouldShowGestureHint,
} from '../public/js/lib/gestures.js';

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

test('a short drag is not a swipe', () => {
  assert.equal(swipeDirection({ x: 100, y: 100, t: 0 }, { x: 130, y: 100, t: 200 }), null);
  assert.equal(SWIPE_MIN_DISTANCE, 56);
});

test('a fast left drag is a left swipe', () => {
  assert.equal(swipeDirection({ x: 220, y: 300, t: 0 }, { x: 120, y: 304, t: 180 }), 'left');
});

test('a fast right drag is a right swipe', () => {
  assert.equal(swipeDirection({ x: 100, y: 300, t: 0 }, { x: 210, y: 292, t: 210 }), 'right');
});

test('a slow drag is rejected even when it is long', () => {
  assert.equal(swipeDirection({ x: 300, y: 300, t: 0 }, { x: 100, y: 300, t: 900 }), null);
});

test('a vertical drag is not a horizontal swipe', () => {
  assert.equal(swipeDirection({ x: 200, y: 400, t: 0 }, { x: 210, y: 260, t: 180 }), null);
});

test('a diagonal drag with too much vertical travel is rejected', () => {
  assert.equal(swipeDirection({ x: 300, y: 400, t: 0 }, { x: 180, y: 340, t: 180 }), null);
});

test('custom thresholds are respected', () => {
  assert.equal(swipeDirection({ x: 200, y: 100, t: 0 }, { x: 160, y: 100, t: 100 }), null);
  assert.equal(swipeDirection({ x: 200, y: 100, t: 0 }, { x: 160, y: 100, t: 100 }, { minDistance: 30 }), 'left');
  assert.equal(swipeDirection({ x: 200, y: 100, t: 0 }, { x: 100, y: 100, t: 100 }, { maxMs: 60 }), null);
});

test('missing or invalid coordinates return null', () => {
  assert.equal(swipeDirection(null, { x: 0, y: 0 }), null);
  assert.equal(swipeDirection({ x: 0, y: 0 }, null), null);
  assert.equal(swipeDirection({ x: 'a', y: 0 }, { x: 100, y: 0 }), null);
  assert.equal(swipeDirection({ x: 0, y: 0 }, { x: Infinity, y: 0 }), null);
});

test('neighborIndex moves one step and clamps at both ends', () => {
  assert.equal(neighborIndex(5, 2, 1), 3);
  assert.equal(neighborIndex(5, 2, -1), 1);
  assert.equal(neighborIndex(5, 0, -1), 0);
  assert.equal(neighborIndex(5, 4, 1), 4);
  assert.equal(neighborIndex(0, 0, 1), -1);
});

test('neighborView finds adjacent views without wrapping', () => {
  const views = ['pulse', 'picks', 'board'];
  assert.equal(neighborView(views, 'pulse', 1), 'picks');
  assert.equal(neighborView(views, 'picks', -1), 'pulse');
  assert.equal(neighborView(views, 'pulse', -1), 'pulse');
  assert.equal(neighborView(views, 'board', 1), 'board');
  assert.equal(neighborView(views, 'missing', 1), null);
});

test('pullProgress eases toward the threshold and arms at it', () => {
  const half = pullProgress(PULL_THRESHOLD / 2);
  assert.equal(half.progress, 0.5);
  assert.equal(half.armed, false);
  const armed = pullProgress(PULL_THRESHOLD);
  assert.equal(armed.progress, 1);
  assert.equal(armed.armed, true);
  assert.equal(pullProgress(-40).distance, 0);
  assert.equal(pullProgress(999).progress, 1);
});

test('pullLabel changes at the refresh threshold', () => {
  assert.equal(pullLabel(0), '');
  assert.equal(pullLabel(20), 'Pull to refresh');
  assert.equal(pullLabel(PULL_THRESHOLD), 'Release to refresh');
  assert.equal(pullLabel(PULL_THRESHOLD, 120), 'Pull to refresh');
});

test('brackets step views but other keys do not', () => {
  assert.equal(viewStepForKey(']'), 1);
  assert.equal(viewStepForKey('['), -1);
  assert.equal(viewStepForKey('ArrowRight'), 0);
  assert.equal(viewStepForKey('Escape'), 0);
});

test('the gesture hint only appears once on a narrow touch screen', () => {
  assert.equal(shouldShowGestureHint({ seen: false, coarse: true, width: 390 }), true);
  assert.equal(shouldShowGestureHint({ seen: true, coarse: true, width: 390 }), false);
  assert.equal(shouldShowGestureHint({ seen: false, coarse: false, width: 1440 }), false);
  assert.equal(shouldShowGestureHint({ seen: false, coarse: true, width: 1200 }), false);
  assert.equal(shouldShowGestureHint(), false);
});

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const { name, err } of failures) {
    console.error(`\n${name}\n${err.stack || err}`);
  }
  process.exit(1);
}
