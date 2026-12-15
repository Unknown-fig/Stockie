/* Stockie — money-flow estimate across the scanned universe.
 *
 * Free Yahoo quotes carry turnover (volume × price) and the session path, not
 * order-book or institutional fund-flow data. To show where money is pressing,
 * each stock's turnover is weighted by a pressure score from -100% to +100%:
 * 60% from where the close sits in the day's high-low range (the classic
 * close-location value) and 40% from the session move, capped at ±3%.
 */

export const FLOW_WEIGHTS = Object.freeze({
  closeLocation: 0.6,
  sessionMove: 0.4,
  moveFullScalePct: 3,
});

function clamp(n, min, max) { return Math.min(max, Math.max(min, n)); }

function finite(value) {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** 0..1 position of the last price inside the day's high-low range. */
export function closeLocation(row) {
  const rangePos = finite(row && row.metrics && row.metrics.rangePos);
  if (rangePos != null) return clamp(rangePos, 0, 100) / 100;
  const price = finite(row && row.price);
  const high = finite(row && row.dayHigh);
  const low = finite(row && row.dayLow);
  if (price == null || high == null || low == null || high <= low) return 0.5;
  return clamp((price - low) / (high - low), 0, 1);
}

/** Net pressure -1..+1 from close location (60%) and session move (40%). */
export function flowPressure(row) {
  if (!row) return 0;
  const loc = closeLocation(row);
  const clv = clamp(loc * 2 - 1, -1, 1);
  const pct = finite(row.pct) ?? 0;
  const move = clamp(pct / FLOW_WEIGHTS.moveFullScalePct, -1, 1);
  const pressure = FLOW_WEIGHTS.closeLocation * clv + FLOW_WEIGHTS.sessionMove * move;
  return Math.round(clamp(pressure, -1, 1) * 10000) / 10000;
}

/** One stock's estimated flow: turnover split into inflow or outflow by pressure. */
export function flowForRow(row) {
  if (!row || row.symbol == null || row.symbol === '') return null;
  const turnoverCr = Math.max(0, finite(row.turnoverCr) ?? 0);
  const pressure = flowPressure(row);
  const netCr = turnoverCr * pressure;
  const side = netCr > 0 ? 'in' : netCr < 0 ? 'out' : 'flat';
  const loc = closeLocation(row);
  return {
    symbol: String(row.symbol),
    name: row.name || '',
    sector: row.sector || '',
    side,
    price: finite(row.price),
    pct: finite(row.pct) ?? 0,
    score: finite(row.score),
    turnoverCr,
    pressure,
    netCr,
    inflowCr: Math.max(netCr, 0),
    outflowCr: Math.max(-netCr, 0),
    closeLocationPct: Math.round(loc * 1000) / 10,
  };
}

/**
 * Build the full chart dataset. Outflows sort most negative first, inflows sort
 * largest first, and both sides share one maxAbsCr scale.
 */
export function buildMoneyFlow(rows) {
  const all = (Array.isArray(rows) ? rows : []).map(flowForRow).filter(Boolean);
  const inflow = all
    .filter(f => f.netCr > 0)
    .sort((a, b) => b.netCr - a.netCr || a.symbol.localeCompare(b.symbol));
  const outflow = all
    .filter(f => f.netCr < 0)
    .sort((a, b) => a.netCr - b.netCr || a.symbol.localeCompare(b.symbol));
  const flat = all.filter(f => f.netCr === 0);

  let inflowCr = 0;
  let outflowCr = 0;
  let turnoverCr = 0;
  let maxAbsCr = 0;
  for (const f of all) {
    inflowCr += f.inflowCr;
    outflowCr += f.outflowCr;
    turnoverCr += f.turnoverCr;
    maxAbsCr = Math.max(maxAbsCr, Math.abs(f.netCr));
  }
  const netCr = inflowCr - outflowCr;
  const directionalCr = inflowCr + outflowCr;
  const buySharePct = directionalCr > 0 ? (inflowCr / directionalCr) * 100 : 50;

  return {
    rows: all,
    inflow,
    outflow,
    flat,
    count: all.length,
    inflowCount: inflow.length,
    outflowCount: outflow.length,
    flatCount: flat.length,
    inflowCr,
    outflowCr,
    netCr,
    turnoverCr,
    directionalCr,
    buySharePct,
    sellSharePct: 100 - buySharePct,
    maxAbsCr,
    pairCount: Math.max(inflow.length, outflow.length),
  };
}

/**
 * Format a rupee-crore figure. Values under 100 keep one decimal when needed;
 * larger values round to whole crore. Sign and unit are optional so bar rows
 * can print just the signed number beside the shared "₹ crore" axis label.
 */
export function formatFlowCr(value, { sign = true, unit = true } = {}) {
  const n = finite(value);
  if (n == null) return '—';
  const abs = Math.abs(n);
  const rounded = abs >= 100 ? Math.round(abs) : Math.round(abs * 10) / 10;
  if (rounded === 0) return unit ? '₹0 cr' : '0';
  const digits = abs >= 100 ? 0 : (Math.abs(rounded - Math.round(rounded)) > 1e-9 ? 1 : 0);
  const body = rounded.toLocaleString('en-IN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  const prefix = n > 0 ? (sign ? '+' : '') : (n < 0 ? '-' : '');
  return `${prefix}${unit ? '₹' : ''}${body}${unit ? ' cr' : ''}`;
}

/** Full tooltip / aria description for one chart row. */
export function describeFlowRow(f) {
  if (!f) return '';
  const dir = f.side === 'in' ? 'est. inflow' : f.side === 'out' ? 'est. outflow' : 'neutral';
  const press = Math.abs(Math.round(f.pressure * 100));
  const pressureText = f.pressure > 0
    ? `buying pressure ${press}%`
    : f.pressure < 0
      ? `selling pressure ${press}%`
      : 'no directional pressure';
  const move = `${f.pct > 0 ? '+' : ''}${Number(f.pct || 0).toFixed(2)}%`;
  const name = f.name ? ` · ${f.name}` : '';
  const sector = f.sector ? ` · ${f.sector}` : '';
  return `${f.symbol}${name}${sector} · ${dir} ${formatFlowCr(f.netCr)} · turnover ${formatFlowCr(f.turnoverCr, { sign: false })} · ${pressureText} · move ${move} · closed at ${Math.round(f.closeLocationPct)}% of day range`;
}
