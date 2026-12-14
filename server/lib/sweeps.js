'use strict';

const { atrSeries, clamp, findSwings, r2 } = require('./indicators');
const { istTimeLabel } = require('./time');

/**
 * Liquidity-sweep detector.
 *
 * A sweep is a single 5-minute candle that trades through a tracked level and
 * closes back on the side it came from: a wick above a high that closes below
 * it, or a wick below a low that closes above it. The level must have been
 * visible before the candle - the first 15 minutes of the session, or a swing
 * that was confirmed at least two bars earlier. A level is consumed by its
 * first sweep, and by any close through it (which is a breakout, not a sweep).
 *
 * Nothing here predicts direction. It marks where resting orders were taken
 * and whether price accepted the move or rejected it.
 */

const MAX_SWEEPS = 12;
const MIN_SCORE = 40;
const OPENING_BARS = 3;

function rangeOf(candles) {
  let high = -Infinity;
  let low = Infinity;
  for (const c of candles) {
    if (Number.isFinite(c.h) && c.h > high) high = c.h;
    if (Number.isFinite(c.l) && c.l < low) low = c.l;
  }
  return { high, low };
}

function followThrough(candles, index, dir) {
  const sweep = candles[index];
  const end = Math.min(candles.length - 1, index + 3);
  for (let i = index + 1; i <= end; i++) {
    if (dir === 'bear' && candles[i].c < sweep.l) return true;
    if (dir === 'bull' && candles[i].c > sweep.h) return true;
  }
  return false;
}

function scoreSweep({ pierce, closeBack, closePosition, bodyReject, opening, follow, atr }) {
  if (!(atr > 0)) return 0;
  const piercePoints = clamp(pierce / (atr * 0.8), 0, 1) * 26;
  const closePoints = clamp(closeBack / (atr * 0.8), 0, 1) * 20;
  const rejectionPoints = clamp(closePosition, 0, 1) * 20;
  const bodyPoints = bodyReject ? 8 : 0;
  const refPoints = opening ? 7 : 4;
  const followPoints = follow ? 10 : 0;
  return Math.round(clamp(20 + piercePoints + closePoints + rejectionPoints + bodyPoints + refPoints + followPoints, 0, 99));
}

/**
 * Scan finished OHLC candles for stop runs. `atr` may be supplied as an array
 * aligned to the candles (the order-block engine already has one); otherwise a
 * Wilder ATR is computed locally.
 */
function detectSweeps(candles, options = {}) {
  if (!Array.isArray(candles) || candles.length < 4) return [];

  const atrValues = Array.isArray(options.atr) && options.atr.length === candles.length
    ? options.atr
    : atrSeries(candles, 14);
  const swings = Array.isArray(options.swings) ? options.swings : findSwings(candles, 2);
  const n = candles.length;
  const atrAt = i => atrValues[i] || atrValues[atrValues.length - 1] || candles[i].c * 0.005;

  const opening = rangeOf(candles.slice(0, Math.min(OPENING_BARS, n)));
  const refs = [];
  if (Number.isFinite(opening.high)) {
    refs.push({
      kind: 'opening range high', label: 'ORH', dir: 'bear', price: opening.high, opening: true,
    });
  }
  if (Number.isFinite(opening.low)) {
    refs.push({
      kind: 'opening range low', label: 'ORL', dir: 'bull', price: opening.low, opening: true,
    });
  }

  const swingRefs = swings
    .filter(s => Number.isFinite(s.price) && s.price > 0)
    .map(s => ({
      kind: s.type === 'high' ? 'swing high' : 'swing low',
      label: s.type === 'high' ? 'SWING H' : 'SWING L',
      dir: s.type === 'high' ? 'bear' : 'bull',
      price: s.price,
      opening: false,
      at: s.i + 3,
      swing: s.i,
    }))
    .filter(s => s.at < n)
    .sort((a, b) => a.at - b.at || a.swing - b.swing);

  const active = [];
  const found = [];
  let swingCursor = 0;

  for (let i = OPENING_BARS; i < n; i++) {
    const candle = candles[i];
    if (i === OPENING_BARS) active.push(...refs);
    while (swingCursor < swingRefs.length && swingRefs[swingCursor].at <= i) {
      active.push(swingRefs[swingCursor++]);
    }

    for (const ref of active) {
      if (ref.dir === 'bear' ? candle.c > ref.price : candle.c < ref.price) ref.dead = true;
    }

    const atr = atrAt(i);
    const minPierce = Math.max(atr * 0.08, candle.c * 0.0004);
    const range = candle.h - candle.l;
    const hits = [];

    for (const ref of active) {
      if (ref.dead) continue;
      if (range <= 0) continue;
      let pierce;
      let closeBack;
      let closePosition;
      let bodyReject;
      if (ref.dir === 'bear') {
        pierce = candle.h - ref.price;
        closeBack = ref.price - candle.c;
        closePosition = (candle.h - candle.c) / range;
        bodyReject = candle.c < candle.o;
      } else {
        pierce = ref.price - candle.l;
        closeBack = candle.c - ref.price;
        closePosition = (candle.c - candle.l) / range;
        bodyReject = candle.c > candle.o;
      }
      if (pierce < minPierce || closeBack <= 0) continue;
      hits.push({ ref, pierce, closeBack, closePosition, bodyReject });
    }

    if (hits.length) {
      const byDir = new Map();
      for (const hit of hits) {
        const prev = byDir.get(hit.ref.dir);
        if (!prev) byDir.set(hit.ref.dir, hit);
        else {
          const a = scoreSweep({ ...prev, opening: prev.ref.opening, atr });
          const b = scoreSweep({ ...hit, opening: hit.ref.opening, atr });
          if (b > a) byDir.set(hit.ref.dir, hit);
        }
      }

      for (const hit of byDir.values()) {
        const follow = followThrough(candles, i, hit.ref.dir);
        const score = scoreSweep({
          pierce: hit.pierce,
          closeBack: hit.closeBack,
          closePosition: hit.closePosition,
          bodyReject: hit.bodyReject,
          opening: hit.ref.opening,
          follow,
          atr,
        });
        if (score >= MIN_SCORE) {
          found.push({
            idx: i,
            time: candle.t,
            timeLabel: istTimeLabel(candle.t),
            dir: hit.ref.dir,
            kind: hit.ref.kind,
            label: hit.ref.label,
            level: r2(hit.ref.price),
            pierce: r2(hit.pierce),
            pierceAtr: r2(hit.pierce / atr),
            closeBack: r2(hit.closeBack),
            closeBackAtr: r2(hit.closeBack / atr),
            closePosition: r2(clamp(hit.closePosition, 0, 1) * 100),
            bodyReject: hit.bodyReject,
            followThrough: follow,
            score,
          });
        }
      }

      for (const hit of hits) hit.ref.swept = true;
    }

    for (let k = active.length - 1; k >= 0; k--) {
      if (active[k].dead || active[k].swept) active.splice(k, 1);
    }
  }

  return found.slice(-MAX_SWEEPS).map(sw => ({ ...sw, age: n - 1 - sw.idx }));
}

/**
 * The most recent sweep, if it is still recent enough to be actionable. The
 * board carries this summary so badges, the radar and the sweep-quality alert
 * do not need the full event list.
 */
function summarizeSweeps(sweeps, options = {}) {
  const maxAge = Number.isFinite(options.maxAge) ? options.maxAge : 24;
  if (!Array.isArray(sweeps) || !sweeps.length) return null;
  let latest = sweeps[0];
  for (const sw of sweeps) {
    if (sw.idx > latest.idx || (sw.idx === latest.idx && sw.score > latest.score)) latest = sw;
  }
  if (!Number.isFinite(latest.age) || latest.age > maxAge) return null;
  return {
    idx: latest.idx,
    time: latest.time,
    timeLabel: latest.timeLabel,
    dir: latest.dir,
    kind: latest.kind,
    label: latest.label,
    level: latest.level,
    age: latest.age,
    score: latest.score,
    followThrough: latest.followThrough,
  };
}

module.exports = { detectSweeps, summarizeSweeps, MAX_SWEEPS, MIN_SCORE };
