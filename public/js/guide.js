/* Stockie — guide page chrome: theme and live session metadata. */

import { api, applyTheme, sessionLabel, ago } from './lib/ui.js';

applyTheme();
for (const btn of document.querySelectorAll('[data-theme-toggle]')) {
  btn.addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  });
}

async function meta() {
  try {
    const board = await api.get('/api/board');
    if (!board.ready) return;
    const session = sessionLabel(board.market.sessionDate);
    const universe = document.getElementById('guide-universe');
    if (universe && board.status.quotes) universe.textContent = `${board.status.quotes} usable contracts`;
    const stamp = `${session} · ${board.status.analyzed} charts marked · ${(board.source || 'yahoo').toUpperCase()}`;
    const hero = document.getElementById('guide-session');
    if (hero) hero.textContent = `Last calibration · ${stamp}`;
    const side = document.getElementById('guide-cta-meta');
    if (side) side.textContent = `Calibrated on ${session}. Next refresh ${board.market.state === 'open' ? 'every 60s' : 'every 5 min'}.`;
    const pill = document.getElementById('market-pill');
    const pillText = document.getElementById('market-pill-text');
    if (pillText) pillText.textContent = board.market.label || 'Market closed';
    if (pill) pill.classList.toggle('closed', board.market.state !== 'open');
    const dateline = document.querySelector('.guide-meta-row .dateline');
    if (dateline) dateline.textContent = `${session} · updated ${ago(board.updatedAt)}`;
  } catch (_) { /* static guide remains readable without the feed */ }
}

meta();
