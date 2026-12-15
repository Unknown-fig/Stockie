/* Stockie — dependency-free canvas candlestick chart with order blocks and levels. */

const FONT = '10px "IBM Plex Mono", ui-monospace, Consolas, monospace';
const FONT_SM = '8.5px "IBM Plex Mono", ui-monospace, Consolas, monospace';

function priceLabel(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function readColors(node) {
  const cs = getComputedStyle(node);
  const v = name => cs.getPropertyValue(name).trim();
  return {
    ink: v('--ink'), ink2: v('--ink-2'), ink3: v('--ink-3'),
    line: v('--line'), line2: v('--line-2'), surface: v('--surface'),
    surface2: v('--surface-2'), surface3: v('--surface-3'),
    green: v('--green'), red: v('--red'), amber: v('--amber'),
    blue: v('--blue'), bg: v('--bg'),
  };
}

function hexToRgba(hex, alpha) {
  if (!hex) return `rgba(120,120,120,${alpha})`;
  let value = hex.replace('#', '').trim();
  if (value.startsWith('rgb')) return hex.replace(/rgba?\(([^)]+)\)/, (_, body) => {
    const parts = body.split(',').map(s => s.trim());
    return `rgba(${parts[0]},${parts[1]},${parts[2]},${alpha})`;
  });
  if (value.length === 3) value = value.split('').map(c => c + c).join('');
  const n = parseInt(value, 16);
  if (!Number.isFinite(n)) return `rgba(120,120,120,${alpha})`;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function istClock(t) {
  return new Date(t * 1000).toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

function istDayClock(t) {
  return new Date(t * 1000).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).replace(',', '');
}

function istFullStamp(t) {
  return new Date(t * 1000).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata', weekday: 'short', day: '2-digit', month: 'short',
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

export class PriceChart {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.opts = {
      mini: false,
      volume: true,
      axes: true,
      crosshair: true,
      padding: null,
      ...options,
    };
    this.data = { candles: [], vwap: [], blocks: [], sweeps: [], setup: null, benchmark: null };
    this.hover = null;
    this.width = 0;
    this.height = 0;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this._raf = null;

    this._onMove = this._onMove.bind(this);
    this._onLeave = this._onLeave.bind(this);
    this._onTheme = () => this.draw();
    this._onResize = () => { this.resize(); };

    this._observer = new ResizeObserver(this._onResize);
    this._observer.observe(canvas.parentElement || canvas);
    if (this.opts.crosshair) {
      canvas.addEventListener('mousemove', this._onMove);
      canvas.addEventListener('mouseleave', this._onLeave);
    }
    window.addEventListener('stockie:theme', this._onTheme);
    this.resize();
  }

  setData(data) {
    this.data = {
      candles: (data && data.candles) || [],
      vwap: (data && data.vwap) || [],
      blocks: (data && data.blocks) || [],
      sweeps: (data && data.sweeps) || [],
      setup: (data && data.setup) || null,
      side: data && data.side,
      benchmark: (data && data.benchmark) || null,
      timeMode: (data && data.timeMode) || 'clock',
    };
    this.draw();
    return this;
  }

  resize() {
    const parent = this.canvas.parentElement || this.canvas;
    const rect = parent.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    if (!w || !h) return;
    this.width = w;
    this.height = h;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.floor(w * this.dpr);
    this.canvas.height = Math.floor(h * this.dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.draw();
  }

  destroy() {
    this._observer.disconnect();
    this.canvas.removeEventListener('mousemove', this._onMove);
    this.canvas.removeEventListener('mouseleave', this._onLeave);
    window.removeEventListener('stockie:theme', this._onTheme);
    if (this._raf) cancelAnimationFrame(this._raf);
  }

  _onMove(event) {
    const rect = this.canvas.getBoundingClientRect();
    this.hover = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    if (!this._raf) {
      this._raf = requestAnimationFrame(() => {
        this._raf = null;
        this.draw();
      });
    }
  }

  _onLeave() {
    this.hover = null;
    this.draw();
  }

  draw() {
    const { ctx, width: w, height: h } = this;
    if (!w || !h) return;
    const c = readColors(this.canvas);
    const mini = this.opts.mini;
    const candles = this.data.candles;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (!candles || candles.length < 2) {
      ctx.fillStyle = c.ink3;
      ctx.font = FONT;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('No intraday data', w / 2, h / 2);
      return;
    }

    const pad = this.opts.padding || (mini
      ? { top: 7, right: 7, bottom: 7, left: 7 }
      : { top: 14, right: 112, bottom: 22, left: 12 });
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;
    if (plotW < 10 || plotH < 10) return;

    const showVol = this.opts.volume && !mini;
    const volH = showVol ? Math.max(20, plotH * 0.17) : 0;
    const priceH = plotH - (showVol ? volH + 8 : 0);
    const priceTop = pad.top;
    const priceBottom = pad.top + priceH;

    /* --- price domain: candles, setup levels, visible blocks ----------------- */
    let lo = Infinity;
    let hi = -Infinity;
    for (const k of candles) {
      if (k.l < lo) lo = k.l;
      if (k.h > hi) hi = k.h;
    }
    const levels = [];
    if (this.data.setup) {
      const s = this.data.setup;
      levels.push({ price: s.entry, label: 'Z', kind: 'entry' });
      levels.push({ price: s.stop, label: s.side === 'bull' ? 'S1' : 'R1', kind: 'stop' });
      (s.targets || []).slice(0, 2).forEach(t => levels.push({ price: t.price, label: t.label, kind: 'target' }));
      for (const l of s.levels || []) {
        if (l.kind === 'liq' && ['S2', 'S3', 'R2', 'R3'].includes(l.label) && levels.length < 8) {
          levels.push({ price: l.price, label: l.label, kind: 'liq' });
        }
      }
    }
    for (const l of levels) {
      if (!Number.isFinite(l.price)) continue;
      if (l.price < lo) lo = l.price;
      if (l.price > hi) hi = l.price;
    }
    if (this.data.vwap && this.data.vwap.length) {
      for (const v of this.data.vwap) {
        if (!Number.isFinite(v.v)) continue;
        if (v.v < lo) lo = v.v;
        if (v.v > hi) hi = v.v;
      }
    }

    /* --- benchmark overlay, rebased to the stock's first close -------------- */
    let benchLine = null;
    const bench = this.data.benchmark;
    if (!mini && bench && Array.isArray(bench.points) && bench.points.length) {
      const points = bench.points
        .filter(p => Number.isFinite(p.t) && Number.isFinite(p.c))
        .sort((a, b) => a.t - b.t);
      if (points.length) {
        const at = t => {
          let a = 0;
          let b = points.length - 1;
          let value = null;
          while (a <= b) {
            const mid = (a + b) >> 1;
            if (points[mid].t <= t) { value = points[mid].c; a = mid + 1; }
            else b = mid - 1;
          }
          return value;
        };
        const base = at(candles[0].t) || points[0].c;
        if (base) {
          const scale = candles[0].c / base;
          benchLine = candles.map(k => {
            const value = at(k.t);
            return value == null ? null : value * scale;
          });
          for (const value of benchLine) {
            if (value == null) continue;
            if (value < lo) lo = value;
            if (value > hi) hi = value;
          }
        }
      }
    }

    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return;
    let span = hi - lo;
    if (span <= 0) span = Math.max(1, hi * 0.005);
    const margin = mini ? span * 0.04 : span * 0.06;
    lo -= margin;
    hi += margin;
    span = hi - lo;

    const x = i => pad.left + (i + 0.5) * (plotW / candles.length);
    const y = p => priceTop + ((hi - p) / span) * priceH;

    /* ------------------------------------------------------------------ grid */
    if (this.opts.axes) {
      const gridLines = 4;
      ctx.font = FONT_SM;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      for (let i = 0; i <= gridLines; i++) {
        const gy = priceTop + (priceH / gridLines) * i;
        ctx.beginPath();
        ctx.moveTo(pad.left, Math.round(gy) + 0.5);
        ctx.lineTo(pad.left + plotW, Math.round(gy) + 0.5);
        ctx.strokeStyle = hexToRgba(c.line, 0.5);
        ctx.lineWidth = 1;
        ctx.stroke();
        const p = hi - (span / gridLines) * i;
        ctx.fillStyle = c.ink3;
        ctx.fillText(priceLabel(p), pad.left + plotW + 8, gy);
      }
      // time axis
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const ticks = this.data.timeMode === 'sessions' && w < 560 ? 2 : 4;
      for (let i = 0; i <= ticks; i++) {
        const idx = Math.round((candles.length - 1) * (i / ticks));
        const tx = x(idx);
        ctx.fillStyle = c.ink3;
        const stamp = this.data.timeMode === 'sessions' ? istDayClock(candles[idx].t) : istClock(candles[idx].t);
        ctx.fillText(stamp, Math.max(pad.left + 16, Math.min(pad.left + plotW - 16, tx)), priceBottom + (showVol ? volH + 12 : 6));
      }
      if (showVol) {
        ctx.strokeStyle = hexToRgba(c.line, 0.45);
        ctx.beginPath();
        ctx.moveTo(pad.left, priceBottom);
        ctx.lineTo(pad.left + plotW, priceBottom);
        ctx.stroke();
      }

      if (showVol) {
        let vMax = 0;
        for (const k of candles) vMax = Math.max(vMax, k.v || 0);
        if (vMax > 0) {
          const volTop = priceBottom + 8;
          const unit = volH / vMax;
          for (let i = 0; i < candles.length; i++) {
            const k = candles[i];
            const bh = Math.max(1, (k.v || 0) * unit);
            const up = k.c >= k.o;
            ctx.fillStyle = hexToRgba(up ? c.green : c.red, 0.28);
            const bw = Math.max(1, Math.min(7, (plotW / candles.length) * 0.65));
            ctx.fillRect(x(i) - bw / 2, volTop + volH - bh, bw, bh);
          }
        }
      }
    }

    /* --------------------------------------------------------- order blocks */
    ctx.save();
    ctx.beginPath();
    ctx.rect(pad.left, priceTop, plotW, priceH + (showVol ? volH + 8 : 0));
    ctx.clip();

    const blocks = this.data.blocks || [];
    for (const block of blocks) {
      if (!Number.isFinite(block.top) || !Number.isFinite(block.bottom)) continue;
      const from = Math.max(0, block.idx || 0);
      const to = Math.min(candles.length - 1, block.endIdx != null ? block.endIdx : candles.length - 1);
      if (to < from) continue;
      const bx = x(from);
      const bw = Math.max(2, x(to) - bx + (plotW / candles.length) * 0.5);
      const top = y(block.top);
      const bottom = y(block.bottom);
      const bull = block.dir !== 'bear';
      const invalid = block.status === 'invalid';
      const color = invalid ? c.ink3 : (bull ? c.green : c.red);
      ctx.fillStyle = hexToRgba(color, invalid ? 0.035 : (mini ? 0.09 : 0.08));
      ctx.fillRect(bx, top, Math.max(1, bx + bw > pad.left + plotW ? pad.left + plotW - bx : bw), Math.max(1, bottom - top));
      ctx.strokeStyle = hexToRgba(color, invalid ? 0.18 : 0.42);
      ctx.lineWidth = 1;
      if (invalid) ctx.setLineDash([3, 3]);
      ctx.strokeRect(bx + 0.5, top + 0.5, Math.max(1, Math.min(bw, pad.left + plotW - bx) - 1), Math.max(1, bottom - top - 1));
      ctx.setLineDash([]);
    }

    /* ------------------------------------------------------------- setup zone */
    const setup = this.data.setup;
    if (setup && Number.isFinite(setup.zoneTop) && Number.isFinite(setup.zoneBottom)) {
      const from = setup.block ? setup.block.idx : Math.max(0, candles.length - 12);
      const zx = x(from);
      const zw = pad.left + plotW - zx;
      const zt = y(setup.zoneTop);
      const zb = y(setup.zoneBottom);
      ctx.fillStyle = hexToRgba(c.amber, 0.16);
      ctx.fillRect(zx, zt, zw, Math.max(2, zb - zt));
      ctx.strokeStyle = hexToRgba(c.amber, 0.6);
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(zx + 0.5, zt + 0.5, Math.max(1, zw - 1), Math.max(2, zb - zt - 1));
      ctx.setLineDash([]);
      if (!mini && zw > 60) {
        ctx.font = FONT_SM;
        ctx.fillStyle = c.amber;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.fillText('ENTRY ZONE', pad.left + plotW - 5, zt - 3);
      }
    }

    /* ------------------------------------------------------------------ vwap */
    if (this.data.vwap && this.data.vwap.length > 1) {
      const vwapMap = new Map(this.data.vwap.map(v => [v.t, v.v]));
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < candles.length; i++) {
        const v = vwapMap.get(candles[i].t);
        if (!Number.isFinite(v)) { started = false; continue; }
        if (!started) { ctx.moveTo(x(i), y(v)); started = true; }
        else ctx.lineTo(x(i), y(v));
      }
      ctx.strokeStyle = hexToRgba(c.blue, 0.9);
      ctx.lineWidth = mini ? 1 : 1.2;
      ctx.setLineDash([]);
      ctx.stroke();
    }

    /* --------------------------------------------------------------- candles */
    const step = plotW / candles.length;
    const cw = Math.max(1, Math.min(9, step * 0.64));
    for (let i = 0; i < candles.length; i++) {
      const k = candles[i];
      const cx = x(i);
      const up = k.c >= k.o;
      const color = up ? c.green : c.red;
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.lineWidth = Math.max(1, Math.min(1.5, step * 0.14));
      ctx.beginPath();
      ctx.moveTo(Math.round(cx) + 0.5, y(k.h));
      ctx.lineTo(Math.round(cx) + 0.5, y(k.l));
      ctx.stroke();
      const yo = y(k.o);
      const yc = y(k.c);
      const top = Math.min(yo, yc);
      const bh = Math.max(1, Math.abs(yc - yo));
      if (mini || cw >= 3) {
        ctx.fillRect(cx - cw / 2, top, cw, bh);
      } else {
        ctx.fillRect(Math.round(cx) - 0.5, top, 1.4, bh);
      }
    }

    if (benchLine) {
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < benchLine.length; i++) {
        const value = benchLine[i];
        if (value == null) { started = false; continue; }
        if (!started) { ctx.moveTo(x(i), y(value)); started = true; }
        else ctx.lineTo(x(i), y(value));
      }
      ctx.strokeStyle = hexToRgba(c.ink2, 0.7);
      ctx.lineWidth = 1.1;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    /* ------------------------------------------------------------- sweeps */
    const sweeps = this.data.sweeps || [];
    if (!mini && sweeps.length) {
      const shown = sweeps.slice(-2);
      const latest = shown[shown.length - 1];
      for (const sw of shown) {
        if (!Number.isFinite(sw.level)) continue;
        const idx = Math.max(0, Math.min(candles.length - 1, Number(sw.idx) || 0));
        const color = sw.dir === 'bear' ? c.red : c.green;
        const sx = x(idx);
        const ly = y(sw.level);
        ctx.strokeStyle = hexToRgba(color, 0.48);
        ctx.lineWidth = 1;
        ctx.setLineDash([2, 3]);
        ctx.beginPath();
        ctx.moveTo(sx, ly);
        ctx.lineTo(pad.left + plotW, ly);
        ctx.stroke();
        ctx.setLineDash([]);

        const wick = sw.dir === 'bear' ? candles[idx].h : candles[idx].l;
        const wy = y(wick);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(sx, wy - 4);
        ctx.lineTo(sx + 3, wy);
        ctx.lineTo(sx, wy + 4);
        ctx.lineTo(sx - 3, wy);
        ctx.closePath();
        ctx.fill();
        if (sw === latest) {
          ctx.font = FONT_SM;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = color;
          ctx.fillText('SWEEP', sx + 5, wy + (sw.dir === 'bear' ? -8 : 8));
        }
      }
    }
    ctx.restore();

    /* ---------------------------------------------------------------- levels */
    if (levels.length) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(pad.left, priceTop, plotW, priceH);
      ctx.clip();
      for (const level of levels) {
        const ly = y(level.price);
        const color = level.kind === 'entry' ? c.amber : level.kind === 'stop' ? c.red : level.kind === 'target' ? c.green : c.amber;
        ctx.beginPath();
        ctx.moveTo(pad.left, Math.round(ly) + 0.5);
        ctx.lineTo(pad.left + plotW, Math.round(ly) + 0.5);
        ctx.strokeStyle = hexToRgba(color, level.kind === 'liq' ? 0.32 : 0.65);
        ctx.lineWidth = 1;
        ctx.setLineDash(level.kind === 'liq' ? [2, 4] : [5, 4]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.restore();

      if (this.opts.axes) {
        const placed = [];
        const sorted = [...levels].sort((a, b) => y(a.price) - y(b.price));
        ctx.font = FONT_SM;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        for (const level of sorted) {
          let ly = y(level.price);
          while (placed.some(p => Math.abs(p - ly) < 11)) ly += 11;
          if (ly > h - 12) ly = h - 12;
          placed.push(ly);
          const color = level.kind === 'entry' ? c.amber : level.kind === 'stop' ? c.red : level.kind === 'target' ? c.green : c.amber;
          ctx.fillStyle = color;
          ctx.fillText(level.label, pad.left + plotW + 72, ly);
        }
      }
    }

    /* ------------------------------------------------------------- last price */
    const last = candles[candles.length - 1];
    const lastY = y(last.c);
    ctx.beginPath();
    ctx.moveTo(pad.left, Math.round(lastY) + 0.5);
    ctx.lineTo(pad.left + plotW, Math.round(lastY) + 0.5);
    ctx.strokeStyle = hexToRgba(c.ink, 0.32);
    ctx.setLineDash([2, 3]);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.setLineDash([]);
    if (!mini) {
      const label = priceLabel(last.c);
      ctx.font = FONT_SM;
      const tw = ctx.measureText(label).width;
      const bx = pad.left + plotW + 3;
      const by = lastY - 7;
      ctx.fillStyle = c.ink;
      ctx.fillRect(bx, by, tw + 8, 14);
      ctx.fillStyle = c.surface;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, bx + 4, lastY + 0.5);
    }

    /* --------------------------------------------------------------- spinner? */
    if (mini) return;

    /* -------------------------------------------------------------- crosshair */
    const hover = this.hover;
    if (!hover || !this.opts.crosshair) return;
    if (hover.x < pad.left || hover.x > pad.left + plotW || hover.y < priceTop || hover.y > priceTop + priceH) return;

    const idx = Math.max(0, Math.min(candles.length - 1, Math.floor((hover.x - pad.left) / step)));
    const k = candles[idx];
    const cx = x(idx);
    ctx.beginPath();
    ctx.moveTo(Math.round(cx) + 0.5, priceTop);
    ctx.lineTo(Math.round(cx) + 0.5, priceTop + priceH);
    ctx.strokeStyle = hexToRgba(c.ink3, 0.55);
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(pad.left, Math.round(hover.y) + 0.5);
    ctx.lineTo(pad.left + plotW, Math.round(hover.y) + 0.5);
    ctx.stroke();
    ctx.setLineDash([]);

    const hoverPrice = hi - ((hover.y - priceTop) / priceH) * span;
    const pLabel = priceLabel(hoverPrice);
    ctx.font = FONT_SM;
    const labelW = ctx.measureText(pLabel).width + 8;
    ctx.fillStyle = c.ink2;
    ctx.fillRect(pad.left + plotW + 1, hover.y - 7, Math.min(labelW, pad.right - 4), 14);
    ctx.fillStyle = c.surface;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(pLabel, pad.left + plotW + 5, hover.y);

    // tooltip
    const change = k.c - k.o;
    const chgPct = k.o ? (change / k.o) * 100 : 0;
    const lines = [
      this.data.timeMode === 'sessions' ? istFullStamp(k.t) : istClock(k.t),
      `O ${k.o.toFixed(2)}  H ${k.h.toFixed(2)}`,
      `L ${k.l.toFixed(2)}  C ${k.c.toFixed(2)}`,
      `${change >= 0 ? '+' : ''}${chgPct.toFixed(2)}%  · vol ${(k.v || 0).toLocaleString('en-IN')}`,
    ];
    if (benchLine && benchLine[idx] != null) {
      const benchmarkPct = candles[0].c ? ((benchLine[idx] - candles[0].c) / candles[0].c) * 100 : 0;
      lines.push(`${bench.label || 'Benchmark'} ${benchmarkPct >= 0 ? '+' : ''}${benchmarkPct.toFixed(2)}% rebased`);
    }
    ctx.font = FONT;
    let tw = 0;
    for (const line of lines) tw = Math.max(tw, ctx.measureText(line).width);
    const bw = tw + 18;
    const bh = lines.length * 15 + 10;
    let bx = cx + 14;
    if (bx + bw > pad.left + plotW - 6) bx = cx - bw - 14;
    if (bx < pad.left + 4) bx = pad.left + 4;
    let by = Math.max(priceTop + 4, Math.min(hover.y - bh / 2, priceTop + priceH - bh - 4));
    ctx.fillStyle = hexToRgba(c.surface, 0.97);
    ctx.strokeStyle = c.line2;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(bx, by, bw, bh, 3);
    ctx.fill();
    ctx.stroke();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    lines.forEach((line, i) => {
      ctx.fillStyle = i === 0 ? c.ink2 : i === 3 ? (change >= 0 ? c.green : c.red) : c.ink;
      ctx.font = i === 0 ? FONT_SM : FONT;
      ctx.fillText(line, bx + 9, by + 7 + i * 15);
    });
  }
}

/** Stacked breadth river used by the Flow view. */
export class BreadthRiver {
  constructor(canvas, options = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.points = [];
    this.opts = options;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.hover = null;
    this._onMove = e => {
      const rect = this.canvas.getBoundingClientRect();
      this.hover = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      this.draw();
    };
    this._onLeave = () => { this.hover = null; this.draw(); };
    this._onTheme = () => this.draw();
    this._observer = new ResizeObserver(() => this.resize());
    this._observer.observe(canvas.parentElement || canvas);
    canvas.addEventListener('mousemove', this._onMove);
    canvas.addEventListener('mouseleave', this._onLeave);
    window.addEventListener('stockie:theme', this._onTheme);
    this.resize();
  }

  setData(points) { this.points = points || []; this.draw(); return this; }

  resize() {
    const parent = this.canvas.parentElement || this.canvas;
    const rect = parent.getBoundingClientRect();
    this.width = Math.max(1, Math.floor(rect.width));
    this.height = Math.max(1, Math.floor(rect.height));
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.draw();
  }

  destroy() {
    this._observer.disconnect();
    this.canvas.removeEventListener('mousemove', this._onMove);
    this.canvas.removeEventListener('mouseleave', this._onLeave);
    window.removeEventListener('stockie:theme', this._onTheme);
  }

  draw() {
    const { ctx, width: w, height: h } = this;
    if (!w || !h) return;
    const c = readColors(this.canvas);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const points = this.points;
    if (!points.length) return;

    const pad = { top: 12, right: 46, bottom: 22, left: 12 };
    const plotW = w - pad.left - pad.right;
    const plotH = h - pad.top - pad.bottom;
    const maxY = Math.max(...points.map(p => Math.max(p.bull, p.bear)), 1);
    const x = i => pad.left + (i / Math.max(1, points.length - 1)) * plotW;
    const y = v => pad.top + (1 - v / maxY) * plotH;

    ctx.font = FONT_SM;
    for (let i = 0; i <= 3; i++) {
      const gy = pad.top + (plotH / 3) * i;
      ctx.beginPath();
      ctx.moveTo(pad.left, Math.round(gy) + 0.5);
      ctx.lineTo(pad.left + plotW, Math.round(gy) + 0.5);
      ctx.strokeStyle = hexToRgba(c.line, 0.5);
      ctx.stroke();
      ctx.fillStyle = c.ink3;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(Math.round(maxY * (1 - i / 3))), pad.left + plotW + 7, gy);
    }

    // total area
    ctx.beginPath();
    points.forEach((p, i) => { const xx = x(i); const yy = y(p.bull + p.bear); i ? ctx.lineTo(xx, yy) : ctx.moveTo(xx, yy); });
    ctx.lineTo(x(points.length - 1), pad.top + plotH);
    ctx.lineTo(x(0), pad.top + plotH);
    ctx.closePath();
    ctx.fillStyle = hexToRgba(c.green, 0.1);
    ctx.fill();

    // stacked bull from baseline, bear on top
    ctx.beginPath();
    points.forEach((p, i) => { const xx = x(i); const yy = y(p.bull); i ? ctx.lineTo(xx, yy) : ctx.moveTo(xx, yy); });
    ctx.lineTo(x(points.length - 1), pad.top + plotH);
    ctx.lineTo(x(0), pad.top + plotH);
    ctx.closePath();
    ctx.fillStyle = hexToRgba(c.green, 0.2);
    ctx.fill();

    ctx.beginPath();
    points.forEach((p, i) => { const xx = x(i); const yy = y(p.bull); i ? ctx.lineTo(xx, yy) : ctx.moveTo(xx, yy); });
    for (let i = points.length - 1; i >= 0; i--) ctx.lineTo(x(i), y(points[i].bull + points[i].bear));
    ctx.closePath();
    ctx.fillStyle = hexToRgba(c.red, 0.18);
    ctx.fill();

    ctx.beginPath();
    points.forEach((p, i) => { const xx = x(i); const yy = y(p.bull); i ? ctx.lineTo(xx, yy) : ctx.moveTo(xx, yy); });
    ctx.strokeStyle = c.green;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    const tickEvery = Math.max(1, Math.floor(points.length / 6));
    points.forEach((p, i) => {
      if (i % tickEvery && i !== points.length - 1) return;
      ctx.fillStyle = c.ink3;
      ctx.fillText(p.label, Math.max(pad.left + 13, Math.min(pad.left + plotW - 13, x(i))), pad.top + plotH + 6);
    });

    if (this.hover && this.hover.x > pad.left && this.hover.x < pad.left + plotW) {
      const i = Math.max(0, Math.min(points.length - 1, Math.round(((this.hover.x - pad.left) / plotW) * (points.length - 1))));
      const p = points[i];
      const cx = x(i);
      ctx.beginPath();
      ctx.moveTo(Math.round(cx) + 0.5, pad.top);
      ctx.lineTo(Math.round(cx) + 0.5, pad.top + plotH);
      ctx.strokeStyle = hexToRgba(c.ink3, 0.5);
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
      const text = `${p.label} · ${p.bull} up / ${p.bear} down`;
      ctx.font = FONT;
      const tw = ctx.measureText(text).width + 16;
      const bx = Math.min(cx + 10, pad.left + plotW - tw);
      ctx.fillStyle = hexToRgba(c.surface, 0.97);
      ctx.strokeStyle = c.line2;
      ctx.beginPath();
      ctx.roundRect(Math.max(pad.left, bx), pad.top + 6, tw, 24, 3);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = c.ink2;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, Math.max(pad.left, bx) + 8, pad.top + 18);
    }
  }
}
