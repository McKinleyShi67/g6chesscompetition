import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const PORT = Number(process.env.PORT || 5173);
const DIST_DIR = path.resolve(process.cwd(), 'dist');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(process.cwd(), 'data'));
const STATE_FILE = path.join(DATA_DIR, 'tournament.json');
const ARBITER_PASSCODE = (process.env.ARBITER_PASSCODE || '').trim();
const COOKIE_NAME = 'g6_arbiter';

const sseClients = new Set();

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function readStoredState() {
  try {
    if (!fs.existsSync(STATE_FILE)) return null;
    const raw = fs.readFileSync(STATE_FILE, 'utf8').trim();
    return raw || null;
  } catch {
    return null;
  }
}

function writeStoredState(jsonText) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, jsonText, 'utf8');
}

function broadcastSse(jsonText) {
  const frame = `event: state\ndata: ${jsonText}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(frame);
    } catch {
      sseClients.delete(res);
    }
  }
}

function getExpectedToken() {
  if (!ARBITER_PASSCODE) return '';
  return crypto.createHash('sha256').update(`g6-chess::${ARBITER_PASSCODE}`).digest('hex');
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const map = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx > -1) {
      const k = part.slice(0, idx).trim();
      const v = decodeURIComponent(part.slice(idx + 1).trim());
      map[k] = v;
    }
  }
  return map;
}

function safeEqual(a, b) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isAuthorized(req) {
  if (!ARBITER_PASSCODE) return true;
  const expected = getExpectedToken();
  const cookies = parseCookies(req);
  if (cookies[COOKIE_NAME] && safeEqual(cookies[COOKIE_NAME], expected)) {
    return true;
  }
  const headerCode = String(req.headers['x-arbiter-passcode'] || '').trim();
  if (headerCode && safeEqual(headerCode, ARBITER_PASSCODE)) {
    return true;
  }
  return false;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(text));
      } catch (err) {
        reject(err);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(JSON.stringify(payload));
}

function serveStatic(req, res, pathname) {
  if (!fs.existsSync(DIST_DIR)) {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Frontend not built. Run "npm run build" first.');
    return;
  }

  const safePath = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.join(DIST_DIR, safePath === '/' ? 'index.html' : safePath);

  if (!filePath.startsWith(DIST_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(DIST_DIR, 'index.html');
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheControl = ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable';

  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl,
  });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = url.pathname;

  if (pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, version: '2.1-4round-checkin' });
  }

  if (pathname === '/api/auth/status' && req.method === 'GET') {
    return sendJson(res, 200, {
      protected: Boolean(ARBITER_PASSCODE),
      authorized: isAuthorized(req),
    });
  }

  if (pathname === '/api/auth/login' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req);
      const passcode = String(body?.passcode || '').trim();
      if (!ARBITER_PASSCODE || safeEqual(passcode, ARBITER_PASSCODE)) {
        const token = getExpectedToken();
        const cookieHeader = ARBITER_PASSCODE
          ? `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800`
          : '';
        return sendJson(
          res,
          200,
          { ok: true },
          cookieHeader ? { 'Set-Cookie': cookieHeader } : {}
        );
      }
      return sendJson(res, 401, { ok: false, error: 'Invalid passcode' });
    } catch {
      return sendJson(res, 400, { ok: false, error: 'Invalid request' });
    }
  }

  if (pathname === '/api/auth/logout' && req.method === 'POST') {
    return sendJson(
      res,
      200,
      { ok: true },
      { 'Set-Cookie': `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0` }
    );
  }

  if (pathname === '/api/events' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });
    res.write(': connected\n\n');
    sseClients.add(res);

    const existing = readStoredState();
    if (existing) {
      res.write(`event: state\ndata: ${existing}\n\n`);
    }

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 15000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
    return;
  }

  if (pathname === '/api/state') {
    if (req.method === 'GET') {
      const existing = readStoredState();
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      });
      res.end(existing ? `{"state":${existing}}` : '{"state":null}');
      return;
    }

    if (req.method === 'POST') {
      if (!isAuthorized(req)) {
        return sendJson(res, 401, { ok: false, error: 'Arbiter passcode required' });
      }
      try {
        const parsed = await readJsonBody(req);
        const normalized = JSON.stringify(parsed);
        writeStoredState(normalized);
        broadcastSse(normalized);
        return sendJson(res, 200, { ok: true });
      } catch (err) {
        return sendJson(res, 400, { ok: false, error: String(err) });
      }
    }

    res.writeHead(405);
    res.end();
    return;
  }

  serveStatic(req, res, pathname);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`G6 Chess Tournament Server listening on http://0.0.0.0:${PORT}`);
  console.log(`Passcode protection: ${ARBITER_PASSCODE ? 'ENABLED' : 'DISABLED (set ARBITER_PASSCODE to enable)'}`);
});
