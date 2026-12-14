'use strict';

/**
 * Export/share tests. CSV, plan text, session brief, backup envelopes, filenames
 * and deep links; no DOM and no browser.
 *
 *   npm test
 */

import assert from 'node:assert/strict';
import {
  BACKUP_APP, BACKUP_KIND, BACKUP_VERSION, BACKUP_SECTIONS,
  money, pctText, sessionDateLabel, istStamp, csvCell, toCsv,
  marketCsv, planText, sessionBriefMarkdown,
  makeBackup, parseBackup, summarizeBackup, formatBackupSummary, backupEntries,
  exportFilename, shareUrl,
} from '../public/js/lib/export.js';

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ok  ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.log(`  FAIL ${name}`);
    console.log(`       ${err.message.split('\n').join('\n       ')}`);
  }
}

const setup = {
  side: 'bull',
  entry: 1246.8,
  zoneTop: 1246.8,
  zoneBottom: 1244,
  stop: 1243.23,
  riskPct: 0.29,
  targets: [
    { label: 'R1', price: 1260 },
    { label: 'R2', price: 1270 },
  ],
  rr: 6.5,
  conviction: 82,
  invalidation: 'A 5-minute close below 1243.23',
};

const pick = {
  symbol: 'LODHA',
  name: 'LODHA',
  sector: 'REALTY',
  side: 'bull',
  price: 1259.2,
  pct: 4.44,
  score: 78,
  rank: 1,
  analysis: { setup },
};

const board = {
  ok: true,
  source: 'yahoo',
  status: { analyzed: 35 },
  market: {
    total: 235,
    bullCount: 102,
    bearCount: 133,
    flatCount: 0,
    breadthPct: 43,
    avgPct: -0.11,
    medianPct: -0.22,
    participation: 47.66,
    sessionDate: '2026-12-14',
    label: 'Closed · opens Tue',
    ist: '15:55',
    leading: { sector: 'CAP MKTS', avg: 2.12 },
    lagging: { sector: 'PSU BANK', avg: -3.24 },
    context: {
      indexes: [
        { key: 'nifty', label: 'NIFTY 50', price: 25931.5, pct: 0.04 },
      ],
    },
  },
  board: {
    bull: [{ ...pick, rank: 1 }],
    bear: [{
      symbol: 'PNB', name: 'PUNJAB NATIONAL BANK', sector: 'PSU BANK', side: 'bear',
      price: 101.2, pct: -3.4, score: 61, rank: 1,
    }],
  },
  picks: {
    bull: [pick],
    bear: [],
  },
};

const backupData = {
  journal: [{ symbol: 'LODHA', side: 'bull' }],
  paper: {
    settings: { equity: 500000, riskPct: 1 },
    trades: [
      { symbol: 'LODHA', status: 'open' },
      { symbol: 'PNB', status: 'closed' },
    ],
  },
  watchlist: ['LODHA', 'PNB'],
  alerts: [
    { symbol: 'LODHA', status: 'active' },
    { symbol: 'PNB', status: 'triggered' },
  ],
  screen: { minScore: 60 },
  savedScreens: [{ name: 'Momentum' }],
  theme: 'dark',
};

test('money formats Indian grouping and handles missing values', () => {
  assert.equal(money(25931.5), '25,931.50');
  assert.equal(money(1246.8, 0), '1,247');
  assert.equal(money(null), '—');
  assert.equal(money('nope'), '—');
});

test('pctText keeps the sign and two decimals', () => {
  assert.equal(pctText(4.44), '+4.44%');
  assert.equal(pctText(-0.11), '-0.11%');
  assert.equal(pctText(0), '0.00%');
  assert.equal(pctText(null), '—');
});

test('sessionDateLabel and istStamp are deterministic', () => {
  assert.equal(sessionDateLabel('2026-12-14'), 'Monday, 14 December 2026');
  assert.equal(sessionDateLabel('bad'), 'latest session');
  assert.equal(istStamp(new Date('2026-12-14T10:20:00.000Z')), '14 Dec 2026, 15:50 IST');
});

test('csvCell quotes commas, quotes and newlines', () => {
  assert.equal(csvCell('plain'), 'plain');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('one\ntwo'), '"one\ntwo"');
  assert.equal(csvCell(null), '');
});

test('toCsv writes labels, values and computed columns', () => {
  const csv = toCsv(
    [{ key: 'symbol', label: 'symbol' }, { key: 'move', label: 'move', value: row => row.pct }],
    [{ symbol: 'M&M', pct: 1.5 }, { symbol: 'A,B', pct: -2 }],
  );
  assert.equal(csv.split('\r\n')[0], 'symbol,move');
  assert.match(csv, /M&M,1\.5/);
  assert.match(csv, /"A,B",-2/);
});

test('marketCsv exposes the board columns and sweep details', () => {
  const csv = marketCsv([{
    ...pick,
    pick: true,
    pickRank: 1,
    eventRisk: false,
    choppy: false,
    sweep: { dir: 'bear', label: 'SWING H', level: 2043, score: 84, timeLabel: '15:25' },
  }]);
  const [head, row] = csv.split('\r\n');
  assert.equal(head.split(',')[0], 'rank');
  assert.match(head, /sweep/);
  assert.match(row, /^1,LODHA/);
  assert.match(row, /LONG/);
  assert.match(row, /pick-1/);
  assert.match(row, /above SWING H 2,043\.00/);
  assert.match(row, /84\/100/);
});

test('planText carries the full trade plan and disclaimer', () => {
  const text = planText(pick, { url: 'https://example.test/terminal?symbol=LODHA' });
  assert.match(text, /^LODHA · LONG · LODHA/);
  assert.match(text, /LTP 1,259\.20 · \+4\.44% · Rank #1/);
  assert.match(text, /Entry Z: 1,246\.80 \(1,244\.00–1,246\.80\)/);
  assert.match(text, /Stop: 1,243\.23 \(0\.29% risk\)/);
  assert.match(text, /Targets: R1 1,260\.00 · R2 1,270\.00/);
  assert.match(text, /R:R 6\.5 · conviction 82/);
  assert.match(text, /Invalidation: A 5-minute close below 1243\.23/);
  assert.match(text, /https:\/\/example\.test\/terminal\?symbol=LODHA/);
  assert.match(text, /Plan only\. Not investment advice\./);
});

test('planText handles a name with no clean setup', () => {
  const text = planText({ symbol: 'HDFCBANK', name: 'HDFC BANK', side: 'bull', row: { price: 875, pct: 0.85 } });
  assert.match(text, /^HDFCBANK · LONG · HDFC BANK/);
  assert.match(text, /No clean setup this session\./);
  assert.match(text, /Plan only/);
});

test('sessionBriefMarkdown covers the tape, picks and board', () => {
  const brief = sessionBriefMarkdown(board, {
    generatedAt: new Date('2026-12-14T10:20:00.000Z'),
    url: 'https://example.test/terminal',
  });
  assert.match(brief, /^# Stockie session brief — Monday, 14 December 2026/);
  assert.match(brief, /\*\*Breadth:\*\* 43% — 102 up \/ 133 down \/ 0 flat/);
  assert.match(brief, /\*\*Leading sector:\*\* CAP MKTS \+2\.12%/);
  assert.match(brief, /\*\*NIFTY 50:\*\* 25,931\.50 \(\+0\.04%\)/);
  assert.match(brief, /### Long/);
  assert.match(brief, /\*\*LODHA\*\* · REALTY · score 78 · LTP 1,259\.20 \(\+4\.44%\)/);
  assert.match(brief, /Z 1,246\.80 · stop 1,243\.23 · R1 1,260\.00 · R2 1,270\.00 · 6\.5R · conviction 82/);
  assert.match(brief, /No clean short setup this session/);
  assert.match(brief, /\| Side \| # \| Contract \| Sector \| Score \| Move \|/);
  assert.match(brief, /\*\*PNB\*\*/);
  assert.match(brief, /Generated 14 Dec 2026, 15:50 IST by \*\*Stockie\*\*/);
  assert.match(brief, /Not investment advice/);
});

test('sessionBriefMarkdown survives missing data', () => {
  const brief = sessionBriefMarkdown(null);
  assert.match(brief, /No session data available yet/);
});

test('makeBackup builds a versioned Stockie envelope', () => {
  const backup = makeBackup(backupData, {
    exportedAt: new Date('2026-12-14T10:20:00.000Z'),
    origin: 'https://example.test',
  });
  assert.equal(backup.app, BACKUP_APP);
  assert.equal(backup.kind, BACKUP_KIND);
  assert.equal(backup.version, BACKUP_VERSION);
  assert.equal(backup.exportedAt, '2026-12-14T10:20:00.000Z');
  assert.equal(backup.origin, 'https://example.test');
  assert.deepEqual(backup.data, backupData);
});

test('parseBackup round-trips and summarizes every section', () => {
  const result = parseBackup(JSON.stringify(makeBackup(backupData, {
    exportedAt: new Date('2026-12-14T10:20:00.000Z'),
  })));
  assert.equal(result.ok, true);
  assert.deepEqual(result.errors, []);
  assert.equal(result.backup.data.theme, 'dark');
  assert.deepEqual(result.summary, {
    journal: 1,
    paper: 2,
    paperOpen: 1,
    watchlist: 2,
    alerts: 2,
    alertsActive: 1,
    savedScreens: 1,
    hasScreen: true,
    theme: 'dark',
  });
  assert.equal(formatBackupSummary(result.summary), '1 journal entry · 2 paper trades (1 open) · 2 watch names · 2 alerts · 1 saved screen');
});

test('parseBackup rejects malformed envelopes', () => {
  assert.equal(parseBackup('{nope').errors[0], 'The file is not valid JSON.');
  assert.equal(parseBackup([]).ok, false);
  assert.equal(parseBackup({ app: 'other', kind: BACKUP_KIND, version: 1, data: {} }).ok, false);
  assert.match(parseBackup({ app: BACKUP_APP, kind: BACKUP_KIND, version: 9, data: {} }).errors[0], /Unsupported/);
  assert.equal(parseBackup({ app: BACKUP_APP, kind: BACKUP_KIND, version: 1 }).ok, false);
});

test('parseBackup rejects sections with the wrong shape', () => {
  const badJournal = parseBackup(makeBackup({ journal: {} }));
  assert.equal(badJournal.ok, false);
  assert.match(badJournal.errors[0], /Journal must be a list/);

  const badPaper = parseBackup(makeBackup({ paper: { settings: {} } }));
  assert.equal(badPaper.ok, false);
  assert.match(badPaper.errors[0], /trades list/);

  const badTheme = parseBackup(makeBackup({ theme: 7 }));
  assert.equal(badTheme.ok, false);
  assert.match(badTheme.errors[0], /Theme must be text/);
});

test('backupEntries only returns sections present in the file', () => {
  const backup = makeBackup({ journal: [], watchlist: ['LODHA'] });
  const entries = backupEntries(backup);
  assert.deepEqual(entries.map(e => e.id), ['journal', 'watchlist']);
  assert.equal(entries[1].key, 'stockie.watchlist.v1');
  assert.deepEqual(entries[1].value, ['LODHA']);
  assert.equal(BACKUP_SECTIONS.length, 7);
});

test('exportFilename slugs the prefix and stamps the date', () => {
  assert.equal(exportFilename('chart LODHA', 'png', new Date('2026-12-14T10:20:00Z')), 'stockie-chart-lodha-2026-12-14.png');
  assert.equal(exportFilename('', 'txt', new Date('2026-12-14T10:20:00Z')), 'stockie-export-2026-12-14.txt');
});

test('shareUrl sets the symbol and preserves other params', () => {
  assert.equal(
    shareUrl('https://example.test/terminal?ref=x#board', 'lodha'),
    'https://example.test/terminal?ref=x&symbol=LODHA',
  );
  assert.equal(
    shareUrl('https://example.test/terminal?symbol=OLD', 'M&M'),
    'https://example.test/terminal?symbol=M%26M',
  );
  assert.equal(
    shareUrl('https://example.test/terminal?symbol=OLD', ''),
    'https://example.test/terminal',
  );
});

const failed = failures.length;
console.log(`\n${passed} passed, ${failed} failed`);
if (failed) {
  for (const { name, err } of failures) console.error(`\n${name}\n${err.stack}`);
  process.exit(1);
}
