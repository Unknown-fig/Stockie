/* Stockie — landing page: live tape, breadth card and marked example chart. */

import { api, applyTheme, price, pct, escapeHtml, sessionLabel, ago, icon } from './lib/ui.js';
import { PriceChart } from './lib/chart.js';

applyTheme();

let chart = null;
let loaded = false;

function setText(selector, value) {
  const node = document.querySelector(selector);
  if (node) node.textContent = value;
}

function tapeRow(items, duplicate = false) {
  const a11y = duplicate ? ' tabindex="-1" aria-hidden="true"' : '';
  return items.map(d => {
    const symbol = String(d.symbol || '');
    const href = `/terminal?symbol=${encodeURIComponent(symbol)}`;
    return `
    <a class="tape-item" href="${escapeHtml(href)}" data-symbol="${escapeHtml(symbol)}" title="Open ${escapeHtml(symbol)} full analysis"${a11y}>
      <b>${escapeHtml(symbol)}</b>
      <span class="pct ${d.pct >= 0 ? 'bull' : 'bear'}">${pct(d.pct)}</span>
      <span class="tiny muted" style="font-size:8px">${escapeHtml(d.sector)}</span>
    </a>`;
  }).join('');
}

function renderTape(dots) {
  const tape = document.getElementById('tape');
  if (!tape || !dots.length) return;
  const items = [...dots]
    .sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct))
    .slice(0, 22);
  tape.innerHTML = tapeRow(items) + tapeRow(items, true);
}

function frontRow(r, index) {
  return `<a class="front-row" href="/terminal#picks" data-symbol="${escapeHtml(r.symbol)}" style="text-decoration:none">
    <span class="idx">${String(index + 1).padStart(2, '0')}</span>
    <span class="sym"><b>${escapeHtml(r.symbol)}</b><span>${escapeHtml(r.sector)} · ${escapeHtml(r.rule || (r.pick ? 'pick' : ''))}</span></span>
    <span class="spark" style="color:var(--${r.side === 'bull' ? 'green' : 'red'})">${spark(r.spark, r.side === 'bull' ? 'var(--green)' : 'var(--red)')}</span>
    <span class="chg ${r.pct >= 0 ? 'bull' : 'bear'}">${pct(r.pct)}<small>${r.price ? price(r.price) : ''}</small></span>
  </a>`;
}

function spark(values, color) {
  const data = (values || []).filter(v => Number.isFinite(Number(v)));
  if (data.length < 2) return '';
  const min = Math.min(...data);
  const max = Math.max(...data);
  const span = max - min || 1;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * 100},${28 - ((v - min) / span) * 24}`).join(' ');
  return `<svg viewBox="0 0 100 30" preserveAspectRatio="none" style="width:100%;height:100%"><polyline points="${pts}" fill="none" stroke="${color}" stroke-width="1.5" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"></polyline></svg>`;
}

function renderFront(board) {
  const m = board.market;
  const list = document.getElementById('front-list');
  if (list) {
    const picks = [...(board.picks.bull || []).slice(0, 3), ...(board.picks.bear || []).slice(0, 3)];
    const fallback = [
      ...board.board.bull.slice(0, 3).map(r => ({ ...r, rule: r.rule || 'ranked' })),
      ...board.board.bear.slice(0, 3).map(r => ({ ...r, rule: r.rule || 'ranked' })),
    ];
    const rows = picks.length ? picks : fallback;
    list.innerHTML = rows.map(frontRow).join('');
    for (const row of list.querySelectorAll('[data-symbol]')) {
      row.addEventListener('click', e => {
        e.preventDefault();
        location.href = `/terminal#picks`;
      });
    }
  }
  setText('#front-breadth', `${m.breadthPct}%`);
  const frontBreadth = document.getElementById('front-breadth');
  if (frontBreadth) frontBreadth.className = `big ${m.breadthPct >= 50 ? 'bull' : 'bear'}`;
  setText('#front-counts', `${m.bullCount} / ${m.bearCount}`);
  setText('#front-session', sessionLabel(m.sessionDate).toUpperCase());
  setText('#front-state', m.ist ? `${m.ist} IST` : (m.label || 'closed'));
  const total = m.total || 1;
  const bull = document.getElementById('front-bar-bull');
  const flat = document.getElementById('front-bar-flat');
  const bear = document.getElementById('front-bar-bear');
  if (bull) bull.style.width = `${(m.bullCount / total) * 100}%`;
  if (flat) flat.style.width = `${(m.flatCount / total) * 100}%`;
  if (bear) bear.style.width = `${(m.bearCount / total) * 100}%`;
  setText('#front-source', `Data · ${board.source === 'demo' ? 'DEMO TAPE' : 'Yahoo Finance'} · ${ago(board.updatedAt)}`);
  setText('#hero-dateline', sessionLabel(m.sessionDate));
  setText('#hero-updated', `Updated ${ago(board.updatedAt)}`);
  const listed = board.status.universe;
  setText('#hero-universe', listed && board.status.quotes
    ? `${board.status.quotes} of ${listed} NSE stocks quoted`
    : `${board.status.quotes || listed} NSE-listed stocks`);
  const pill = document.getElementById('market-pill');
  const pillText = document.getElementById('market-pill-text');
  if (pillText) pillText.textContent = m.label || 'Market closed';
  if (pill) pill.classList.toggle('closed', m.state !== 'open');
}

async function renderAnatomy(board) {
  let pick = (board.picks.bull || [])[0] || (board.picks.bear || [])[0];
  let candles = pick && pick.candles ? pick.candles : null;
  let setup = pick && pick.analysis ? pick.analysis.setup : null;
  let blocks = pick && pick.analysis ? pick.analysis.blocks : [];
  let symbol = pick ? pick.symbol : null;

  if (!candles) {
    const row = board.board.bull[0] || board.board.bear[0];
    if (!row) return;
    try {
      const detail = await api.get(`/api/stock/${encodeURIComponent(row.symbol)}`);
      candles = detail.candles;
      setup = detail.analysis.setup;
      blocks = detail.analysis.blocks;
      symbol = detail.symbol;
    } catch (_) { return; }
  }
  if (!candles || !setup) {
    setText('#anatomy-symbol', symbol || 'no clean setup');
    return;
  }
  setText('#anatomy-symbol', `${symbol} · ${setup.side === 'bull' ? 'long' : 'short'} · ${setup.rr != null ? `${setup.rr.toFixed(1)}R` : ''}`);
  const canvas = document.getElementById('anatomy-canvas');
  if (!canvas) return;
  if (chart) chart.destroy();
  chart = new PriceChart(canvas, { volume: false, crosshair: true });
  chart.setData({
    candles,
    vwap: pick && pick.vwap ? pick.vwap : (pick && pick.analysis && pick.analysis.vwap) || [],
    blocks,
    setup,
    side: setup.side,
  });
}

async function boot() {
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const board = await api.get('/api/board');
      if (board.ready) {
        loaded = true;
        renderTape(board.market.dots || []);
        renderFront(board);
        await renderAnatomy(board);
        return;
      }
      setText('#front-source', 'Warming the data engine…');
    } catch (err) {
      setText('#front-source', 'Feed unavailable — retrying');
    }
    await new Promise(resolve => setTimeout(resolve, 2000));
  }
  if (!loaded) {
    setText('#front-source', 'Feed unavailable · open the terminal for status');
    setText('#hero-updated', 'Feed unavailable');
    const pill = document.getElementById('market-pill-text');
    if (pill) pill.textContent = 'Offline';
  }
}

boot();
