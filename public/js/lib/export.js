/* Stockie — export and share helpers.
 *
 * Everything here is pure: text, CSV, backup envelopes and URLs. The browser
 * wiring in app.js turns these values into clipboard writes, downloads and a
 * canvas share image. Keeping the formatting here makes it testable without a
 * DOM and keeps the export text stable across views.
 */

export const BACKUP_APP = 'stockie';
export const BACKUP_KIND = 'backup';
export const BACKUP_VERSION = 1;

export const BACKUP_SECTIONS = Object.freeze([
  { id: 'journal', label: 'Journal', key: 'stockie.journal.v1', type: 'array' },
  { id: 'paper', label: 'Paper book', key: 'stockie.paper.v1', type: 'object' },
  { id: 'watchlist', label: 'Watchlist', key: 'stockie.watchlist.v1', type: 'array' },
  { id: 'alerts', label: 'Alerts', key: 'stockie.alerts.v1', type: 'array' },
  { id: 'screen', label: 'Current screen', key: 'stockie.screen.v1', type: 'object' },
  { id: 'savedScreens', label: 'Saved screens', key: 'stockie.screen.saved.v1', type: 'array' },
  { id: 'theme', label: 'Theme', key: 'stockie.theme.v1', type: 'string' },
]);

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/* ------------------------------------------------------------------ format */
export function money(value, digits = 2) {
  if (value === '' || value == null) return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-IN', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function pctText(value, digits = 2) {
  if (value === '' || value == null) return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${n > 0 ? '+' : ''}${n.toFixed(digits)}%`;
}

function safeDate(value) {
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

function ymd(date) {
  return safeDate(date).toISOString().slice(0, 10);
}

function ymdParts(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  if (Number.isNaN(date.getTime())) return null;
  return {
    year: Number(match[1]),
    month: Number(match[2]) - 1,
    day: Number(match[3]),
    weekday: date.getUTCDay(),
  };
}

export function sessionDateLabel(value) {
  const parts = ymdParts(value);
  if (!parts) return 'latest session';
  return `${WEEKDAYS[parts.weekday]}, ${parts.day} ${MONTHS[parts.month]} ${parts.year}`;
}

export function istStamp(value = new Date()) {
  const date = safeDate(value);
  const shifted = new Date(date.getTime() + 330 * 60000);
  const day = shifted.getUTCDate();
  const month = MONTHS[shifted.getUTCMonth()].slice(0, 3);
  const year = shifted.getUTCFullYear();
  const hh = String(shifted.getUTCHours()).padStart(2, '0');
  const mm = String(shifted.getUTCMinutes()).padStart(2, '0');
  return `${day} ${month} ${year}, ${hh}:${mm} IST`;
}

/* --------------------------------------------------------------------- csv */
export function csvCell(value) {
  if (value == null) return '';
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(columns, rows = []) {
  const head = columns.map(col => csvCell(col.label == null ? col.key : col.label)).join(',');
  const body = rows.map(row => columns.map(col => {
    const value = typeof col.value === 'function' ? col.value(row) : row[col.key];
    return csvCell(value);
  }).join(','));
  return [head, ...body].join('\r\n');
}

function sideLabel(row) {
  return row && row.side === 'bear' ? 'SHORT' : row && row.side === 'bull' ? 'LONG' : '';
}

function sweepCell(sweep) {
  if (!sweep) return '';
  const dir = sweep.dir === 'bear' ? 'above' : 'below';
  const bits = [`${dir} ${sweep.label || 'level'} ${money(sweep.level)}`];
  if (sweep.score != null) bits.push(`${Math.round(sweep.score)}/100`);
  if (sweep.timeLabel) bits.push(sweep.timeLabel);
  return bits.join(' · ');
}

export const MARKET_COLUMNS = Object.freeze([
  { key: 'rank', label: 'rank' },
  { key: 'symbol', label: 'symbol' },
  { key: 'name', label: 'name' },
  { key: 'sector', label: 'sector' },
  { key: 'side', label: 'side', value: sideLabel },
  { key: 'price', label: 'ltp' },
  { key: 'pct', label: 'move_pct' },
  { key: 'rs', label: 'rs_pp' },
  { key: 'percentile', label: 'percentile' },
  { key: 'score', label: 'score' },
  { key: 'turnoverCr', label: 'turnover_cr' },
  { key: 'pick', label: 'pick', value: row => row.pick ? `pick-${row.pickRank || ''}` : '' },
  { key: 'eventRisk', label: 'event_risk', value: row => row.eventRisk ? 'yes' : 'no' },
  { key: 'choppy', label: 'choppy', value: row => row.choppy ? 'yes' : 'no' },
  { key: 'sweep', label: 'sweep', value: row => sweepCell(row.sweep) },
]);

export function marketCsv(rows = []) {
  return toCsv(MARKET_COLUMNS, rows);
}

export const boardCsv = marketCsv;
export const screenCsv = marketCsv;

/* -------------------------------------------------------------------- plan */
function planTargets(setup) {
  const targets = Array.isArray(setup && setup.targets) ? setup.targets : [];
  return targets.map(t => `${t.label || 'T'} ${money(t.price)}`).join(' · ');
}

export function planText(data, { url = '' } = {}) {
  if (!data || typeof data !== 'object') return 'No setup data available.';
  const analysis = data.analysis || {};
  const setup = analysis.setup || data.setup || null;
  const row = data.row || {};
  const symbol = data.symbol || row.symbol || 'UNKNOWN';
  const name = data.name || row.name || '';
  const sector = data.sector || row.sector || '';
  const side = (setup && setup.side) || data.side || row.side || 'bull';
  const isBull = side !== 'bear';
  const priceValue = row.price != null ? row.price : (data.price != null ? data.price : analysis.metrics && analysis.metrics.price);
  const move = row.pct != null ? row.pct : (data.pct != null ? data.pct : analysis.metrics && analysis.metrics.changePct);

  const lines = [`${symbol} · ${isBull ? 'LONG' : 'SHORT'}${name ? ` · ${name}` : ''}`];
  const quote = [];
  if (priceValue != null && Number.isFinite(Number(priceValue))) quote.push(`LTP ${money(priceValue)}`);
  if (move != null && Number.isFinite(Number(move))) quote.push(pctText(move));
  if (data.rank) quote.push(`Rank #${data.rank}`);
  if (quote.length) lines.push(quote.join(' · '));
  if (sector) lines.push(`Sector: ${sector}`);

  if (!setup) {
    lines.push('No clean setup this session.');
  } else {
    lines.push(`Entry Z: ${money(setup.entry)} (${money(setup.zoneBottom)}–${money(setup.zoneTop)})`);
    const risk = setup.riskPct == null ? '' : ` (${Number(setup.riskPct).toFixed(2)}% risk)`;
    lines.push(`Stop: ${money(setup.stop)}${risk}`);
    const targets = planTargets(setup);
    if (targets) lines.push(`Targets: ${targets}`);
    const meta = [];
    if (setup.rr != null) meta.push(`R:R ${Number(setup.rr).toFixed(1)}`);
    if (setup.conviction != null) meta.push(`conviction ${setup.conviction}`);
    if (meta.length) lines.push(meta.join(' · '));
    if (setup.invalidation) lines.push(`Invalidation: ${setup.invalidation}`);
  }

  if (url) lines.push(url);
  lines.push('Plan only. Not investment advice.');
  return lines.join('\n');
}

/* ------------------------------------------------------------------ brief */
function pickLines(picks, sideLabelText) {
  const list = Array.isArray(picks) ? picks : [];
  const lines = [`### ${sideLabelText}`, ''];
  if (!list.length) {
    lines.push(`- No clean ${sideLabelText.toLowerCase()} setup this session.`);
    return lines;
  }
  for (const pick of list) {
    const setup = pick.analysis && pick.analysis.setup;
    lines.push(`- **${pick.symbol}** · ${pick.sector || '—'} · score ${pick.score != null ? Math.round(pick.score) : '—'} · LTP ${money(pick.price)} (${pctText(pick.pct)})`);
    if (setup) {
      const targets = planTargets(setup);
      const meta = [];
      if (targets) meta.push(targets);
      if (setup.rr != null) meta.push(`${Number(setup.rr).toFixed(1)}R`);
      if (setup.conviction != null) meta.push(`conviction ${setup.conviction}`);
      lines.push(`  - Z ${money(setup.entry)} · stop ${money(setup.stop)}${meta.length ? ` · ${meta.join(' · ')}` : ''}`);
    } else {
      lines.push('  - Marked, but no clean entry zone on this session.');
    }
  }
  return lines;
}

function cell(value) {
  return String(value == null ? '' : value).replace(/\|/g, '\\|');
}

export function sessionBriefMarkdown(board, { url = '', generatedAt = new Date() } = {}) {
  if (!board || typeof board !== 'object') {
    return `# Stockie session brief\n\nNo session data available yet.\n`;
  }
  const market = board.market || {};
  const dateLabel = sessionDateLabel(market.sessionDate);
  const source = String(board.source || 'yahoo').toUpperCase();
  const status = board.status || {};
  const lines = [];

  lines.push(`# Stockie session brief — ${dateLabel}`, '');
  const listed = status.universe != null ? ` of ${status.universe} listed` : '';
  lines.push(`**NSE LISTED** · ${market.total != null ? market.total : '—'} quoted${listed} · ${status.analyzed != null ? `${status.analyzed} charts marked` : 'charting in progress'} · source ${source}`);
  if (market.label || market.ist) lines.push(`${market.label || 'Session'}${market.ist ? ` · ${market.ist} IST` : ''}`);
  lines.push('');

  lines.push('## Market pulse', '');
  lines.push(`- **Breadth:** ${market.breadthPct != null ? `${market.breadthPct}%` : '—'} — ${market.bullCount || 0} up / ${market.bearCount || 0} down / ${market.flatCount || 0} flat`);
  lines.push(`- **Average move:** ${pctText(market.avgPct)} · median ${pctText(market.medianPct)}${market.participation != null ? ` · participation ${market.participation}%` : ''}`);
  if (market.leading) lines.push(`- **Leading sector:** ${market.leading.sector} ${pctText(market.leading.avg)}`);
  if (market.lagging) lines.push(`- **Lagging sector:** ${market.lagging.sector} ${pctText(market.lagging.avg)}`);
  const context = market.context || {};
  const indexes = Array.isArray(context.indexes) ? context.indexes : [];
  const benchmark = indexes.find(ix => !ix.missing && ix.key === 'nifty') || indexes.find(ix => !ix.missing) || context.benchmark;
  if (benchmark && benchmark.price != null) {
    lines.push(`- **${benchmark.label || 'NIFTY 50'}:** ${money(benchmark.price)} (${pctText(benchmark.pct)})`);
  }
  lines.push('');

  lines.push('## Picks', '');
  lines.push(...pickLines(board.picks && board.picks.bull, 'Long'), '');
  lines.push(...pickLines(board.picks && board.picks.bear, 'Short'), '');

  const boardRows = board.board || {};
  const leaders = (Array.isArray(boardRows.bull) ? boardRows.bull.slice(0, 5) : [])
    .map(r => ({ ...r, side: 'bull' }))
    .concat((Array.isArray(boardRows.bear) ? boardRows.bear.slice(0, 5) : []).map(r => ({ ...r, side: 'bear' })));
  if (leaders.length) {
    lines.push('## Board leaders', '');
    lines.push('| Side | # | Contract | Sector | Score | Move |');
    lines.push('|:--|---:|---|---|---:|---:|');
    for (const row of leaders) {
      lines.push(`| ${row.side === 'bull' ? 'Long' : 'Short'} | ${row.rank || '—'} | **${cell(row.symbol)}** | ${cell(row.sector)} | ${row.score != null ? Math.round(row.score) : '—'} | ${pctText(row.pct)} |`);
    }
    lines.push('');
  }

  lines.push('---');
  lines.push(`Generated ${istStamp(generatedAt)} by **Stockie**, the market structure terminal.`);
  if (url) lines.push('', url);
  lines.push('', 'Plan only. Not investment advice. Yahoo Finance data can be delayed or incomplete.');
  return lines.join('\n');
}

/* ----------------------------------------------------------------- backup */
export function makeBackup(data = {}, { exportedAt = new Date(), origin = '' } = {}) {
  const envelope = {
    app: BACKUP_APP,
    kind: BACKUP_KIND,
    version: BACKUP_VERSION,
    exportedAt: safeDate(exportedAt).toISOString(),
    data: { ...data },
  };
  if (origin) envelope.origin = String(origin);
  return envelope;
}

export function summarizeBackup(backup) {
  const data = backup && backup.data && typeof backup.data === 'object' ? backup.data : {};
  const paper = data.paper && typeof data.paper === 'object' && !Array.isArray(data.paper) ? data.paper : {};
  const trades = Array.isArray(paper.trades) ? paper.trades : [];
  const alerts = Array.isArray(data.alerts) ? data.alerts : [];
  return {
    journal: Array.isArray(data.journal) ? data.journal.length : 0,
    paper: trades.length,
    paperOpen: trades.filter(t => t && t.status === 'open').length,
    watchlist: Array.isArray(data.watchlist) ? data.watchlist.length : 0,
    alerts: alerts.length,
    alertsActive: alerts.filter(a => a && a.status === 'active').length,
    savedScreens: Array.isArray(data.savedScreens) ? data.savedScreens.length : 0,
    hasScreen: !!data.screen && typeof data.screen === 'object' && !Array.isArray(data.screen),
    theme: typeof data.theme === 'string' ? data.theme : null,
  };
}

export function formatBackupSummary(summary) {
  const s = summary || summarizeBackup(null);
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  return `${plural(s.journal, 'journal entry', 'journal entries')} · ${plural(s.paper, 'paper trade', 'paper trades')} (${s.paperOpen} open) · ${plural(s.watchlist, 'watch name', 'watch names')} · ${plural(s.alerts, 'alert', 'alerts')} · ${plural(s.savedScreens, 'saved screen', 'saved screens')}`;
}

export function parseBackup(input) {
  let parsed = input;
  if (typeof input === 'string') {
    try {
      parsed = JSON.parse(input);
    } catch (_) {
      return { ok: false, errors: ['The file is not valid JSON.'], backup: null, summary: null };
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, errors: ['The backup must be a JSON object.'], backup: null, summary: null };
  }
  if (parsed.app !== BACKUP_APP || parsed.kind !== BACKUP_KIND) {
    return { ok: false, errors: ['This is not a Stockie backup file.'], backup: null, summary: null };
  }
  if (parsed.version !== BACKUP_VERSION) {
    return { ok: false, errors: [`Unsupported backup version ${parsed.version == null ? '(missing)' : parsed.version}.`], backup: null, summary: null };
  }
  if (!parsed.data || typeof parsed.data !== 'object' || Array.isArray(parsed.data)) {
    return { ok: false, errors: ['The backup has no data section.'], backup: null, summary: null };
  }

  const errors = [];
  for (const section of BACKUP_SECTIONS) {
    const value = parsed.data[section.id];
    if (value === undefined || value === null) continue;
    if (section.type === 'array' && !Array.isArray(value)) errors.push(`${section.label} must be a list.`);
    if (section.type === 'object' && (typeof value !== 'object' || Array.isArray(value))) errors.push(`${section.label} must be an object.`);
    if (section.type === 'string' && typeof value !== 'string') errors.push(`${section.label} must be text.`);
  }
  if (!errors.length) {
    const paper = parsed.data.paper;
    if (paper && !Array.isArray(paper.trades)) errors.push('Paper book must contain a trades list.');
  }
  if (errors.length) return { ok: false, errors, backup: null, summary: null };

  return { ok: true, errors: [], backup: parsed, summary: summarizeBackup(parsed) };
}

export function backupEntries(backup) {
  const data = backup && backup.data;
  if (!data || typeof data !== 'object') return [];
  return BACKUP_SECTIONS
    .filter(section => data[section.id] !== undefined && data[section.id] !== null)
    .map(section => ({ ...section, value: data[section.id] }));
}

/* ------------------------------------------------------------- names/links */
function slug(value) {
  return String(value == null ? '' : value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function exportFilename(prefix, ext, date = new Date()) {
  const clean = slug(prefix) || 'export';
  const suffix = slug(ext).replace(/-/g, '') || 'txt';
  return `stockie-${clean}-${ymd(date)}.${suffix}`;
}

export function shareUrl(baseHref, symbol) {
  const url = new URL(baseHref);
  url.hash = '';
  const clean = String(symbol || '').trim().toUpperCase();
  if (clean) url.searchParams.set('symbol', clean);
  else url.searchParams.delete('symbol');
  return url.toString();
}
