import { readFile } from 'node:fs/promises';
import { join, extname, normalize, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { ROOT, config } from './config.js';

export class HttpError extends Error { constructor(status, message, extra) { super(message); this.status = status; this.extra = extra; } }

export const SECURITY = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-src https://s.tradingview.com https://www.tradingview-widget.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()', 'Cross-Origin-Opener-Policy': 'same-origin',
  ...(config.production ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
};

export function send(req, res, status, body, headers = {}) {
  let buf = Buffer.isBuffer(body) ? body : Buffer.from(body);
  const h = { ...SECURITY, 'Cache-Control': 'no-store', ...headers };
  if (buf.length > 1024 && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) { buf = gzipSync(buf); h['Content-Encoding'] = 'gzip'; h.Vary = 'Accept-Encoding'; }
  h['Content-Length'] = buf.length;
  res.writeHead(status, h); res.end(req.method === 'HEAD' ? undefined : buf);
}
export const json = (req, res, data, status = 200) => send(req, res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8' });

export async function readBody(req, limit = 200_000) {
  const chunks = []; let n = 0;
  for await (const c of req) { n += c.length; if (n > limit) throw new HttpError(413, 'Request too large.'); chunks.push(c); }
  return Buffer.concat(chunks);
}

const buckets = new Map();
export function rateLimit(key, max, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset < now) buckets.set(key, b = { n: 0, reset: now + windowMs });
  if (++b.n > max) throw new HttpError(429, 'Too many requests. Please slow down.');
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (b.reset < now) buckets.delete(k); }, 60_000).unref();

export const clientIp = req => (config.trustProxy && req.headers['x-forwarded-for']?.split(',').at(-1).trim()) || req.socket.remoteAddress;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.txt': 'text/plain' };
export async function serveStatic(req, res, pathname) {
  const shared = pathname.startsWith('/shared/');
  const base = join(ROOT, shared ? 'shared' : 'public');
  const rel = shared ? pathname.slice(8) : pathname.slice(1);
  if (shared && !['indicators.js', 'strategy.js', 'analysis.js', 'optimise.js', 'backtest.js'].includes(rel)) throw new HttpError(404, 'Not found.');
  let file = normalize(join(base, rel || 'index.html'));
  if (!file.startsWith(base + sep)) throw new HttpError(404, 'Not found.');
  let data;
  try { data = await readFile(file); }
  catch {
    if (extname(rel) || shared) throw new HttpError(404, 'Not found.');
    file = join(base, 'index.html'); data = await readFile(file);
  }
  const etag = `"${createHash('sha1').update(data).digest('base64url')}"`;
  const headers = { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: etag };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, { ...SECURITY, ...headers }); return res.end(); }
  send(req, res, 200, data, headers);
}
