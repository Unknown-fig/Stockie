/* Stockie — touch gesture helpers.
 *
 * Pure geometry and sequencing so the mobile navigation rules can be tested
 * without a browser. The DOM wiring in app.js decides where a gesture may
 * start; these helpers only answer "was that a swipe?", "which view is next?"
 * and "has the pull passed the refresh threshold?".
 */

export const SWIPE_MIN_DISTANCE = 56;
export const SWIPE_MAX_VERTICAL = 46;
export const SWIPE_MAX_MS = 700;
export const PULL_THRESHOLD = 72;

function finite(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function swipeDirection(start, end, options = {}) {
  if (!start || !end) return null;
  const x1 = finite(start.x);
  const y1 = finite(start.y);
  const x2 = finite(end.x);
  const y2 = finite(end.y);
  if (x1 == null || y1 == null || x2 == null || y2 == null) return null;

  const minDistance = options.minDistance == null ? SWIPE_MIN_DISTANCE : Number(options.minDistance);
  const maxVertical = options.maxVertical == null ? SWIPE_MAX_VERTICAL : Number(options.maxVertical);
  const maxMs = options.maxMs == null ? SWIPE_MAX_MS : Number(options.maxMs);
  if (!(minDistance > 0) || !(maxVertical > 0) || !(maxMs > 0)) return null;

  const dx = x2 - x1;
  const dy = y2 - y1;
  const t1 = finite(start.t);
  const t2 = finite(end.t);
  const elapsed = t1 != null && t2 != null ? t2 - t1 : null;
  if (elapsed != null && elapsed > maxMs) return null;
  if (elapsed != null && elapsed < 0) return null;

  if (Math.abs(dx) < minDistance) return null;
  if (Math.abs(dy) > maxVertical) return null;
  if (Math.abs(dy) > Math.abs(dx) * 0.75) return null;
  return dx < 0 ? 'left' : 'right';
}

export function neighborIndex(length, index, step) {
  const count = Math.max(0, Math.trunc(Number(length) || 0));
  if (!count) return -1;
  const current = Math.max(0, Math.min(count - 1, Math.trunc(Number(index) || 0)));
  const move = Math.trunc(Number(step) || 0);
  if (!move) return current;
  return Math.max(0, Math.min(count - 1, current + Math.sign(move)));
}

export function neighborView(views, current, step) {
  const list = Array.isArray(views) ? views : [];
  const index = list.indexOf(current);
  if (index < 0) return null;
  const next = neighborIndex(list.length, index, step);
  return next < 0 ? null : list[next];
}

export function pullProgress(distance, threshold = PULL_THRESHOLD) {
  const d = Math.max(0, Number(distance) || 0);
  const t = Math.max(1, Number(threshold) || PULL_THRESHOLD);
  return {
    distance: d,
    progress: Math.min(1, d / t),
    armed: d >= t,
  };
}

export function pullLabel(distance, threshold = PULL_THRESHOLD) {
  const { armed } = pullProgress(distance, threshold);
  if (armed) return 'Release to refresh';
  return Number(distance) > 8 ? 'Pull to refresh' : '';
}

export function viewStepForKey(key) {
  if (key === ']') return 1;
  if (key === '[') return -1;
  return 0;
}

export function shouldShowGestureHint({ seen = false, coarse = false, width = 0 } = {}) {
  return !seen && coarse && Number(width) > 0 && Number(width) <= 900;
}
