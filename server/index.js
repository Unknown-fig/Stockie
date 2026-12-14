'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const engine = require('./lib/engine');
const ledger = require('./lib/ledger');

const PORT = Number(process.env.PORT || 4180);
const HOST = process.env.HOST || '127.0.0.1';
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(), microphone=(), camera=()',
};

function sendJson(req, res, status, obj) {
  let body = Buffer.from(JSON.stringify(obj));
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
  };
  if ((req.headers['accept-encoding'] || '').includes('gzip') && body.length > 1200) {
    body = zlib.gzipSync(body);
    headers['Content-Encoding'] = 'gzip';
    headers['Vary'] = 'Accept-Encoding';
  }
  headers['Content-Length'] = body.length;
  res.writeHead(status, headers);
  res.end(body);
}

function sendFile(req, res, filePath, { cache = 'no-cache', status = 200 } = {}) {
  fs.stat(filePath, (err, st) => {
    if (err || !st.isFile()) return sendNotFound(req, res);
    let body;
    try { body = fs.readFileSync(filePath); } catch (_) { return sendNotFound(req, res); }
    const ext = path.extname(filePath).toLowerCase();
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': cache,
      ...SECURITY_HEADERS,
    };
    if ((req.headers['accept-encoding'] || '').includes('gzip') && body.length > 1500 && /\.(html|css|js|svg|json)$/.test(ext)) {
      body = zlib.gzipSync(body);
      headers['Content-Encoding'] = 'gzip';
      headers['Vary'] = 'Accept-Encoding';
    }
    headers['Content-Length'] = body.length;
    res.writeHead(status, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  });
}

function sendNotFound(req, res) {
  const file = path.join(PUBLIC_DIR, '404.html');
  if (fs.existsSync(file)) return sendFile(req, res, file, { status: 404 });
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS });
  res.end('Not found');
}

function safePublicPath(urlPath) {
  let decoded;
  try { decoded = decodeURIComponent(urlPath.split('?')[0]); } catch (_) { return null; }
  const normalized = path.normalize(decoded).replace(/^([/\\])+/, '');
  const full = path.join(PUBLIC_DIR, normalized);
  const relative = path.relative(PUBLIC_DIR, full);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return full;
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(new Error('Body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || HOST + ':' + PORT}`);
  const pathname = url.pathname;

  try {
    /* ---------------- API ---------------- */
    if (pathname === '/api/health') {
      return sendJson(req, res, 200, { ok: true, ...engine.getStatus() });
    }
    if (pathname === '/api/status') {
      return sendJson(req, res, 200, { ok: true, ...engine.getStatus() });
    }
    if (pathname === '/api/board') {
      const payload = engine.getBoardPayload();
      return sendJson(req, res, 200, payload);
    }
    if (pathname === '/api/universe') {
      return sendJson(req, res, 200, engine.getUniverse());
    }
    if (pathname === '/api/ledger') {
      const payload = await ledger.getLedger({ force: url.searchParams.get('refresh') === '1' });
      return sendJson(req, res, 200, payload);
    }
    if (pathname.startsWith('/api/stock/')) {
      const symbol = decodeURIComponent(pathname.slice('/api/stock/'.length));
      const result = await engine.getDetail(symbol);
      const status = result.status || (result.ok ? 200 : 404);
      return sendJson(req, res, status, result);
    }
    if (pathname.startsWith('/api/history/')) {
      const symbol = decodeURIComponent(pathname.slice('/api/history/'.length));
      const result = await engine.getHistory(symbol);
      const status = result.status || (result.ok ? 200 : 404);
      return sendJson(req, res, status, result);
    }
    if (pathname.startsWith('/api/replay/')) {
      const symbol = decodeURIComponent(pathname.slice('/api/replay/'.length));
      const result = await engine.getReplayFrame(symbol, url.searchParams.get('bars'));
      const status = result.status || (result.ok ? 200 : 404);
      return sendJson(req, res, status, result);
    }
    if (pathname === '/api/refresh') {
      if (req.method !== 'POST') return sendJson(req, res, 405, { ok: false, error: 'POST required' });
      await readBody(req).catch(() => '');
      const result = await engine.manualRefresh();
      return sendJson(req, res, result.ok === false ? 429 : 200, result);
    }
    if (pathname === '/api/stream') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Connection': 'keep-alive',
        'X-Accel-Buffering': 'no',
        ...SECURITY_HEADERS,
      });
      res.write(`event: hello\ndata: ${JSON.stringify({ version: engine.state.version, status: engine.getStatus() })}\n\n`);
      const unsubscribe = engine.subscribe(chunk => {
        try { res.write(chunk); } catch (_) { /* closed */ }
      });
      const keepAlive = setInterval(() => {
        try { res.write(': keep-alive\n\n'); } catch (_) { }
      }, 20000);
      keepAlive.unref?.();
      req.on('close', () => { unsubscribe(); clearInterval(keepAlive); });
      return;
    }

    if (pathname.startsWith('/api/')) {
      return sendJson(req, res, 404, { ok: false, error: 'Unknown endpoint' });
    }

    /* ---------------- pages ---------------- */
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendJson(req, res, 405, { ok: false, error: 'Method not allowed' });
    }

    const pages = {
      '/': 'index.html',
      '/terminal': 'terminal.html',
      '/terminal/': 'terminal.html',
      '/app': 'terminal.html',
      '/pulse': 'terminal.html',
      '/picks': 'terminal.html',
      '/board': 'terminal.html',
      '/sectors': 'terminal.html',
      '/journal': 'terminal.html',
      '/paper': 'terminal.html',
      '/xray': 'terminal.html',
      '/screen': 'terminal.html',
      '/screener': 'terminal.html',
      '/watch': 'terminal.html',
      '/flow': 'terminal.html',
      '/ledger': 'terminal.html',
      '/guide': 'guide.html',
      '/how-it-works': 'guide.html',
      '/about': 'index.html',
    };
    if (pages[pathname]) {
      return sendFile(req, res, path.join(PUBLIC_DIR, pages[pathname]));
    }

    const file = safePublicPath(pathname);
    if (!file) return sendNotFound(req, res);
    if (fs.existsSync(file) && fs.statSync(file).isFile()) {
      const cache = /\.(woff2|png|jpg|jpeg|webp|svg)$/.test(file) ? 'public, max-age=86400' : 'no-cache';
      return sendFile(req, res, file, { cache });
    }

    return sendNotFound(req, res);
  } catch (err) {
    console.error('[request]', req.method, pathname, err);
    sendJson(req, res, 500, { ok: false, error: 'Internal server error' });
  }
});

server.listen(PORT, HOST, () => {
  const url = `http://${HOST}:${PORT}`;
  console.log('');
  console.log('  ███  STOCKIE  —  market structure terminal');
  console.log('  ───────────────────────────────────────────');
  console.log(`  ${url}`);
  console.log(`  ${url}/terminal     live board`);
  console.log(`  ${url}/guide        methodology`);
  console.log('  Free · no signup · data via Yahoo Finance');
  console.log('');
  engine.boot();
});

process.on('SIGINT', () => {
  console.log('\nStopping Stockie…');
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
});
