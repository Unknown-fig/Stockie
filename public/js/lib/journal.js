/* Stockie — local-only trade journal. No server account, no upload. */

const KEY = 'stockie.journal.v1';

export const SIDES = ['bull', 'bear'];

function uid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return 't-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function toNumber(value) {
  if (value === '' || value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

export class Journal {
  constructor() {
    this.listeners = new Set();
    this.trades = this.load();
  }

  load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return [];
      return parsed.filter(t => t && t.symbol && t.side).map(t => ({ ...t, id: t.id || uid() }));
    } catch (_) {
      return [];
    }
  }

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.trades));
    } catch (_) { /* private mode / quota */ }
    for (const fn of this.listeners) {
      try { fn(this.trades); } catch (_) { /* ignore */ }
    }
  }

  subscribe(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }

  all() { return [...this.trades].sort((a, b) => (b.openedAt || '').localeCompare(a.openedAt || '')); }

  openTrades() { return this.all().filter(t => t.status === 'open'); }

  closedTrades() {
    return this.all()
      .filter(t => t.status === 'closed')
      .sort((a, b) => (b.closedAt || '').localeCompare(a.closedAt || ''));
  }

  add(input) {
    const entry = toNumber(input.entry);
    const stop = toNumber(input.stop);
    const target = toNumber(input.target);
    const qty = toNumber(input.qty);
    const side = input.side === 'bear' ? 'bear' : 'bull';
    if (!input.symbol) throw new Error('Symbol is required');
    if (entry == null || stop == null) throw new Error('Entry and stop are required');
    if (entry === stop) throw new Error('Entry and stop cannot be equal');
    if (side === 'bull' && stop > entry) throw new Error('For a long, stop must be below entry');
    if (side === 'bear' && stop < entry) throw new Error('For a short, stop must be above entry');

    const trade = {
      id: uid(),
      symbol: String(input.symbol).toUpperCase().replace(/\.NS$/, ''),
      side,
      entry,
      stop,
      target: target == null ? null : target,
      qty: qty == null ? null : qty,
      note: (input.note || '').slice(0, 500),
      source: input.source || 'manual',
      status: 'open',
      openedAt: input.openedAt || new Date().toISOString(),
      closedAt: null,
      exit: null,
    };
    this.trades.unshift(trade);
    this.save();
    return trade;
  }

  close(id, exitValue, when) {
    const trade = this.trades.find(t => t.id === id);
    if (!trade) throw new Error('Trade not found');
    const exit = toNumber(exitValue);
    if (exit == null) throw new Error('Exit price is required');
    trade.exit = exit;
    trade.status = 'closed';
    trade.closedAt = when || new Date().toISOString();
    trade.rMultiple = this.rMultiple(trade);
    trade.pnl = this.pnl(trade);
    this.save();
    return trade;
  }

  remove(id) {
    this.trades = this.trades.filter(t => t.id !== id);
    this.save();
  }

  clear() {
    this.trades = [];
    this.save();
  }

  rMultiple(trade) {
    if (!trade || trade.entry == null || trade.stop == null) return null;
    const exit = trade.exit != null ? trade.exit : trade.target;
    if (exit == null) return null;
    const risk = Math.abs(trade.entry - trade.stop);
    if (!risk) return null;
    const reward = trade.side === 'bull' ? exit - trade.entry : trade.entry - exit;
    return reward / risk;
  }

  pnl(trade) {
    if (!trade || trade.exit == null || trade.qty == null) return null;
    const diff = trade.side === 'bull' ? trade.exit - trade.entry : trade.entry - trade.exit;
    return diff * trade.qty;
  }

  stats() {
    const closed = this.closedTrades().map(t => ({ ...t, r: t.rMultiple != null ? t.rMultiple : this.rMultiple(t) }));
    const wins = closed.filter(t => t.r > 0);
    const losses = closed.filter(t => t.r < 0);
    const totalR = closed.reduce((sum, t) => sum + (Number.isFinite(t.r) ? t.r : 0), 0);
    const grossWin = wins.reduce((sum, t) => sum + t.r, 0);
    const grossLoss = Math.abs(losses.reduce((sum, t) => sum + t.r, 0));
    const pnl = closed.reduce((sum, t) => sum + (Number.isFinite(t.pnl) ? t.pnl : 0), 0);
    const open = this.openTrades();
    const openRisk = open.reduce((sum, t) => {
      const risk = Math.abs(t.entry - t.stop);
      return sum + (t.qty ? risk * t.qty : 0);
    }, 0);
    return {
      total: this.trades.length,
      open: open.length,
      closed: closed.length,
      wins: wins.length,
      losses: losses.length,
      winRate: closed.length ? (wins.length / closed.length) * 100 : null,
      totalR,
      avgR: closed.length ? totalR / closed.length : null,
      expectancy: closed.length ? totalR / closed.length : null,
      profitFactor: grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : null),
      best: closed.length ? Math.max(...closed.map(t => t.r)) : null,
      worst: closed.length ? Math.min(...closed.map(t => t.r)) : null,
      pnl: pnl || null,
      openRisk: openRisk || null,
      closedList: closed,
    };
  }

  equitySeries() {
    const closed = [...this.closedTrades()].reverse();
    let cum = 0;
    const points = [{ label: 'Start', value: 0 }];
    for (const trade of closed) {
      const r = trade.rMultiple != null ? trade.rMultiple : this.rMultiple(trade);
      if (!Number.isFinite(r)) continue;
      cum += r;
      points.push({ label: trade.symbol, value: cum, at: trade.closedAt });
    }
    return points;
  }

  exportCsv() {
    const cols = ['symbol', 'side', 'status', 'entry', 'stop', 'target', 'qty', 'exit', 'openedAt', 'closedAt', 'rMultiple', 'pnl', 'note'];
    const rows = this.all().map(t => cols.map(col => {
      const raw = t[col] == null ? '' : t[col];
      const text = String(raw).replace(/"/g, '""');
      return /[",\n]/.test(text) ? `"${text}"` : text;
    }).join(','));
    return [cols.join(','), ...rows].join('\r\n');
  }
}

export const journal = new Journal();
