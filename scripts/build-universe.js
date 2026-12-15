'use strict';

/**
 * Regenerates server/data/nse-universe.json from NSE's listed-equities master.
 *
 *   node scripts/build-universe.js
 *   npm run build:universe
 *
 * The snapshot is bundled so the first boot has the full listed universe even
 * if NSE is slow or unreachable. The server also refreshes it daily at runtime.
 */

const fs = require('fs');
const path = require('path');
const { parseEquityCsv, NSE_CSV_URL } = require('../server/lib/universe');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
const OUT = path.join(__dirname, '..', 'server', 'data', 'nse-universe.json');

async function main() {
  const res = await fetch(NSE_CSV_URL, {
    headers: { 'User-Agent': UA, Accept: 'text/csv,text/plain,*/*', 'Accept-Language': 'en-IN,en;q=0.9' },
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) throw new Error('NSE CSV request failed: HTTP ' + res.status);
  const listed = parseEquityCsv(await res.text());
  if (listed.length < 500) throw new Error('NSE CSV parsed suspiciously few symbols: ' + listed.length);

  const series = {};
  for (const row of listed) series[row.series] = (series[row.series] || 0) + 1;

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  const payload = {
    source: NSE_CSV_URL,
    fetchedAt: new Date().toISOString(),
    count: listed.length,
    rows: listed.map(x => [x.symbol, x.name, x.series]),
  };
  fs.writeFileSync(OUT, JSON.stringify(payload));
  console.log(`wrote ${listed.length} symbols (${Object.entries(series).map(([k, v]) => `${k}=${v}`).join(' ')}) -> ${path.relative(process.cwd(), OUT)}`);
}

main().catch(err => {
  console.error(err.message);
  process.exit(1);
});
