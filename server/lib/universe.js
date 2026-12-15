'use strict';

const fs = require('fs');
const path = require('path');

/**
 * NSE listed-equity universe. Yahoo Finance symbols get a ".NS" suffix.
 *
 * The baseline below is the hand-labelled F&O list (display names + sectors).
 * It is merged with the full NSE listed-equity master (EQUITY_L.csv, bundled in
 * server/data/nse-universe.json) so every listed company is searchable: symbols
 * that match the baseline keep their short name and sector, everything else is
 * tagged "NSE LISTED". Format: [symbol, display name, sector]
 */
const STOCKS = [
  // Banks
  ['HDFCBANK', 'HDFC BANK', 'BANK'],
  ['ICICIBANK', 'ICICI BANK', 'BANK'],
  ['SBIN', 'SBI', 'BANK'],
  ['KOTAKBANK', 'KOTAK BANK', 'BANK'],
  ['AXISBANK', 'AXIS BANK', 'BANK'],
  ['INDUSINDBK', 'INDUSIND', 'BANK'],
  ['FEDERALBNK', 'FEDERALBNK', 'BANK'],
  ['IDFCFIRSTB', 'IDFC FIRST', 'BANK'],
  ['AUBANK', 'AU BANK', 'BANK'],
  ['BANDHANBNK', 'BANDHANBNK', 'BANK'],
  ['RBLBANK', 'RBL BANK', 'BANK'],
  ['YESBANK', 'YES BANK', 'BANK'],

  // PSU banks
  ['BANKBARODA', 'BANK BARODA', 'PSU BANK'],
  ['PNB', 'PNB', 'PSU BANK'],
  ['CANBK', 'CANARA BANK', 'PSU BANK'],
  ['UNIONBANK', 'UNION BANK', 'PSU BANK'],
  ['INDIANB', 'INDIAN BANK', 'PSU BANK'],
  ['BANKINDIA', 'BANK OF INDIA', 'PSU BANK'],
  ['MAHABANK', 'MAHABANK', 'PSU BANK'],

  // NBFC / lending
  ['BAJFINANCE', 'BAJAJ FIN', 'NBFC'],
  ['BAJAJFINSV', 'BAJAJ FINSV', 'NBFC'],
  ['CHOLAFIN', 'CHOLA FIN', 'NBFC'],
  ['SHRIRAMFIN', 'SHRIRAM FIN', 'NBFC'],
  ['MUTHOOTFIN', 'MUTHOOT', 'NBFC'],
  ['MANAPPURAM', 'MANAPPURAM', 'NBFC'],
  ['LICHSGFIN', 'LIC HOUSING', 'NBFC'],
  ['PFC', 'PFC', 'NBFC'],
  ['RECLTD', 'REC', 'NBFC'],
  ['IRFC', 'IRFC', 'NBFC'],
  ['M&MFIN', 'M&M FIN', 'NBFC'],
  ['ABCAPITAL', 'ABCAP', 'NBFC'],
  ['IIFL', 'IIFL', 'NBFC'],
  ['POONAWALLA', 'POONAWALLA', 'NBFC'],
  ['JIOFIN', 'JIO FIN', 'NBFC'],
  ['PNBHOUSING', 'PNBHOUSING', 'NBFC'],
  ['AAVAS', 'AAVAS', 'NBFC'],
  ['IREDA', 'IREDA', 'NBFC'],

  // IT
  ['TCS', 'TCS', 'IT'],
  ['INFY', 'INFY', 'IT'],
  ['WIPRO', 'WIPRO', 'IT'],
  ['HCLTECH', 'HCLTECH', 'IT'],
  ['TECHM', 'TECHM', 'IT'],
  ['LTM', 'LTIM', 'IT'],
  ['LTTS', 'LTTS', 'IT'],
  ['MPHASIS', 'MPHASIS', 'IT'],
  ['COFORGE', 'COFORGE', 'IT'],
  ['PERSISTENT', 'PERSISTENT', 'IT'],
  ['OFSS', 'OFSS', 'IT'],
  ['TATAELXSI', 'TATA ELXSI', 'IT'],
  ['KPITTECH', 'KPITTECH', 'IT'],
  ['CYIENT', 'CYIENT', 'IT'],
  ['BSOFT', 'BSOFT', 'IT'],

  // Auto
  ['MARUTI', 'MARUTI', 'AUTO'],
  ['M&M', 'M&M', 'AUTO'],
  ['TMCV', 'TATA MOTORS', 'AUTO'],
  ['TMPV', 'TATA MOTORS PV', 'AUTO'],
  ['BAJAJ-AUTO', 'BAJAJ AUTO', 'AUTO'],
  ['EICHERMOT', 'EICHER', 'AUTO'],
  ['HEROMOTOCO', 'HERO MOTO', 'AUTO'],
  ['TVSMOTOR', 'TVS MOTOR', 'AUTO'],
  ['ASHOKLEY', 'ASHOK LEYLAND', 'AUTO'],
  ['BHARATFORG', 'BHARAT FORG', 'AUTO'],
  ['BOSCHLTD', 'BOSCH', 'AUTO'],
  ['MOTHERSON', 'MOTHERSON', 'AUTO'],
  ['BALKRISIND', 'BALKRISIND', 'AUTO'],
  ['MRF', 'MRF', 'AUTO'],
  ['APOLLOTYRE', 'APOLLO TYRE', 'AUTO'],
  ['EXIDEIND', 'EXIDE', 'AUTO'],
  ['SONACOMS', 'SONA COMS', 'AUTO'],
  ['UNOMINDA', 'UNOMINDA', 'AUTO'],

  // Pharma / healthcare
  ['SUNPHARMA', 'SUN PHARMA', 'PHARMA'],
  ['DRREDDY', 'DR REDDY', 'PHARMA'],
  ['CIPLA', 'CIPLA', 'PHARMA'],
  ['DIVISLAB', 'DIVIS LAB', 'PHARMA'],
  ['LUPIN', 'LUPIN', 'PHARMA'],
  ['AUROPHARMA', 'AUROBINDO', 'PHARMA'],
  ['BIOCON', 'BIOCON', 'PHARMA'],
  ['ALKEM', 'ALKEM', 'PHARMA'],
  ['TORNTPHARM', 'TORNTPHARM', 'PHARMA'],
  ['ZYDUSLIFE', 'ZYDUS LIFE', 'PHARMA'],
  ['GLENMARK', 'GLENMARK', 'PHARMA'],
  ['LAURUSLABS', 'LAURUS LABS', 'PHARMA'],
  ['GRANULES', 'GRANULES', 'PHARMA'],
  ['IPCALAB', 'IPCA LABS', 'PHARMA'],
  ['ABBOTINDIA', 'ABBOTT', 'PHARMA'],
  ['MANKIND', 'MANKIND', 'PHARMA'],
  ['MAXHEALTH', 'MAX HEALTH', 'PHARMA'],
  ['FORTIS', 'FORTIS', 'PHARMA'],
  ['AJANTPHARM', 'AJANTA PHARMA', 'PHARMA'],

  // FMCG
  ['HINDUNILVR', 'HUL', 'FMCG'],
  ['ITC', 'ITC', 'FMCG'],
  ['NESTLEIND', 'NESTLE', 'FMCG'],
  ['BRITANNIA', 'BRITANNIA', 'FMCG'],
  ['DABUR', 'DABUR', 'FMCG'],
  ['MARICO', 'MARICO', 'FMCG'],
  ['GODREJCP', 'GODREJ CP', 'FMCG'],
  ['COLPAL', 'COLGATE', 'FMCG'],
  ['TATACONSUM', 'TATA CONSUMER', 'FMCG'],
  ['UBL', 'UBL', 'FMCG'],
  ['VBL', 'VARUN BEV', 'FMCG'],
  ['PATANJALI', 'PATANJALI', 'FMCG'],
  ['BALRAMCHIN', 'BALRAMPUR', 'FMCG'],

  // Metals
  ['TATASTEEL', 'TATA STEEL', 'METAL'],
  ['JSWSTEEL', 'JSW STEEL', 'METAL'],
  ['HINDALCO', 'HINDALCO', 'METAL'],
  ['VEDL', 'VEDANTA', 'METAL'],
  ['SAIL', 'SAIL', 'METAL'],
  ['NMDC', 'NMDC', 'METAL'],
  ['JINDALSTEL', 'JINDAL STEEL', 'METAL'],
  ['NATIONALUM', 'NALCO', 'METAL'],
  ['APLAPOLLO', 'APL APOLLO', 'METAL'],
  ['HINDZINC', 'HINDZINC', 'METAL'],
  ['HINDCOPPER', 'HINDCOPPER', 'METAL'],
  ['JSL', 'JINDAL STAINLESS', 'METAL'],
  ['WELCORP', 'WELCORP', 'METAL'],

  // Energy
  ['RELIANCE', 'RELIANCE', 'OIL & GAS'],
  ['ONGC', 'ONGC', 'OIL & GAS'],
  ['IOC', 'IOC', 'OIL & GAS'],
  ['BPCL', 'BPCL', 'OIL & GAS'],
  ['HINDPETRO', 'HPCL', 'OIL & GAS'],
  ['GAIL', 'GAIL', 'OIL & GAS'],
  ['PETRONET', 'PETRONET', 'OIL & GAS'],
  ['OIL', 'OIL INDIA', 'OIL & GAS'],
  ['MGL', 'MGL', 'OIL & GAS'],
  ['IGL', 'IGL', 'OIL & GAS'],
  ['ATGL', 'ADANI TOTAL GAS', 'OIL & GAS'],

  // Power
  ['NTPC', 'NTPC', 'POWER'],
  ['POWERGRID', 'POWERGRID', 'POWER'],
  ['TATAPOWER', 'TATA POWER', 'POWER'],
  ['ADANIPOWER', 'ADANIPOWER', 'POWER'],
  ['JSWENERGY', 'JSW ENERGY', 'POWER'],
  ['NHPC', 'NHPC', 'POWER'],
  ['SJVN', 'SJVN', 'POWER'],
  ['TORNTPOWER', 'TORNT POWER', 'POWER'],
  ['CESC', 'CESC', 'POWER'],
  ['ADANIGREEN', 'ADANI GREEN', 'POWER'],

  // Cement
  ['ULTRACEMCO', 'ULTRACEMCO', 'CEMENT'],
  ['SHREECEM', 'SHREE CEMENT', 'CEMENT'],
  ['AMBUJACEM', 'AMBUJA', 'CEMENT'],
  ['ACC', 'ACC', 'CEMENT'],
  ['DALBHARAT', 'DALBHARAT', 'CEMENT'],
  ['GRASIM', 'GRASIM', 'CEMENT'],
  ['JKCEMENT', 'JK CEMENT', 'CEMENT'],
  ['RAMCOCEM', 'RAMCO CEM', 'CEMENT'],
  ['INDIACEM', 'INDIA CEM', 'CEMENT'],

  // Capital goods / industrials
  ['LT', 'L&T', 'CAP GOODS'],
  ['SIEMENS', 'SIEMENS', 'CAP GOODS'],
  ['ABB', 'ABB', 'CAP GOODS'],
  ['BHEL', 'BHEL', 'CAP GOODS'],
  ['CUMMINSIND', 'CUMMINS', 'CAP GOODS'],
  ['THERMAX', 'THERMAX', 'CAP GOODS'],
  ['KAYNES', 'KAYNES', 'CAP GOODS'],
  ['DIXON', 'DIXON', 'CAP GOODS'],
  ['POLYCAB', 'POLYCAB', 'CAP GOODS'],
  ['HAVELLS', 'HAVELLS', 'CAP GOODS'],
  ['VOLTAS', 'VOLTAS', 'CAP GOODS'],
  ['CROMPTON', 'CROMPTON', 'CAP GOODS'],
  ['ASTRAL', 'ASTRAL', 'CAP GOODS'],
  ['SUPREMEIND', 'SUPREMEIND', 'CAP GOODS'],
  ['GRINDWELL', 'GRINDWELL', 'CAP GOODS'],
  ['SOLARINDS', 'SOLAR INDS', 'CAP GOODS'],
  ['SCHAEFFLER', 'SCHAEFFLER', 'CAP GOODS'],
  ['HONAUT', 'HONEYWELL', 'CAP GOODS'],
  ['BLUESTARCO', 'BLUESTARCO', 'CAP GOODS'],

  // Defence
  ['BEL', 'BEL', 'DEFENCE'],
  ['HAL', 'HAL', 'DEFENCE'],
  ['BDL', 'BDL', 'DEFENCE'],
  ['MAZDOCK', 'MAZAGON', 'DEFENCE'],
  ['COCHINSHIP', 'COCHIN SHIP', 'DEFENCE'],
  ['DATAPATTNS', 'DATA PATTERNS', 'DEFENCE'],

  // Realty
  ['DLF', 'DLF', 'REALTY'],
  ['GODREJPROP', 'GODREJ PROP', 'REALTY'],
  ['OBEROIRLTY', 'OBEROI', 'REALTY'],
  ['PRESTIGE', 'PRESTIGE', 'REALTY'],
  ['LODHA', 'LODHA', 'REALTY'],
  ['PHOENIXLTD', 'PHOENIX', 'REALTY'],
  ['BRIGADE', 'BRIGADE', 'REALTY'],
  ['SOBHA', 'SOBHA', 'REALTY'],

  // Consumer
  ['TITAN', 'TITAN', 'CONSUMER'],
  ['ASIANPAINT', 'ASIAN PAINT', 'CONSUMER'],
  ['BERGEPAINT', 'BERGER', 'CONSUMER'],
  ['PIDILITIND', 'PIDILITE', 'CONSUMER'],
  ['PAGEIND', 'PAGE IND', 'CONSUMER'],
  ['TRENT', 'TRENT', 'CONSUMER'],
  ['DMART', 'DMART', 'CONSUMER'],
  ['ABFRL', 'ABFRL', 'CONSUMER'],
  ['JUBLFOOD', 'JUBLFOOD', 'CONSUMER'],
  ['DEVYANI', 'DEVYANI', 'CONSUMER'],
  ['NYKAA', 'NYKAA', 'CONSUMER'],

  // Telecom
  ['BHARTIARTL', 'BHARTI AIRTEL', 'TELECOM'],
  ['IDEA', 'IDEA', 'TELECOM'],
  ['INDUSTOWER', 'INDUS TOWER', 'TELECOM'],
  ['TATACOMM', 'TATA COMM', 'TELECOM'],
  ['HFCL', 'HFCL', 'TELECOM'],

  // Financial services / capital markets
  ['HDFCLIFE', 'HDFC LIFE', 'INSURANCE'],
  ['SBILIFE', 'SBI LIFE', 'INSURANCE'],
  ['ICICILIFE', 'ICICI PRU', 'INSURANCE'],
  ['LICI', 'LIC', 'INSURANCE'],
  ['HDFCAMC', 'HDFC AMC', 'CAP MKTS'],
  ['ANGELONE', 'ANGEL ONE', 'CAP MKTS'],
  ['BSE', 'BSE', 'CAP MKTS'],
  ['CDSL', 'CDSL', 'CAP MKTS'],
  ['MCX', 'MCX', 'CAP MKTS'],
  ['PAYTM', 'PAYTM', 'NEW-AGE'],
  ['POLICYBZR', 'POLICYBAZAAR', 'NEW-AGE'],
  ['NUVAMA', 'NUVAMA', 'CAP MKTS'],
  ['360ONE', '360 ONE', 'CAP MKTS'],

  // Chemicals
  ['SRF', 'SRF', 'CHEMICALS'],
  ['PIIND', 'PI INDUSTRIES', 'CHEMICALS'],
  ['DEEPAKNTR', 'DEEPAK NITRITE', 'CHEMICALS'],
  ['UPL', 'UPL', 'CHEMICALS'],
  ['TATACHEM', 'TATA CHEM', 'CHEMICALS'],
  ['NAVINFLUOR', 'NAVIN FLUOR', 'CHEMICALS'],
  ['AARTIIND', 'AARTI INDS', 'CHEMICALS'],
  ['ATUL', 'ATUL', 'CHEMICALS'],
  ['COROMANDEL', 'COROMANDEL', 'CHEMICALS'],
  ['CHAMBLFERT', 'CHAMBAL FERT', 'CHEMICALS'],
  ['GNFC', 'GNFC', 'CHEMICALS'],
  ['DEEPAKFERT', 'DEEPAK FERT', 'CHEMICALS'],

  // Infrastructure / logistics
  ['ADANIPORTS', 'ADANI PORTS', 'INFRA'],
  ['ADANIENT', 'ADANI ENT', 'INFRA'],
  ['CONCOR', 'CONCOR', 'INFRA'],
  ['IRB', 'IRB INFRA', 'INFRA'],
  ['GMRAIRPORT', 'GMR AIRPORTS', 'INFRA'],
  ['RVNL', 'RVNL', 'INFRA'],
  ['IRCON', 'IRCON', 'INFRA'],
  ['KEC', 'KEC', 'INFRA'],
  ['DELHIVERY', 'DELHIVERY', 'INFRA'],

  // Hotels / aviation
  ['INDHOTEL', 'INDIAN HOTELS', 'CONSUMER'],
  ['INDIGO', 'INDIGO', 'INFRA'],
  ['EIHOTEL', 'EIH HOTELS', 'CONSUMER'],

  // Media / new age
  ['ZEEL', 'ZEEL', 'MEDIA'],
  ['SUNTV', 'SUN TV', 'MEDIA'],
  ['PVRINOX', 'PVR INOX', 'MEDIA'],
  ['NAZARA', 'NAZARA', 'MEDIA'],
  ['ETERNAL', 'ETERNAL', 'NEW-AGE'],
  ['SWIGGY', 'SWIGGY', 'NEW-AGE'],
  ['NAUKRI', 'NAUKRI', 'NEW-AGE'],
  ['IRCTC', 'IRCTC', 'NEW-AGE'],
];

/** Old F&O symbols that NSE has since renamed. Search and detail resolve both. */
const ALIASES = Object.freeze({
  LTIM: 'LTM',
  TATAMOTORS: 'TMCV',
  HPCL: 'HINDPETRO',
  ICICIPRULI: 'ICICILIFE',
});

const LISTED_SECTOR = 'NSE LISTED';
const NSE_CSV_URL = 'https://nsearchives.nseindia.com/content/equities/EQUITY_L.csv';
const SNAPSHOT_FILE = path.join(__dirname, '..', 'data', 'nse-universe.json');
const CACHE_FILE = path.join(__dirname, '..', '..', 'data', 'universe-cache.json');
const UNIVERSE_TTL_MS = 24 * 60 * 60 * 1000;
const UNIVERSE_RETRY_MS = 30 * 60 * 1000;
const MIN_LISTED = 500;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
const SERIES_RANK = { EQ: 0, BE: 1, BZ: 2 };

/* ---------------------------------------------------------------- CSV parse */
function parseCsvLine(line) {
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else quoted = false;
      } else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(cur); cur = ''; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

/**
 * Parse NSE's EQUITY_L.csv into [{ symbol, name, series }].
 * Handles a BOM, CRLF or LF line endings, quoted fields and duplicate symbols
 * (the EQ series wins over BE/BZ when a symbol appears twice).
 */
function parseEquityCsv(text) {
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim());
  if (!lines.length) return [];
  const header = parseCsvLine(lines[0]).map(h => h.trim().toUpperCase());
  const iSym = header.indexOf('SYMBOL');
  const iName = header.indexOf('NAME OF COMPANY');
  const iSeries = header.indexOf('SERIES');
  const symAt = iSym >= 0 ? iSym : 0;
  const nameAt = iName >= 0 ? iName : 1;
  const seriesAt = iSeries >= 0 ? iSeries : 2;

  const bySymbol = new Map();
  for (let i = 1; i < lines.length; i++) {
    const cells = parseCsvLine(lines[i]);
    const symbol = String(cells[symAt] || '').trim().toUpperCase();
    if (!symbol || !/^[A-Z0-9&-]+$/.test(symbol)) continue;
    const name = String(cells[nameAt] || '').replace(/\s+/g, ' ').trim();
    const series = String(cells[seriesAt] || '').trim().toUpperCase() || 'EQ';
    const prev = bySymbol.get(symbol);
    if (prev) {
      const prevRank = SERIES_RANK[prev.series] ?? 9;
      const nextRank = SERIES_RANK[series] ?? 9;
      if (nextRank < prevRank) bySymbol.set(symbol, { symbol, name, series });
      continue;
    }
    bySymbol.set(symbol, { symbol, name, series });
  }
  return [...bySymbol.values()];
}

/** "Suzlon Energy Limited" -> "SUZLON ENERGY"; our display names are uppercase. */
function cleanCompanyName(name) {
  return String(name || '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\s.,]+(?:limited|ltd)\.?$/i, '')
    .trim()
    .toUpperCase();
}

function baselineEntries() {
  const seen = new Set();
  const out = [];
  for (const [symbol, name, sector] of STOCKS) {
    if (seen.has(symbol)) continue;
    seen.add(symbol);
    out.push({ symbol, name, sector });
  }
  return out;
}

/**
 * Merge the NSE listed-equity master with the hand-labelled baseline.
 * Baseline names and sectors win on symbol matches; the rest keep their
 * cleaned company name and get the "NSE LISTED" sector. Symbols missing from
 * the master are dropped, so stale F&O codes never ghost the board.
 */
function mergeUniverse(listed, baseline = STOCKS) {
  const baseBySymbol = new Map();
  for (const [symbol, name, sector] of baseline) {
    if (!baseBySymbol.has(symbol)) baseBySymbol.set(symbol, { name, sector });
  }
  const aliasByTarget = new Map();
  for (const [alias, target] of Object.entries(ALIASES)) {
    if (!aliasByTarget.has(target)) aliasByTarget.set(target, []);
    aliasByTarget.get(target).push(alias);
  }

  const source = Array.isArray(listed) && listed.length
    ? listed
    : baselineEntries().map(e => ({ symbol: e.symbol, name: '', series: 'EQ' }));

  const out = [];
  const seen = new Set();
  for (const item of source) {
    const symbol = String(item && item.symbol || '').trim().toUpperCase();
    if (!symbol || seen.has(symbol)) continue;
    seen.add(symbol);
    const base = baseBySymbol.get(symbol);
    const aliases = aliasByTarget.get(symbol);
    const entry = {
      symbol,
      name: base ? base.name : (cleanCompanyName(item.name) || symbol),
      sector: base ? base.sector : LISTED_SECTOR,
      yahoo: symbol + '.NS',
      series: String(item.series || 'EQ').trim().toUpperCase() || 'EQ',
    };
    if (aliases && aliases.length) entry.aliases = aliases.slice();
    out.push(entry);
  }
  out.sort((a, b) => a.symbol.localeCompare(b.symbol));
  return out;
}

/* ------------------------------------------------------------ data on disk */
function readUniverseFile(file) {
  try {
    if (!fs.existsSync(file)) return null;
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const rows = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.rows) ? raw.rows : []);
    const listed = rows.map(r => (Array.isArray(r)
      ? { symbol: r[0], name: r[1], series: r[2] }
      : { symbol: r && r.symbol, name: r && r.name, series: r && r.series }))
      .filter(r => r.symbol);
    if (!listed.length) return null;
    return { fetchedAt: (raw && raw.fetchedAt) || null, rows: listed };
  } catch (_) {
    return null;
  }
}

async function writeUniverseCache(fetchedAt, listed) {
  try {
    await fs.promises.mkdir(path.dirname(CACHE_FILE), { recursive: true });
    const payload = {
      source: NSE_CSV_URL,
      fetchedAt,
      rows: listed.map(x => [x.symbol, x.name, x.series || 'EQ']),
    };
    const tmp = CACHE_FILE + '.tmp';
    await fs.promises.writeFile(tmp, JSON.stringify(payload));
    await fs.promises.rename(tmp, CACHE_FILE);
  } catch (_) { /* cache is best-effort */ }
}

/* ---------------------------------------------------------------- live state */
const UNIVERSE = [];
let universeMeta = {
  source: 'baseline',
  fetchedAt: null,
  lastAttemptAt: 0,
  lastError: null,
};

function loadInitialUniverse() {
  const cache = readUniverseFile(CACHE_FILE);
  const bundled = readUniverseFile(SNAPSHOT_FILE);
  const pick = cache && cache.rows.length >= MIN_LISTED ? { ...cache, source: 'cache' }
    : bundled && bundled.rows.length >= MIN_LISTED ? { ...bundled, source: 'bundled' }
      : null;
  if (pick) {
    let entries = mergeUniverse(pick.rows, STOCKS);
    if (entries.length < MIN_LISTED) entries = mergeUniverse(readUniverseFile(SNAPSHOT_FILE)?.rows || [], STOCKS);
    UNIVERSE.splice(0, UNIVERSE.length, ...entries);
    universeMeta = {
      source: pick.source,
      fetchedAt: pick.fetchedAt || null,
      lastAttemptAt: pick.fetchedAt ? Date.parse(pick.fetchedAt) || 0 : 0,
      lastError: null,
    };
    return;
  }
  UNIVERSE.splice(0, UNIVERSE.length, ...mergeUniverse([], STOCKS));
}

loadInitialUniverse();

function getActiveUniverse() {
  return UNIVERSE;
}

function getUniverseMeta() {
  return { ...universeMeta, count: UNIVERSE.length };
}

/**
 * Pull the NSE listed-equity master. Skipped while the last good copy is under
 * a day old, and throttled after a failure so an offline box never stalls the
 * quote refresh. On success the exported UNIVERSE array is mutated in place.
 */
async function refreshUniverse(opts = {}) {
  const now = opts.now != null ? opts.now : Date.now();
  const force = !!opts.force;
  const fetchedMs = universeMeta.fetchedAt ? Date.parse(universeMeta.fetchedAt) || 0 : 0;
  const fresh = fetchedMs > 0 && now - fetchedMs < UNIVERSE_TTL_MS;
  const retryBlocked = universeMeta.lastAttemptAt > 0 && now - universeMeta.lastAttemptAt < UNIVERSE_RETRY_MS;
  if (!force && (fresh || retryBlocked)) {
    return { ok: true, skipped: true, count: UNIVERSE.length, source: universeMeta.source, fetchedAt: universeMeta.fetchedAt };
  }

  const fetchImpl = opts.fetchImpl || fetch;
  try {
    const res = await fetchImpl(NSE_CSV_URL, {
      headers: {
        'User-Agent': UA,
        'Accept': 'text/csv,text/plain,*/*',
        'Accept-Language': 'en-IN,en;q=0.9',
      },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const listed = parseEquityCsv(await res.text());
    if (listed.length < MIN_LISTED) throw new Error('only ' + listed.length + ' listed rows');
    const next = mergeUniverse(listed, STOCKS);
    const changed = next.length !== UNIVERSE.length
      || next.some((s, i) => s.symbol !== UNIVERSE[i].symbol || s.name !== UNIVERSE[i].name || s.sector !== UNIVERSE[i].sector);
    UNIVERSE.splice(0, UNIVERSE.length, ...next);
    const fetchedAt = new Date(now).toISOString();
    universeMeta = { source: 'nse', fetchedAt, lastAttemptAt: now, lastError: null };
    if (opts.writeCache !== false) await writeUniverseCache(fetchedAt, listed);
    return { ok: true, skipped: false, count: UNIVERSE.length, changed, source: 'nse', fetchedAt };
  } catch (err) {
    universeMeta = { ...universeMeta, lastAttemptAt: now, lastError: err.message || String(err) };
    return { ok: false, error: universeMeta.lastError, count: UNIVERSE.length, source: universeMeta.source };
  }
}

/* ---------------------------------------------------------------- symbol lookup */
function normalizeSymbol(raw) {
  let symbol = String(raw == null ? '' : raw).trim().toUpperCase().replace(/\.NS$/, '');
  return ALIASES[symbol] || symbol;
}

/** Resolve user input (old symbol alias, lowercase, ".NS") to a universe entry. */
function resolveSymbol(raw) {
  const symbol = normalizeSymbol(raw);
  const stock = UNIVERSE.find(s => s.symbol === symbol) || null;
  return { symbol, stock };
}

module.exports = {
  UNIVERSE, STOCKS, ALIASES, LISTED_SECTOR, NSE_CSV_URL, SNAPSHOT_FILE, CACHE_FILE,
  UNIVERSE_TTL_MS, parseEquityCsv, cleanCompanyName, mergeUniverse, normalizeSymbol,
  resolveSymbol, getActiveUniverse, getUniverseMeta, refreshUniverse,
};
