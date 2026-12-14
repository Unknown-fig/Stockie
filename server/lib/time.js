'use strict';

const IST_OFFSET_MIN = 330;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function pad(n) { return String(n).padStart(2, '0'); }

/** Wall-clock parts for a Date in Asia/Kolkata. */
function istParts(date = new Date()) {
  const shifted = new Date(date.getTime() + IST_OFFSET_MIN * 60000);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
    weekday: shifted.getUTCDay(),
    minutes: shifted.getUTCHours() * 60 + shifted.getUTCMinutes(),
    ymd: `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`,
    hhmm: `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`,
  };
}

/** IST date key for an epoch-seconds timestamp. */
function istDateKey(ts) {
  const shifted = new Date(ts * 1000 + IST_OFFSET_MIN * 60000);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

function istTimeLabel(ts) {
  const shifted = new Date(ts * 1000 + IST_OFFSET_MIN * 60000);
  return `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`;
}

function prettyDate(ymd) {
  if (!ymd) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** Next weekday 09:15 IST (holidays are not modelled). */
function nextOpen(nowParts = istParts()) {
  const d = new Date(Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day));
  for (let i = 0; i < 10; i++) {
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) {
      const todayOpen = wd === nowParts.weekday && nowParts.minutes < 555;
      if (i > 0 || todayOpen) {
        return { weekday: wd, label: WEEKDAYS[wd] };
      }
    }
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return { weekday: 1, label: 'Mon' };
}

/**
 * Market phase for the NSE equity session.
 * pre   09:00-09:15
 * open  09:15-15:30 on weekdays
 * closed otherwise (weekends, holidays are treated as closed once data stops moving)
 */
function marketState(now = new Date()) {
  const p = istParts(now);
  const weekend = p.weekday === 0 || p.weekday === 6;
  if (!weekend && p.minutes >= 555 && p.minutes < 930) {
    return {
      state: 'open',
      label: 'Market open',
      detail: 'Live · updates every minute',
      ist: p.hhmm,
      ymd: p.ymd,
      weekday: p.weekday,
    };
  }
  if (!weekend && p.minutes >= 540 && p.minutes < 555) {
    return {
      state: 'pre',
      label: 'Opens 09:15',
      detail: 'Pre-open · board settles after 09:20',
      ist: p.hhmm,
      ymd: p.ymd,
      weekday: p.weekday,
    };
  }
  const next = nextOpen(p);
  return {
    state: 'closed',
    label: `Closed · opens ${next.label}`,
    detail: weekend ? 'Weekend · showing the last session' : 'Showing the last completed session',
    ist: p.hhmm,
    ymd: p.ymd,
    weekday: p.weekday,
  };
}

function sessionProgress(candles) {
  if (!candles || !candles.length) return 0;
  return Math.min(1, Math.max(0, (candles.length * 5) / 375));
}

function clamp(v, lo, hi) { return Math.min(hi, Math.max(lo, v)); }

module.exports = {
  IST_OFFSET_MIN,
  WEEKDAYS,
  MONTHS,
  pad,
  istParts,
  istDateKey,
  istTimeLabel,
  prettyDate,
  marketState,
  sessionProgress,
  clamp,
};
