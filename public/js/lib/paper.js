/* Stockie — local-only paper book and position sizing. No account, no upload. */

const KEY = 'stockie.paper.v1';
const MAX_TRADES = 200;

export const DEFAULT_SETTINGS = Object.freeze({ equity: 500000, riskPct: 1 });
export const EXIT_REASONS = ['manual', 'stop', 'target'];

function toNumber(value) {
  if (value === '' || value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function uid() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID();
  return 'p-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function sanitizeSettings(input = {}) {
  const equity = toNumber(input.equity);
  const riskPct = toNumber(input.riskPct);
  return {
    equity: equity != null && equity > 0 ? Math.min(equity, 1e9) : DEFAULT_SETTINGS.equity,
    riskPct: riskPct != null && riskPct > 0 ? Math.min(riskPct, 100) : DEFAULT_SETTINGS.riskPct,
  };
}

/**
 * Size a trade from capital and a per-trade risk budget.
 *
 * Quantity is the smaller of what the risk budget buys and what the capital
 * buys, so the calculator never proposes a position the account cannot fund.
 * Every rejection and every cap is returned as text rather than thrown: the
 * form needs to render partial input while the user is typing.
 */
export function riskPlan(input = {}) {
  const side = input.side === 'bear' ? 'bear' : 'bull';
  const entry = toNumber(input.entry);
  const stop = toNumber(input.stop);
  const target = toNumber(input.target);
  const settings = sanitizeSettings(input);
  const { equity, riskPct } = settings;
  const errors = [];
  const warnings = [];

  if (!(entry > 0)) errors.push('Entry must be greater than zero.');
  if (!(stop > 0)) errors.push('Stop must be greater than zero.');

  let riskPerShare = null;
  if (entry > 0 && stop > 0) {
    if (entry === stop) {
      errors.push('Entry and stop cannot be equal.');
    } else if (side === 'bull' && stop > entry) {
      errors.push('For a long, the stop must be below entry.');
    } else if (side === 'bear' && stop < entry) {
      errors.push('For a short, the stop must be above entry.');
    } else {
      riskPerShare = Math.abs(entry - stop);
    }
  }

  let rewardPerShare = null;
  if (target != null && target > 0 && entry > 0) {
    if (side === 'bull' && target <= entry) {
      errors.push('For a long, the target must be above entry.');
    } else if (side === 'bear' && target >= entry) {
      errors.push('For a short, the target must be below entry.');
    } else {
      rewardPerShare = side === 'bull' ? target - entry : entry - target;
    }
  }

  const riskAmount = round((equity * riskPct) / 100, 2);
  const qtyByRisk = riskPerShare ? Math.floor(riskAmount / riskPerShare) : 0;
  const qtyByCapital = entry > 0 ? Math.floor(equity / entry) : 0;
  const qty = Math.max(0, Math.min(qtyByRisk, qtyByCapital));
  const position = round(qty * (entry > 0 ? entry : 0), 2);
  const riskAtStop = riskPerShare ? round(qty * riskPerShare, 2) : 0;
  const reward = rewardPerShare != null ? round(qty * rewardPerShare, 2) : null;
  const rr = rewardPerShare != null && riskPerShare ? rewardPerShare / riskPerShare : null;
  const cappedByCapital = qtyByRisk > qtyByCapital && qtyByCapital >= 0 && entry > 0;

  if (entry > 0 && equity > 0 && qtyByCapital === 0) {
    errors.push('Risk capital is smaller than one share at this price.');
  }
  if (!errors.length && qty === 0) {
    warnings.push('The risk budget does not buy one whole share at this stop distance.');
  }
  if (cappedByCapital && qty > 0) warnings.push('Size is capped by capital, not by the risk budget.');
  if (target == null) warnings.push('Add a target to see reward and R:R.');
  if (rr != null && rr < 1.5) warnings.push("Below the screen's 1.5R minimum.");
  if (riskPct > 5) warnings.push('More than 5% of capital on one idea is aggressive.');

  return {
    ok: errors.length === 0 && qty > 0,
    side,
    entry,
    stop,
    target,
    equity,
    riskPct,
    riskPerShare,
    riskAmount,
    qtyByRisk,
    qtyByCapital,
    qty,
    position,
    riskAtStop,
    reward,
    rr,
    cappedByCapital,
    errors,
    warnings,
  };
}

export function createTrade(input = {}, openedAt = new Date().toISOString()) {
  const symbol = String(input.symbol || '').toUpperCase().replace(/\.NS$/, '').trim();
  const side = input.side === 'bear' ? 'bear' : 'bull';
  const entry = toNumber(input.entry);
  const stop = toNumber(input.stop);
  const target = toNumber(input.target);
  const qty = toNumber(input.qty);

  if (!symbol) throw new Error('Symbol is required');
  if (!(entry > 0)) throw new Error('Entry must be greater than zero');
  if (!(stop > 0)) throw new Error('Stop must be greater than zero');
  if (entry === stop) throw new Error('Entry and stop cannot be equal');
  if (side === 'bear' && stop <= entry) throw new Error('For a short, the stop must be above entry');
  if (side === 'bull' && stop >= entry) throw new Error('For a long, the stop must be below entry');
  if (!(qty > 0) || !Number.isInteger(qty)) throw new Error('Quantity must be a whole number above zero');
  if (target != null && target > 0) {
    if (side === 'bull' && target <= entry) throw new Error('For a long, the target must be above entry');
    if (side === 'bear' && target >= entry) throw new Error('For a short, the target must be below entry');
  }

  return {
    id: uid(),
    symbol,
    name: String(input.name || '').slice(0, 80),
    side,
    qty,
    entry,
    stop,
    target: target != null && target > 0 ? target : null,
    note: String(input.note || '').slice(0, 280),
    source: input.source || 'manual',
    status: 'open',
    openedAt,
    closedAt: null,
    exit: null,
    exitReason: null,
    last: entry,
    mfe: entry,
    mae: entry,
    pnl: null,
    rMultiple: null,
  };
}

export function tradePnl(trade, exit) {
  if (!trade || !(trade.qty > 0)) return null;
  const px = toNumber(exit);
  if (!(px > 0)) return null;
  const diff = trade.side === 'bear' ? trade.entry - px : px - trade.entry;
  return round(diff * trade.qty, 2);
}

export function tradeR(trade, exit) {
  if (!trade) return null;
  const px = toNumber(exit);
  if (!(px > 0)) return null;
  const risk = Math.abs(trade.entry - trade.stop);
  if (!risk) return null;
  const diff = trade.side === 'bear' ? trade.entry - px : px - trade.entry;
  return round(diff / risk, 2);
}

function normalizeStoredTrade(raw) {
  if (!raw || !raw.symbol) return null;
  const side = raw.side === 'bear' ? 'bear' : raw.side === 'bull' ? 'bull' : null;
  const entry = toNumber(raw.entry);
  const stop = toNumber(raw.stop);
  const qty = toNumber(raw.qty);
  if (!side || !(entry > 0) || !(stop > 0) || !(qty > 0) || !Number.isInteger(qty)) return null;
  if (side === 'bull' && stop >= entry) return null;
  if (side === 'bear' && stop <= entry) return null;

  const target = toNumber(raw.target);
  const validTarget = target != null && target > 0 ? target : null;
  const status = raw.status === 'closed' ? 'closed' : 'open';
  const exit = toNumber(raw.exit);
  const closed = status === 'closed' && exit > 0 ? true : false;

  const trade = {
    id: raw.id || uid(),
    symbol: String(raw.symbol).toUpperCase().replace(/\.NS$/, ''),
    name: String(raw.name || '').slice(0, 80),
    side,
    qty,
    entry,
    stop,
    target: validTarget,
    note: String(raw.note || '').slice(0, 280),
    source: raw.source || 'manual',
    status: closed ? 'closed' : 'open',
    openedAt: raw.openedAt || new Date().toISOString(),
    closedAt: closed ? raw.closedAt || null : null,
    exit: closed ? exit : null,
    exitReason: closed && EXIT_REASONS.includes(raw.exitReason) ? raw.exitReason : closed ? 'manual' : null,
    last: toNumber(raw.last) > 0 ? toNumber(raw.last) : entry,
    mfe: toNumber(raw.mfe) > 0 ? toNumber(raw.mfe) : entry,
    mae: toNumber(raw.mae) > 0 ? toNumber(raw.mae) : entry,
    pnl: null,
    rMultiple: null,
  };
  if (closed) {
    trade.pnl = tradePnl(trade, trade.exit);
    trade.rMultiple = tradeR(trade, trade.exit);
  }
  return trade;
}

function quotePrice(quotes, symbol) {
  if (!quotes) return null;
  const raw = quotes instanceof Map ? quotes.get(symbol) : quotes[symbol];
  if (raw == null) return null;
  const value = typeof raw === 'object' ? raw.price : raw;
  const n = toNumber(value);
  return n > 0 ? n : null;
}

/**
 * The paper book.
 *
 * Fills are immediate at the entry the user types. Open trades are marked on
 * every board refresh and close at the last quoted price when it crosses the
 * stop or target. That is deliberately simpler than a broker simulation: no
 * slippage model, no partial fills, no overnight financing.
 */
export class PaperBook {
  constructor(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
    this.storage = storage;
    this.state = this.load();
  }

  load() {
    const fallback = { settings: { ...DEFAULT_SETTINGS }, trades: [] };
    if (!this.storage) return fallback;
    try {
      const raw = this.storage.getItem(KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      const settings = sanitizeSettings(parsed && parsed.settings);
      const list = Array.isArray(parsed && parsed.trades) ? parsed.trades : [];
      const trades = list
        .slice(0, MAX_TRADES)
        .map(normalizeStoredTrade)
        .filter(Boolean);
      return { settings, trades };
    } catch (_) {
      return fallback;
    }
  }

  save() {
    if (!this.storage) return;
    try {
      this.storage.setItem(KEY, JSON.stringify(this.state));
    } catch (_) { /* private mode / quota */ }
  }

  get settings() {
    return this.state.settings;
  }

  updateSettings(patch = {}) {
    this.state.settings = sanitizeSettings({ ...this.state.settings, ...patch });
    this.save();
    return this.state.settings;
  }

  all() {
    return [...this.state.trades].sort((a, b) => (b.openedAt || '').localeCompare(a.openedAt || ''));
  }

  openTrades() {
    return this.all().filter(t => t.status === 'open');
  }

  closedTrades() {
    return this.all()
      .filter(t => t.status === 'closed')
      .sort((a, b) => (b.closedAt || '').localeCompare(a.closedAt || ''));
  }

  open(input, openedAt) {
    if (this.state.trades.length >= MAX_TRADES) {
      throw new Error(`The paper book holds ${MAX_TRADES} trades. Remove a closed trade first.`);
    }
    const trade = createTrade(input, openedAt);
    this.state.trades.unshift(trade);
    this.save();
    return trade;
  }

  close(id, exitValue, reason = 'manual', when = new Date().toISOString()) {
    const trade = this.state.trades.find(t => t.id === id);
    if (!trade) throw new Error('Paper trade not found');
    if (trade.status !== 'open') throw new Error('This paper trade is already closed');
    const exit = toNumber(exitValue);
    if (!(exit > 0)) throw new Error('Exit price must be greater than zero');
    trade.status = 'closed';
    trade.exit = exit;
    trade.exitReason = EXIT_REASONS.includes(reason) ? reason : 'manual';
    trade.closedAt = when;
    trade.last = exit;
    trade.pnl = tradePnl(trade, exit);
    trade.rMultiple = tradeR(trade, exit);
    this.save();
    return trade;
  }

  remove(id) {
    const before = this.state.trades.length;
    this.state.trades = this.state.trades.filter(t => t.id !== id);
    if (this.state.trades.length !== before) this.save();
    return this.state.trades.length !== before;
  }

  clearClosed() {
    const before = this.state.trades.length;
    this.state.trades = this.state.trades.filter(t => t.status !== 'closed');
    const removed = before - this.state.trades.length;
    if (removed) this.save();
    return removed;
  }

  /**
   * Mark every open trade against the latest quote map. A crossed stop or
   * target closes the trade at the quoted price. Returns the trades closed by
   * this pass so the caller can toast them.
   */
  mark(quotes, when = new Date().toISOString()) {
    const closed = [];
    let changed = false;
    for (const trade of this.state.trades) {
      if (trade.status !== 'open') continue;
      const price = quotePrice(quotes, trade.symbol);
      if (price == null) continue;
      trade.last = price;
      if (trade.side === 'bear') {
        trade.mfe = Math.min(trade.mfe, price);
        trade.mae = Math.max(trade.mae, price);
      } else {
        trade.mfe = Math.max(trade.mfe, price);
        trade.mae = Math.min(trade.mae, price);
      }
      changed = true;

      const hitTarget = trade.target != null && (trade.side === 'bear' ? price <= trade.target : price >= trade.target);
      const hitStop = trade.side === 'bear' ? price >= trade.stop : price <= trade.stop;
      if (!hitTarget && !hitStop) continue;

      trade.status = 'closed';
      trade.exit = price;
      trade.exitReason = hitTarget ? 'target' : 'stop';
      trade.closedAt = when;
      trade.pnl = tradePnl(trade, price);
      trade.rMultiple = tradeR(trade, price);
      closed.push(trade);
    }
    if (changed) this.save();
    return closed;
  }

  stats() {
    const open = this.openTrades();
    const closed = this.closedTrades();
    let openRisk = 0;
    let unrealized = 0;
    let openR = 0;
    for (const trade of open) {
      openRisk += Math.abs(trade.entry - trade.stop) * trade.qty;
      unrealized += tradePnl(trade, trade.last) || 0;
      openR += tradeR(trade, trade.last) || 0;
    }
    const realized = closed.reduce((sum, t) => sum + (t.pnl || 0), 0);
    const totalR = closed.reduce((sum, t) => sum + (t.rMultiple || 0), 0);
    const wins = closed.filter(t => (t.rMultiple || 0) > 0).length;
    const losses = closed.length - wins;
    const grossWin = closed.filter(t => t.pnl > 0).reduce((sum, t) => sum + t.pnl, 0);
    const grossLoss = Math.abs(closed.filter(t => t.pnl < 0).reduce((sum, t) => sum + t.pnl, 0));
    const rValues = closed.map(t => t.rMultiple || 0);
    return {
      openCount: open.length,
      closedCount: closed.length,
      total: open.length + closed.length,
      openRisk: round(openRisk, 2),
      unrealized: round(unrealized, 2),
      openR: round(openR, 2),
      realized: round(realized, 2),
      totalR: round(totalR, 2),
      avgR: closed.length ? round(totalR / closed.length, 2) : null,
      winRate: closed.length ? (wins / closed.length) * 100 : null,
      wins,
      losses,
      grossWin: round(grossWin, 2),
      grossLoss: round(grossLoss, 2),
      profitFactor: grossLoss > 0 ? round(grossWin / grossLoss, 2) : grossWin > 0 ? Infinity : null,
      bestR: rValues.length ? Math.max(...rValues) : null,
      worstR: rValues.length ? Math.min(...rValues) : null,
    };
  }
}
