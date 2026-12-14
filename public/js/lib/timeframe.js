/* Stockie — aggregate 5-minute sessions into higher timeframes and read trend. */

export const TIMEFRAMES = [
  { key: '5m', minutes: 5, label: '5m' },
  { key: '15m', minutes: 15, label: '15m' },
  { key: '30m', minutes: 30, label: '30m' },
  { key: '60m', minutes: 60, label: '60m' },
];

export function timeframeByKey(key) {
  return TIMEFRAMES.find(tf => tf.key === key) || null;
}

/**
 * Aggregate one session's 5-minute candles into fixed buckets anchored at the
 * session's first candle. Partials at the end of a session are kept, because
 * the last bucket is usually the one being watched.
 */
export function aggregateBars(candles, minutes, sessionDate = null) {
  const out = [];
  if (!Array.isArray(candles) || !candles.length || !minutes) return out;
  const anchor = candles[0].t;
  const bucketSeconds = minutes * 60;
  let current = null;
  let index = null;
  for (const k of candles) {
    if (!k || !Number.isFinite(k.t) || !Number.isFinite(k.c)) continue;
    const bucket = Math.floor((k.t - anchor) / bucketSeconds);
    if (!current || bucket !== index) {
      if (current) out.push(current);
      index = bucket;
      current = {
        t: anchor + bucket * bucketSeconds,
        o: k.o, h: k.h, l: k.l, c: k.c, v: k.v || 0,
        sessionDate: sessionDate || k.sessionDate || null,
      };
    } else {
      current.h = Math.max(current.h, k.h);
      current.l = Math.min(current.l, k.l);
      current.c = k.c;
      current.v += k.v || 0;
    }
  }
  if (current) out.push(current);
  return out;
}

/** Aggregate every session in order; each session starts a fresh bucket grid. */
export function aggregateSessions(sessions, minutes) {
  const out = [];
  for (const session of sessions || []) {
    if (!session || !Array.isArray(session.candles)) continue;
    out.push(...aggregateBars(session.candles, minutes, session.date));
  }
  return out;
}

/** Exponential moving average; returns nulls until the first full window. */
export function ema(values, period) {
  const out = new Array(values.length).fill(null);
  if (!values.length || period <= 0 || values.length < period) return out;
  const k = 2 / (period + 1);
  let seed = 0;
  for (let i = 0; i < period; i++) seed += values[i];
  out[period - 1] = seed / period;
  for (let i = period; i < values.length; i++) out[i] = values[i] * k + out[i - 1] * (1 - k);
  return out;
}

const round = n => Math.round(n * 100) / 100;

/**
 * Direction of a candle series: price above a rising fast EMA and the fast EMA
 * above the slow one is up; the mirror is down; everything else is range.
 * With fewer than 21 bars, fall back to the net move so short demo sessions and
 * the first minutes of a replay still say something honest.
 */
export function trendOf(candles) {
  const list = (candles || []).filter(k => k && Number.isFinite(k.c));
  const closes = list.map(k => k.c);
  const bars = closes.length;
  if (bars < 3) return { dir: 'flat', bars, detail: 'not enough bars' };

  if (bars < 21) {
    const change = ((closes[bars - 1] - closes[0]) / closes[0]) * 100;
    const dir = change > 0.2 ? 'up' : change < -0.2 ? 'down' : 'flat';
    return {
      dir,
      bars,
      change: round(change),
      detail: `${bars} bars · ${change >= 0 ? '+' : ''}${change.toFixed(2)}% net`,
    };
  }

  const fast = ema(closes, 9);
  const slow = ema(closes, 21);
  const last = bars - 1;
  const f = fast[last];
  const s = slow[last];
  const prior = fast[Math.max(0, last - 3)];
  const slope = f - prior;
  const tolerance = closes[last] * 0.0002;
  const up = closes[last] > f && f > s && slope > tolerance;
  const down = closes[last] < f && f < s && slope < -tolerance;
  return {
    dir: up ? 'up' : down ? 'down' : 'flat',
    bars,
    change: round(((closes[last] - closes[0]) / closes[0]) * 100),
    fast: round(f),
    slow: round(s),
    slope: round(slope),
    detail: `close ${round(closes[last])} · EMA9 ${round(f)} · EMA21 ${round(s)}`,
  };
}

/** Trend at every timeframe, built from the same 5-minute session history. */
export function trendStack(sessions) {
  const raw = [];
  for (const session of sessions || []) {
    if (session && Array.isArray(session.candles)) raw.push(...session.candles);
  }
  return TIMEFRAMES.map(tf => {
    const candles = tf.minutes === 5 ? raw : aggregateSessions(sessions, tf.minutes);
    return { key: tf.key, label: tf.label, minutes: tf.minutes, candles: candles.length, ...trendOf(candles) };
  });
}

export function alignmentOf(stack) {
  const dirs = (stack || []).map(t => t.dir).filter(d => d === 'up' || d === 'down');
  if (!dirs.length) return { dir: 'flat', count: 0, total: 0 };
  const up = dirs.filter(d => d === 'up').length;
  const down = dirs.length - up;
  return {
    dir: up === dirs.length ? 'up' : down === dirs.length ? 'down' : 'mixed',
    count: Math.max(up, down),
    total: dirs.length,
  };
}
