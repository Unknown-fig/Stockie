# Stockie

A free, no-signup market-structure terminal for NSE F&O stocks. It scores the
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
| **Pulse** | Breadth, average move, turnover, market map, a large featured 5-minute candlestick chart with order blocks, and the leaders on each side. The index context strip keeps NIFTY 50, BANKNIFTY and India VIX in view. |
| **Picks** | Three longs and three shorts. Entry zone, stop, R:R, targets, conviction and a chart. |
| **Board** | The top 20 names per side, scored 0–100, with event-risk and choppy names filtered out. |
| **Sectors** | Rotation: average move, breadth and the names driving each sector. |
| **X-Ray** | Every scanned contract in one sortable, filterable table, including relative strength versus NIFTY. |
| **Watch** | A browser-local watchlist plus one-shot level alerts on price, session move, RS and board score. |
| **Flow** | Advance/decline through the session and sector pressure. |
| **Ledger** | Every published pick recorded after the close and graded: fill, target, stop, expiry and R outcome. |
| **Journal** | Local-only trade log with open risk, R multiples, win rate, profit factor and an equity curve. CSV export. |
| **Guide** | The full methodology, limitations and data notes. |

The interface is a warm "paper terminal" in light mode with a dark mode toggle.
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

The **Watchlist** keeps the names you care about beside four alert conditions:
price, session move, relative strength versus NIFTY and board score. Both live in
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

The exact rules and caveats are in the in-app **Guide** (`/guide`).

## Data engine

- **Source:** Yahoo Finance's free chart endpoints (`v7/finance/spark` for bulk
  5-minute closes, `v8/finance/chart` for 5-minute OHLC). No API key.
- **Universe:** ~235 liquid NSE F&O names with sectors, mapped to Yahoo's
  `.NS` symbols.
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
| `GET /api/universe` | Scanned contracts and sectors. |
| `GET /api/stock/:symbol` | Candles, VWAP, blocks, setup and metrics for one name. |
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
    indicators.js       VWAP, ATR, swings, efficiency, percentile
    universe.js         NSE F&O universe and sectors
    demo.js             deterministic offline market, including synthetic indexes
    ledger.js           pick recording, grading, stats and persistence
    time.js             IST/session helpers
public/
  index.html            landing page
  terminal.html         terminal shell and all views
  guide.html            full methodology
  404.html              not-found page
  css/                  base tokens/themes, landing, terminal
  js/                   SPA, canvas charts, journal, timeframes, shared UI
scripts/
  test-engine.js        synthetic tests for the engine
  test-alerts.mjs       watchlist and alert rules
  test-timeframe.mjs    timeframe aggregation, EMA trend and alignment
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
block detection, setup invariants, conservative ledger grading, watchlist and
alert evaluation, timeframe aggregation and trend reads, and every chart in the
deterministic demo market.

## Limitations

- Yahoo data can be delayed, throttled or briefly wrong. This is not an exchange
  feed.
- The score is a description of the session's structure, not a prediction.
- Order blocks are a lens on price, not a guarantee of support or resistance.
- The journal is stored in `localStorage` for this origin. Clearing browser data
  deletes it; use **Export CSV** for a backup.
- The watchlist and alerts are also `localStorage` only. They are evaluated when
  the board refreshes while this tab is open, so a closed tab cannot fire them.
  Alerts are one-shot: after firing they must be re-armed to watch the level
  again.
- The ledger is server-local JSON, not an exchange audit trail. Its fill and
  10-session time-stop rules are deliberate assumptions, not tick-level reality.
- Relative strength uses NIFTY 50 alone. A bank or small-cap name can look strong
  against NIFTY while lagging its own sector.
- Higher timeframes are built from five sessions of 5-minute candles, not a
  native 15/30/60-minute feed. Blocks and VWAP are 5-minute constructs; the
  aggregated charts show candles and the 5m plan levels, not re-detected blocks.
- Replay studies structure in the last session only. It re-analyzes truncated
  candles on the server, but it is not a tick-level simulator or a backtest.
- Educational analysis only. Not investment advice. Nothing here is a
  recommendation to buy or sell.

## License

MIT. See `LICENSE`.
