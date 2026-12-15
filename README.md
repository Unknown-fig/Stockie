# Stockie

A free, no-signup market-structure terminal for NSE-listed stocks. It scores the
shape of every move, draws the order block behind it, and prints three long and
three short ideas with the entry, stop, targets and the exact invalidation.

No account. No payment. No cloud journal. The app runs on your machine and keeps
your trade log in this browser only.

```
npm start          # http://127.0.0.1:4180
npm test           # engine smoke tests, no network
```

On Windows you can also double-click `start.bat`.

Requires **Node.js 20+** (no dependencies to install) and an internet connection
for live quotes. When Yahoo is unreachable the engine falls back to a
deterministic demo session, clearly labelled `DEMO` in the UI.

---

## What is in the terminal

| View | What it answers |
| --- | --- |
| **Pulse** | Breadth, average move, turnover, the hero **money-flow overview chart** (every stock's estimated inflow vs outflow on one shared scale), market map, a large featured 5-minute candlestick chart with order blocks, a sweep radar, and the leaders on each side. The index context strip keeps NIFTY 50, BANKNIFTY and India VIX in view. |
| **Picks** | Three longs and three shorts. Entry zone, stop, R:R, targets, conviction and a chart. |
| **Board** | The top 20 names per side, scored 0–100, with event-risk and choppy names filtered out. |
| **Sectors** | Rotation: average move, breadth and the names driving each sector. |
| **X-Ray** | Every quoted NSE-listed stock in one sortable, filterable table (250 rows per page with Show more), including relative strength versus NIFTY. |
| **Screen** | A saved query over the scanned universe: text, side, sector, score, move, RS, turnover and event/choppy/pick flags. |
| **Watch** | A browser-local watchlist plus one-shot level alerts on price, session move, RS, board score and sweep quality. |
| **Flow** | Advance/decline through the session and sector pressure. |
| **Ledger** | Every published pick recorded after the close and graded: fill, target, stop, expiry and R outcome. |
| **Journal** | Local-only trade log with open risk, R multiples, win rate, profit factor and an equity curve. CSV export. |
| **Paper** | Position sizing from capital and risk budget, a local paper book marked against scanned quotes, and open/closed trade stats. |
| **Guide** | The full methodology, limitations and data notes. |

The interface is a Matrix-inspired dark terminal: near-black green-tinted
surfaces, phosphor-green signal accents and terminal red for downside, shared
across the landing page, guide and terminal.
It is built independently and shares no code, assets or branding with any paid
terminal.

## The method in one minute

1. **Score the path, not just the move.** Each stock gets a 0–100 score from:
   - 30% magnitude of the move
   - 24% path efficiency (net move ÷ total distance travelled)
   - 18% close location inside the day's range
   - 10% bar-to-bar consistency
   - 9% recent thrust
   - 5% mean / VWAP-proxy alignment
   - 4% session move
   - A give-back penalty of up to 55% for a move that surrendered its range.
   - Choppy names are forced to zero and drop off the board.
2. **Find the footprint.** An order block is the last opposite 5-minute candle
   before a displacement that breaks a swing or the first 15-minute range.
   Blocks are tracked through their life: `fresh`, `tested`, `invalid`.
3. **Build a tradable plan.** Entry is the block edge, stop is beyond the far
   edge plus ATR, targets are the next swing/round level (R1/R2), and liquidity
   sits at S2–S4 / R2–R4. Setups under 1.5R do not become picks.
4. **Cap the list.** Top three per side, maximum two from one sector, event-risk
   names excluded (`|move| >= 8%` or a gap down of 6%+). When fewer than three
   names survive, only the surviving names are printed.
5. **Grade the calls.** After the session closes, every published pick is written
   to a server-local ledger with its entry, stop, targets and source. Later
   5-minute candles fill it at Z, hit targets or stops, expire unfilled after
   five sessions, or close at the last price after ten. The ledger is the
   scorecard for the screen, not a separate signal list.
6. **Keep the tape in view.** A compact strip carries NIFTY 50, BANKNIFTY and
   India VIX. X-Ray prints each name's session return minus NIFTY's in
   percentage points, and the detail chart overlays a rebased NIFTY line.

The weighted score can be opened up in the detail modal: **Why this score**
shows each ingredient's raw reading, its weight, the points it actually added,
the give-back penalty and any choppy reason. Nothing in the ranking is hidden
arithmetic.

The **Watchlist** keeps the names you care about beside five alert conditions:
price, session move, relative strength versus NIFTY, board score and sweep
quality. All live in
`localStorage` — no account, no upload. Alerts are evaluated on each board
refresh while the tab is open, fire once when their condition is true, and then
wait to be re-armed. Desktop notifications are optional and use the browser
Notification API; the in-app toast always fires.

Every detail chart carries **5m / 15m / 30m / 60m** tabs and a **Replay** mode.
The higher timeframes are aggregated in the browser from five sessions of
5-minute candles, so each session starts a fresh bucket grid and the closing
partial is kept. Trend chips read an EMA9/EMA21 stack on every timeframe and
show when all four agree. Replay steps through the current session one bar at a
time; each frame is the session truncated on the server and re-analyzed by the
same order-block engine, so no future bar or completed-session score can leak
into the displayed structure. Space plays and pauses, the arrow keys step, and
the scrubber jumps.

The **Paper** view turns a plan into a sized position without talking to a
broker. You set account equity and the percentage you are willing to lose on one
idea; quantity is the smaller of what that risk budget buys (`equity × risk% ÷
|entry − stop|`) and what the capital can fund (`equity ÷ entry`). The readout
updates as you type and shows risk per share, position value, risk at the stop,
reward and R:R, with warnings when the size is capped by capital, the R:R is
below 1.5, or the risk percentage is aggressive.

Trades fill immediately at the entry you type — there is no waiting for a touch,
no partial fill and no slippage model. An open position is marked against the
last scanned quote on every board refresh while the tab is open, and closes at
that quote when it crosses the stop or first target. That marking is optimistic
compared with the ledger: the ledger grades a 5-minute bar stop-first, while the
paper book only sees the last quote of a refresh, so a bar that traded through
both levels can resolve either way. **Paper trade** on a detail card copies the
plan's own entry, stop and first target; **Last** deliberately fills at the live
price instead. The book holds up to 200 trades in `localStorage` under
`stockie.paper.v1`; closed trades can be removed or cleared, nothing is sent
to the server, and the full local backup is the only copy. There is no
standalone paper CSV.

The exact rules and caveats are in the in-app **Guide** (`/guide`).

The **Screen** view is a query engine over the same scanned universe, not a
second scanner. It composes a text search with side, sector, minimum score,
minimum absolute move, relative-strength direction, minimum turnover and three
flags: published picks only, include event-risk names, include choppy names. The
default hides choppy names but keeps event-risk names — the **Clean names**
preset is that view. **Leaders**, **Laggards**, **Liquid tape** and **Published
picks** are one-click starting points; they only fill the controls, so every
term remains editable and the active filter count tells you how far you have
moved from the default. The header prints matches out of the scanned universe,
the long/short split, average score, and the pick and sector counts.

Click any column to sort it. A row opens the same detail card as the board,
including **Paper trade** and **Add to journal**. X-Ray's **Screen this** copies
its text, side and sector filters into the screener, so a name found in the full
table can become the seed of a narrower query.

The working query survives reloads in `localStorage` under
`stockie.screen.v1`; up to eight named screens are kept under
`stockie.screen.saved.v1`. Clearing site data deletes both. Saved screens store
the query, not a frozen result: reopening one re-runs it against the latest
scan. The screener cannot look back at yesterday's board.

### Money flow overview

The hero chart on Pulse, directly under the stats strip, answers one question
for the whole tape: where is money estimated to be moving? Every scanned stock
with usable turnover is placed on a single shared ₹ crore scale — estimated
outflows on the left, estimated inflows on the right — ranked from largest to
smallest and paired by rank, so the heaviest names sit on the top row and the
balance of the tape is readable at a glance. The header prints the net estimate
and a buyers/sellers verdict, and a three-cell strip adds total money coming in,
total money leaving, and a buyers-versus-sellers split meter. Hovering a row
shows its pressure, turnover and close location; clicking any bar opens that
stock's detail modal. The card carries an amber **Estimate · not exchange
fund-flow data** tag and states the formula in its footer.

The figure is an estimate built from price action and turnover, not exchange
fund-flow data. For each stock, flow pressure runs from −1 to +1:

- **60% close location** — where the last price sits in the day's high–low
  range, rescaled so the low is −1 and the high is +1. The engine's
  `metrics.rangePos` (0–100) is preferred when present; the chart falls back to
  `(price − dayLow) / (dayHigh − dayLow)` and treats a missing or flat range as
  mid-range.
- **40% session move** — the percentage change divided by 3% and capped at ±1.

Turnover is multiplied by that pressure: a positive result is estimated net
inflow, a negative result estimated net outflow. Stocks whose pressure works
out to exactly zero, or that have no usable turnover, are counted as neutral and
left off the bars. Inflows and outflows are summed separately for the stat
strip; their sum is the directional turnover behind the split meter, and their
difference is the net estimate and verdict. Values of ₹100 crore and above round
to whole crore; smaller values keep one decimal when needed. Outflow rows show
negative figures and inflow rows positive ones, both read against the single
₹ crore axis.

The estimate inherits every limitation of its inputs. A stock that closes at its
high on light turnover produces a large inflow estimate even if the buying was
one large order; a heavy name that sells off late can still rank as a large
outflow while buyers absorb it. Block deals, delivery percentages, index
rebalancing and FII/DII flows are invisible to it. Use it as a quick read of
where the session's turnover leaned, not as a measure of institutional
positioning.

### Liquidity sweeps

A **sweep** is a single 5-minute candle that trades through a level and closes
back on the side it came from: a wick above a high that closes below it, or a
wick below a low that closes above it. Stockie tracks the opening-range high and
low from the first three candles of the session, plus every confirmed swing high
and low. A swing only becomes usable three bars after its pivot, because the two
right-hand bars are needed to confirm it. From the fourth bar on, each tracked
level can be swept once.

The pierce must clear a noise floor — the larger of 8% of ATR and 0.04% of
price — and the candle must close back beyond the level. The level is then
consumed: its first sweep is the only one, and a 5-minute close through the
level counts as a breakout instead. If a candle sweeps several levels in the
same direction, only the highest-quality hit is kept.

Quality is 0–100 and combines the size of the pierce in ATR, the distance it
closed back inside, where it closed within its own range, whether the body
rejected the move, whether the level was the opening range or a swing, and
whether the next three candles closed beyond the sweep candle's extreme in the
sweep direction. Events under 40 are discarded. The detail card labels the
result **followed** or **held** and prints the pierce and close-back in ATR.

- **Sweep radar** on Pulse lists the six most recent summaries, newest first,
  and goes quiet when the latest is more than 24 bars old.
- **Badges** appear on board, pick and watch rows only while the sweep is at
  most 12 bars old and scores at least 45.
- **The detail chart** draws the latest two swept levels as dashed lines with a
  diamond at the wick.
- **Sweep quality** is available as a 0–100 alert metric.

Sweep detection covers only the names the engine charts: the ten highest-ranked
names on each side plus any current pick, roughly 26 charts per session. It is
not run across the whole listed universe; any other stock is charted and
analysed on demand when opened. A sweep is an observation about where resting
orders were taken, not a directional prediction.

### Export, share and backup

The share button in the topbar opens one **Export & share** desk over the
terminal. Everything is generated in the page: no account, upload, tracking
request or third-party service. The desk has four cards.

- **Session brief** — copy or download a Markdown note with breadth, average
  move, leading and lagging sectors, the benchmark, all six picks with Z, stop
  and targets, and the top five names per side. It carries the generated IST
  timestamp and a disclaimer, so it can be pasted into a note or chat as-is.
- **One plan** — choose the open chart, any session pick, a watched name or any
  scanned stock. Copy the plain-text plan with its deep link, open the chart,
  or download a branded 1600-pixel PNG of the visible chart with its marked
  levels, header and footer. The PNG button is enabled only while that stock's
  chart is mounted.
- **Rows as CSV** — download the board (top 20 per side), the current screener
  result, or the journal. All three use the same fifteen columns: rank, symbol,
  name, sector, side, LTP, move, RS, percentile, score, turnover, pick, event
  risk, choppy and sweep. Values are quoted and escaped for a spreadsheet.
- **Backup** — download one JSON envelope containing the browser sections that
  exist at that moment: journal, paper book, watchlist, alerts, current screen,
  saved screens and theme. Restore validates the app name, kind, version, section
  shapes and the 2 MB size limit before writing anything, then replaces only the
  sections present in the file. Missing sections stay untouched, and the terminal
  reloads when it finishes.

A deep link looks like `/terminal?symbol=LODHA`. Opening it boots the terminal,
opens that chart and then removes `symbol` from the address bar while preserving
any other parameters, so a refresh does not reopen the modal. The link is a local
address: it only works against the same Stockie server, and no symbol or plan is
sent anywhere.

### Install, offline and gestures

The phone button in the topbar opens an **Install & offline** panel. It reports
whether this copy is a browser tab or an installed app, whether the service
worker is controlling the page, what is in the cache and when the cached scan
was written. When the browser offers an install prompt it appears as a button;
otherwise the panel prints the browser or iOS **Add to Home Screen** steps. The
same panel can reload the terminal or delete the offline copy.

There is no build step and no app store. `manifest.webmanifest` supplies the
name, icons, standalone display and four shortcuts; `sw.js` precaches the shell
and keeps network-first copies of `/api/board`, `/api/universe` and
`/api/ledger`. Code and pages stay network-first so a local edit appears on the
next load; icons are cache-first. When the network is gone the worker replies
with the cached page or scan and marks the response `X-Stockie-Stale` with
`X-Stockie-Cached-At`, which is what raises the amber **Cached session** banner.

Offline, the shell and last scan still open. Alerts and paper-trade marking pause
on a stale response, because a cached quote must not fire a level or close a
position. A chart that was never opened is not in the cache, so detail views can
still fail offline. The installed app and the browser tab share the same
`localStorage`; installation does not create an account or move any data.

On a narrow touch screen, swipe left or right to step through the views in rail
order, pull down at the top of the page past the threshold to refresh the board,
or use `[` and `]` from a keyboard. The swipe is ignored when it starts in a
chart, form, button, link or open panel, and browser edge gestures take
precedence. A one-time hint explains the gestures after the first mobile load.

## Data engine

- **Source:** Yahoo Finance's free chart endpoints (`v7/finance/spark` for bulk
  5-minute closes, `v8/finance/chart` for 5-minute OHLC). No API key.
- **Universe:** every NSE-listed equity (~2,650 EQ/BE/BZ symbols), merged with
  the ~240 hand-labelled F&O names for short display names and sectors. The
  rest keep their cleaned company name and sit in the `NSE LISTED` sector,
  mapped to Yahoo's `.NS` symbols. Old symbols (`LTIM`, `TATAMOTORS`, `HPCL`,
  `ICICIPRULI`) resolve as aliases.
- **Listed master:** bundled in `server/data/nse-universe.json` (generated by
  `npm run build:universe` from NSE `EQUITY_L.csv`) and refreshed at runtime
  once a day, with a 30-minute retry throttle on failure. The live cache is
  written to the gitignored `data/universe-cache.json`.
- **Full coverage:** the scan requests quotes for all listed names, so X-Ray,
  the screener and money flow cover every quoted stock. Symbols with no live
  quote stay searchable as listing stubs and load on demand. The chart provider
  tries `1d`/`5m`, `5d`/`5m`, then `1mo`/`1d` daily candles, and the detail view
  labels the daily fallback.
- **Refresh:** every 60 seconds while the market is open, every 5 minutes when
  closed. Individual chart analyses are cached for 4.5 minutes.
- **Snapshot:** the last good board is written to `data/snapshot.json`, so a
  restart can render immediately while a fresh fetch runs.
- **Fallback:** deterministic demo data, explicitly labelled, if the feed fails.
  The demo tape synthesises NIFTY, BANKNIFTY and VIX from the same universe paths,
  so the context strip still works offline.
- **Index context:** `^NSEI`, `^NSEBANK` and `^INDIAVIX` ride along in the same
  bulk spark request. NIFTY is the relative-strength benchmark; its 5-minute
  series is also what the detail chart rebases for the overlay.
- **Ledger:** picks are recorded once per session, side and symbol after the
  close, only when the source is live `yahoo`. Grading runs on demand and on a
  timer, using later 5-minute candles.
- **Live updates:** server-sent events on `/api/stream`.

Yahoo's endpoints are unofficial and can throttle. The provider retries and the
UI keeps the last snapshot; an individual chart failing does not take down the
board.

### API

| Endpoint | Description |
| --- | --- |
| `GET /api/health` | Engine status, source, counts, refresh state. |
| `GET /api/board` | Market, sectors, board and picks payload. |
| `GET /api/universe` | Every NSE-listed stock with sector and quote; quote-less names carry `noQuote: true`. |
| `GET /api/stock/:symbol` | Candles, VWAP, blocks, sweeps, setup and metrics for one name. |
| `GET /api/history/:symbol` | Five sessions of 5-minute candles for the higher-timeframe tabs. |
| `GET /api/replay/:symbol?bars=N` | The session truncated to N bars and re-analyzed without look-ahead. |
| `GET /api/ledger` | Signal ledger with graded outcomes. `?refresh=1` forces a re-grade. |
| `POST /api/refresh` | Manual refresh (12-second cooldown). |
| `GET /api/stream` | Server-sent events with board updates. |

## Project layout

```
server/
  index.js              HTTP server, static files, API, SSE
  lib/
    engine.js           orchestration, refresh loop, snapshots, detail cache
    provider.js         Yahoo fetch, cache, retries, concurrency
    scoring.js          board score, breadth, sectors, flow, market
    orderblocks.js      block detection, setup, levels, R:R, conviction
    sweeps.js           liquidity-sweep detection, quality scoring and summary
    indicators.js       VWAP, ATR, swings, efficiency, percentile
    universe.js         NSE listed-equity master, F&O labels, aliases and refresh
    demo.js             deterministic offline market, including synthetic indexes
    ledger.js           pick recording, grading, stats and persistence
    time.js             IST/session helpers
public/
  index.html            landing page
  terminal.html         terminal shell and all views
  guide.html            full methodology
  404.html              not-found page
  manifest.webmanifest  install name, icons, shortcuts
  sw.js                 service worker shell and offline scan cache
  css/                  base tokens/themes, landing, terminal
  js/                   SPA, canvas charts, journal, paper book, timeframes, screener, shared UI
  js/pwa.js             service-worker registration, install and cache status
  js/lib/moneyflow.js   money-flow pressure, estimate, aggregation and formatting
  js/lib/gestures.js    swipe, pull and keyboard-step geometry
  icons/                install icons, 192/512 and maskable
scripts/
  test-engine.js        synthetic tests for the engine
  test-alerts.mjs       watchlist and alert rules
  test-timeframe.mjs    timeframe aggregation, EMA trend and alignment
  test-paper.mjs        position sizing, paper fills, marks and stats
  test-screener.mjs     screener filters, sorting, presets and saved screens
  test-export.mjs       brief, CSV, plan, backup and deep-link formats
  test-gestures.mjs     swipe classification, pull thresholds and the hint rule
  test-moneyflow.mjs    flow pressure, estimates, shared-scale aggregation, crore formatting
  test-ui.mjs           shared price/num/pct formatting and the two-decimal price rule
data/
  snapshot.json         last good board (generated)
  ledger.json           recorded picks and grades (generated)
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `4180` | HTTP port. |
| `HOST` | `127.0.0.1` | Bind address. Use `0.0.0.0` only if you intend to expose it on your network. |

The server has no authentication because it is designed to run locally and
holds no accounts or private data. Do not expose it to the public internet.

## Tests

```
npm test
```

The suite runs offline: indicator maths, score behaviour and explainability,
index context and VIX regimes, board/sector/flow aggregation, opening-range
block detection, liquidity-sweep detection and quality summaries, setup
invariants, conservative ledger grading, watchlist and alert evaluation,
timeframe aggregation and trend reads, position sizing and paper-book marking,
screener filtering, sorting, presets and saved-screen storage, money-flow
pressure, close-location fallbacks, inflow/outflow pairing, shared-scale totals
and crore formatting, export text, CSV escaping, deep-link construction, backup
validation and restore sections, shared price/num/pct formatting (every stock
price keeps two decimals with Indian grouping), swipe classification,
pull-to-refresh thresholds and the one-time hint rule, and every chart in the
deterministic demo market.

## Limitations

- Yahoo data can be delayed, throttled or briefly wrong. This is not an exchange
  feed.
- The score is a description of the session's structure, not a prediction.
- Order blocks are a lens on price, not a guarantee of support or resistance.
- The journal is stored in `localStorage` for this origin. Clearing browser data
  deletes it; use the export desk's Journal CSV or full JSON backup before you
  clear site data.
- The watchlist and alerts are also `localStorage` only. They are evaluated when
  the board refreshes while this tab is open, so a closed tab cannot fire them.
  Alerts are one-shot: after firing they must be re-armed to watch the level
  again.
- The ledger is server-local JSON, not an exchange audit trail. Its fill and
  10-session time-stop rules are deliberate assumptions, not tick-level reality.
- Money flow on Pulse is an estimate, not exchange fund-flow or FII/DII data. It
  multiplies each stock's turnover by a pressure blend of 60% close location and
  40% session move (capped at ±3%), so it shows where price closed in the range
  and how far the stock moved — not who bought or sold. It has no order-book,
  block-deal, delivery or bulk/block data, and it does not know whether one
  large trade or many small ones drove the turnover. A stock can post a large
  estimated inflow or outflow that the next session reverses.
- Relative strength uses NIFTY 50 alone. A bank or small-cap name can look strong
  against NIFTY while lagging its own sector.
- Higher timeframes are built from five sessions of 5-minute candles, not a
  native 15/30/60-minute feed. Blocks and VWAP are 5-minute constructs; the
  aggregated charts show candles and the 5m plan levels, not re-detected blocks.
- Replay studies structure in the last session only. It re-analyzes truncated
  candles on the server, but it is not a tick-level simulator or a backtest.
- The paper book is `localStorage` only. It has no brokerage, slippage, lot
  sizes, leverage or overnight financing, fills at the price you type, and marks
  only while this tab is open. A closed tab cannot close a stopped-out trade.
- Paper exits check the target before the stop on the last quote, which is
  optimistic on a bar that swept both. The ledger's stop-first 5-minute grading
  is the more conservative record of the two.
- The screener filters the latest scanned board; it is not a historical database
  and does not run in the background. Its query and up to eight named screens
  live in `localStorage`, so clearing site data deletes them.
- Sweeps are detected only on the roughly 35 names the chart engine marks — ten
  per side plus picks — and only from 5-minute OHLC. A single delayed or missing
  bar can change a wick, consume a level, or hide a sweep. The radar's 24-bar
  window is not a complete session history, and a sweep describes liquidity
  taken, not the direction of the next move.
- Exports and backups are local snapshots. A JSON backup carries only the
  browser sections that exist when it is written; it does not include the
  server-local ledger or market history. Restoring replaces those sections whole
  and leaves missing sections alone, so it cannot merge two books. Share links
  point at this machine's Stockie server, not a public host.
- The offline copy is a cached snapshot, not a live feed. It can be hours old and
  only contains pages, scans and charts that were already fetched. Browsers may
  evict cache storage under pressure; private windows and some embedded browsers
  will not keep a service worker at all. Installing the app does not create an
  account or a second copy of the journal.
- Install prompts are controlled by the browser. Firefox and some Safari versions
  never offer one, iOS requires Share → Add to Home Screen, and the prompt only
  works on localhost or HTTPS. Swipe navigation yields to browser edge gestures,
  and pull-to-refresh is ignored when the page is not at the top.
- Educational analysis only. Not investment advice. Nothing here is a
  recommendation to buy or sell.

## License

MIT. See `LICENSE`.
