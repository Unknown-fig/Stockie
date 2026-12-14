'use strict';

/**
 * Signal ledger — records every published pick and grades it against the
 * sessions that follow. It is intentionally simple and conservative:
 *
 *  - a plan is only "filled" when a later 5-minute candle trades through Z;
 *  - if a bar touches both stop and target, the stop is assumed first;
 *  - a plan that never fills in 5 sessions expires unfilled;
 *  - a filled plan still open after 10 sessions is closed at the last price.
 *
 * The ledger is server-local JSON. No accounts, no external database.
 */

const fs = require('fs');
const path = require('path');
const provider = require('./provider');
const { UNIVERSE } = require('./universe');

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const LEDGER_FILE = path.join(DATA_DIR, 'ledger.json');
const MAX_ENTRIES = 180;
const MAX_GRADE_SYMBOLS = 40;
const GRADE_TTL_MS = 4 * 60 * 1000;
const MAX_WAIT_SESSIONS = 5;
const MAX_HOLD_SESSIONS = 10;

let data = load();
let lastGradeAt = 0;
let grading = false;

function freshData() {
  return { version: 1, createdAt: new Date().toISOString(), updatedAt: null, entries: [] };
}

function load() {
  try {
    if (!fs.existsSync(LEDGER_FILE)) return freshData();
    const raw = JSON.parse(fs.readFileSync(LEDGER_FILE, 'utf8'));
    if (!raw || !Array.isArray(raw.entries)) return freshData();
    return {
      version: 1,
      createdAt: raw.createdAt || new Date().toISOString(),
      updatedAt: raw.updatedAt || null,
      entries: raw.entries.filter(e => e && e.symbol && e.entry != null && e.stop != null),
    };
  } catch (_) {
    return freshData();
  }
}

function save() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    data.updatedAt = new Date().toISOString();
    const tmp = LEDGER_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 0));
    fs.renameSync(tmp, LEDGER_FILE);
  } catch (err) {
    console.error('[ledger] save failed:', err.message);
  }
}

function iso(ts) {
  return new Date(ts * 1000).toISOString();
}

function r2(n) {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : null;
}

function planR(entry, exit) {
  const risk = Math.abs(entry.entry - entry.stop);
  if (!risk || !Number.isFinite(exit)) return null;
  const reward = entry.side === 'bear' ? entry.entry - exit : exit - entry.entry;
  return r2(reward / risk);
}

/* ------------------------------------------------------------------ record */
function recordSession(sessionDate, picks, source = 'yahoo') {
  if (!sessionDate || !picks) return { added: 0, total: data.entries.length };
  const existing = new Set(data.entries.map(e => e.id));
  let added = 0;
  for (const side of ['bull', 'bear']) {
    for (const pick of picks[side] || []) {
      const setup = pick.analysis && pick.analysis.setup;
      if (!setup) continue;
      const id = `${sessionDate}:${side}:${pick.symbol}`;
      if (existing.has(id)) continue;
      const targets = (setup.targets || []).map(t => ({ label: t.label, price: t.price }));
      const target1 = targets[0] || null;
      data.entries.push({
        id,
        sessionDate,
        savedAt: new Date().toISOString(),
        source,
        symbol: pick.symbol,
        name: pick.name || '',
        sector: pick.sector || '',
        side,
        rank: pick.rank || null,
        percentile: pick.percentile != null ? pick.percentile : null,
        score: pick.score != null ? pick.score : null,
        rule: pick.rule || '',
        provisional: !!setup.provisional,
        entry: setup.entry,
        zoneBottom: setup.zoneBottom,
        zoneTop: setup.zoneTop,
        stop: setup.stop,
        targets,
        target1: target1 ? target1.price : null,
        target1Label: target1 ? target1.label : (side === 'bull' ? 'R1' : 'S1'),
        stopLabel: side === 'bull' ? 'S1' : 'R1',
        riskPct: setup.riskPct != null ? setup.riskPct : null,
        rr: setup.rr != null ? setup.rr : null,
        conviction: setup.conviction != null ? setup.conviction : null,
        status: 'waiting',
        filledAt: null,
        filledSession: null,
        exit: null,
        rMultiple: null,
        mfeR: null,
        maeR: null,
        lastPrice: null,
        lastCheckedAt: null,
        closedAt: null,
        closedSession: null,
        sessionsHeld: 0,
        reason: null,
      });
      existing.add(id);
      added++;
    }
  }

  if (added) {
    data.entries.sort((a, b) => b.sessionDate.localeCompare(a.sessionDate));
    if (data.entries.length > MAX_ENTRIES) data.entries = data.entries.slice(0, MAX_ENTRIES);
    save();
    console.log(`[ledger] recorded ${added} signal${added === 1 ? '' : 's'} for ${sessionDate}`);
  }
  return { added, total: data.entries.length };
}

/* ------------------------------------------------------------------- grade */
/**
 * Pure grading function: no disk, no network. Exported for tests and used by
 * gradeOpen() with provider history.
 */
function gradeEntry(entry, sessions, opts = {}) {
  const maxWait = opts.maxWaitSessions || MAX_WAIT_SESSIONS;
  const maxHold = opts.maxHoldSessions || MAX_HOLD_SESSIONS;
  const today = opts.today || null;
  const isBull = entry.side !== 'bear';
  const risk = Math.abs(entry.entry - entry.stop);
  const target = entry.target1 != null ? entry.target1 : null;

  const future = (sessions || [])
    .filter(s => s && s.date > entry.sessionDate && Array.isArray(s.candles) && s.candles.length)
    .sort((a, b) => a.date.localeCompare(b.date));

  const base = {
    lastCheckedAt: new Date().toISOString(),
    lastPrice: entry.lastPrice != null ? entry.lastPrice : null,
  };

  if (!future.length) {
    // No session after the signal yet. Keep waiting; if it is very old, expire.
    if (entry.status === 'waiting' && today && entry.sessionDate < today) {
      const days = Math.round((Date.parse(today) - Date.parse(entry.sessionDate)) / 86400000);
      if (days > 45) {
        return { ...base, status: 'expired', reason: 'history unavailable', closedAt: new Date().toISOString(), closedSession: today };
      }
    }
    return { ...base, status: entry.status === 'open' ? 'open' : 'waiting' };
  }

  let filled = false;
  let filledAt = null;
  let filledSession = null;
  let lastPrice = null;
  let mfe = 0;
  let mae = 0;
  let outcome = null;

  outer:
  for (const session of future) {
    for (const candle of session.candles) {
      if (!filled) {
        const touched = isBull ? candle.l <= entry.entry : candle.h >= entry.entry;
        if (!touched) {
          lastPrice = candle.c;
          continue;
        }
        filled = true;
        filledAt = iso(candle.t);
        filledSession = session.date;
      }

      const highR = isBull ? (candle.h - entry.entry) / risk : (entry.entry - candle.l) / risk;
      const lowR = isBull ? (entry.entry - candle.l) / risk : (candle.h - entry.entry) / risk;
      if (Number.isFinite(highR)) mfe = Math.max(mfe, highR);
      if (Number.isFinite(lowR)) mae = Math.max(mae, lowR);

      const stopHit = isBull ? candle.l <= entry.stop : candle.h >= entry.stop;
      const targetHit = target != null && (isBull ? candle.h >= target : candle.l <= target);

      // Conservative: if one candle spans both levels, count the stop first.
      if (stopHit) {
        outcome = {
          status: 'stopped',
          exit: entry.stop,
          rMultiple: -1,
          closedAt: iso(candle.t),
          closedSession: session.date,
        };
        break outer;
      }
      if (targetHit) {
        outcome = {
          status: 'target',
          exit: target,
          rMultiple: planR(entry, target),
          closedAt: iso(candle.t),
          closedSession: session.date,
        };
        break outer;
      }
      lastPrice = candle.c;
    }
    if (outcome) break;
  }

  if (!filled) {
    const expired = future.length >= maxWait;
    return {
      ...base,
      status: expired ? 'expired' : 'waiting',
      lastPrice: lastPrice != null ? r2(lastPrice) : base.lastPrice,
      reason: expired ? 'not filled in ' + maxWait + ' sessions' : null,
      closedAt: expired ? new Date().toISOString() : null,
      closedSession: expired ? future[future.length - 1].date : null,
      rMultiple: null,
      mfeR: null,
      maeR: null,
      sessionsHeld: 0,
    };
  }

  const sessionsHeld = future.filter(s => s.date >= filledSession).length;
  if (!outcome && sessionsHeld >= maxHold) {
    outcome = {
      status: 'expired',
      exit: lastPrice,
      rMultiple: planR(entry, lastPrice),
      closedAt: new Date().toISOString(),
      closedSession: future[future.length - 1].date,
      reason: 'open after ' + maxHold + ' sessions',
    };
  }

  return {
    ...base,
    status: outcome ? outcome.status : 'open',
    filledAt,
    filledSession,
    exit: outcome ? r2(outcome.exit) : null,
    rMultiple: outcome ? (outcome.rMultiple != null ? outcome.rMultiple : planR(entry, outcome.exit)) : null,
    mfeR: r2(mfe),
    maeR: r2(mae),
    lastPrice: lastPrice != null ? r2(lastPrice) : base.lastPrice,
    sessionsHeld,
    closedAt: outcome ? outcome.closedAt : null,
    closedSession: outcome ? outcome.closedSession : null,
    reason: outcome ? outcome.reason || null : null,
  };
}

/* ------------------------------------------------------------------- grade */
async function gradeOpen() {
  if (grading) return { skipped: true };
  const open = data.entries.filter(e => e.status === 'waiting' || e.status === 'open');
  if (!open.length) {
    lastGradeAt = Date.now();
    return { graded: 0, symbols: 0 };
  }

  grading = true;
  try {
    const symbols = [...new Set(open.map(e => e.symbol))]
      .sort((a, b) => {
        const ea = open.find(x => x.symbol === a);
        const eb = open.find(x => x.symbol === b);
        return (eb ? eb.sessionDate : '').localeCompare(ea ? ea.sessionDate : '');
      })
      .slice(0, MAX_GRADE_SYMBOLS);

    let changed = false;
    let graded = 0;

    await mapLimit(symbols, 2, async symbol => {
      const stock = UNIVERSE.find(s => s.symbol === symbol);
      if (!stock) return;
      let history;
      try {
        history = await provider.getHistory(stock.yahoo, { range: '1mo', maxAge: GRADE_TTL_MS });
      } catch (_) {
        return;
      }
      if (!history || !history.sessions || !history.sessions.length) return;
      const today = history.sessions[history.sessions.length - 1].date;
      for (const entry of data.entries) {
        if (entry.symbol !== symbol) continue;
        if (entry.status !== 'waiting' && entry.status !== 'open') continue;
        const patch = gradeEntry(entry, history.sessions, { today });
        if (!patch) continue;
        const before = JSON.stringify({
          status: entry.status, filledAt: entry.filledAt, exit: entry.exit,
          rMultiple: entry.rMultiple, sessionsHeld: entry.sessionsHeld,
        });
        Object.assign(entry, patch);
        const after = JSON.stringify({
          status: entry.status, filledAt: entry.filledAt, exit: entry.exit,
          rMultiple: entry.rMultiple, sessionsHeld: entry.sessionsHeld,
        });
        if (before !== after) changed = true;
        graded++;
      }
    });

    if (changed) save();
    lastGradeAt = Date.now();
    return { graded, symbols: symbols.length };
  } finally {
    grading = false;
  }
}

/* ------------------------------------------------------------------- stats */
function computeStats(entries) {
  const closed = entries
    .filter(e => ['target', 'stopped', 'expired'].includes(e.status) && e.rMultiple != null)
    .sort((a, b) => String(a.closedAt || '').localeCompare(String(b.closedAt || '')));
  const wins = closed.filter(e => e.rMultiple > 0);
  const losses = closed.filter(e => e.rMultiple < 0);
  const scratch = closed.filter(e => e.rMultiple === 0);
  const totalR = closed.reduce((s, e) => s + e.rMultiple, 0);
  const grossWin = wins.reduce((s, e) => s + e.rMultiple, 0);
  const grossLoss = Math.abs(losses.reduce((s, e) => s + e.rMultiple, 0));

  let cum = 0;
  let peak = 0;
  let maxDD = 0;
  const equity = closed.map(e => {
    cum += e.rMultiple;
    peak = Math.max(peak, cum);
    maxDD = Math.max(maxDD, peak - cum);
    return { date: e.closedAt, symbol: e.symbol, r: e.rMultiple, cumR: r2(cum) };
  });

  const bySide = {};
  for (const side of ['bull', 'bear']) {
    const list = closed.filter(e => e.side === side);
    const w = list.filter(e => e.rMultiple > 0).length;
    bySide[side] = {
      closed: list.length,
      wins: w,
      winRate: list.length ? r2((w / list.length) * 100) : null,
      totalR: r2(list.reduce((s, e) => s + e.rMultiple, 0)),
      avgR: list.length ? r2(list.reduce((s, e) => s + e.rMultiple, 0) / list.length) : null,
    };
  }

  return {
    total: entries.length,
    waiting: entries.filter(e => e.status === 'waiting').length,
    open: entries.filter(e => e.status === 'open').length,
    closed: closed.length,
    targets: entries.filter(e => e.status === 'target').length,
    stopped: entries.filter(e => e.status === 'stopped').length,
    expired: entries.filter(e => e.status === 'expired').length,
    wins: wins.length,
    losses: losses.length,
    scratch: scratch.length,
    winRate: closed.length ? r2((wins.length / closed.length) * 100) : null,
    totalR: r2(totalR),
    avgR: closed.length ? r2(totalR / closed.length) : null,
    expectancy: closed.length ? r2(totalR / closed.length) : null,
    profitFactor: grossLoss > 0 ? r2(grossWin / grossLoss) : (grossWin > 0 ? null : null),
    avgWin: wins.length ? r2(grossWin / wins.length) : null,
    avgLoss: losses.length ? r2(grossLoss / losses.length) : null,
    best: closed.length ? r2(Math.max(...closed.map(e => e.rMultiple))) : null,
    worst: closed.length ? r2(Math.min(...closed.map(e => e.rMultiple))) : null,
    maxDrawdown: closed.length ? r2(maxDD) : null,
    bySide,
    equity,
  };
}

function publicEntry(e) {
  return {
    ...e,
    currentR: e.status === 'open' && e.lastPrice != null ? planR(e, e.lastPrice) : null,
  };
}

function getPayload() {
  const entries = [...data.entries]
    .sort((a, b) => b.sessionDate.localeCompare(a.sessionDate) || a.side.localeCompare(b.side) || a.symbol.localeCompare(b.symbol))
    .map(publicEntry);
  return {
    ok: true,
    updatedAt: data.updatedAt,
    createdAt: data.createdAt,
    lastGradedAt: lastGradeAt ? new Date(lastGradeAt).toISOString() : null,
    grading: {
      maxWaitSessions: MAX_WAIT_SESSIONS,
      maxHoldSessions: MAX_HOLD_SESSIONS,
      rule: 'Filled at Z; stop before target when both print in one 5m bar; unfilled plans expire after 5 sessions.',
    },
    summary: computeStats(entries),
    entries,
  };
}

async function getLedger({ force = false } = {}) {
  if (force || Date.now() - lastGradeAt > GRADE_TTL_MS) {
    await gradeOpen();
  }
  return getPayload();
}

function counts() {
  return {
    entries: data.entries.length,
    waiting: data.entries.filter(e => e.status === 'waiting').length,
    open: data.entries.filter(e => e.status === 'open').length,
    closed: data.entries.filter(e => ['target', 'stopped', 'expired'].includes(e.status)).length,
  };
}

async function mapLimit(items, limit, fn) {
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      await fn(items[i], i);
    }
  });
  await Promise.all(workers);
}

module.exports = {
  recordSession,
  gradeEntry,
  gradeOpen,
  getLedger,
  getPayload,
  computeStats,
  counts,
  data,
  LEDGER_FILE,
};
