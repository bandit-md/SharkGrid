import { createServer } from 'node:http';
import { routes } from './routes.js';
import { HttpError, json, readBody, serveStatic } from './http.js';
import { currentUser } from './auth.js';
import { config } from './config.js';

function match(method, pathname) {
  const parts = pathname.split('/');
  for (const r of routes) {
    if (r.method !== method || r.parts.length !== parts.length) continue;
    const params = {};
    if (r.parts.every((p, i) => p.startsWith(':') ? (params[p.slice(1)] = parts[i]) : p === parts[i])) return { r, params };
  }
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  if (!url.pathname.startsWith('/api/')) {
    if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'Method not allowed.');
    return serveStatic(req, res, url.pathname);
  }
  const m = match(req.method, url.pathname);
  if (!m) throw new HttpError(404, 'Not found.');
  const { opts, fn } = m.r;
  let body = {};
  if (req.method !== 'GET' && !opts.raw) {
    // CSRF defence: JSON only (forces a CORS preflight) and same-origin when Origin is sent.
    const origin = req.headers.origin;
    if (origin && origin !== new URL(config.appUrl).origin) throw new HttpError(403, 'Cross-origin request blocked.');
    if (!/^application\/json\b/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'JSON required.');
    try { body = JSON.parse((await readBody(req)).toString() || '{}'); } catch (e) { throw e instanceof HttpError ? e : new HttpError(400, 'Invalid JSON.'); }
    if (!body || typeof body !== 'object') throw new HttpError(400, 'Invalid request.');
  }
  const user = currentUser(req);
  if (opts.auth && !user) throw new HttpError(401, 'Please sign in.');
  if (opts.auth === 'admin' && user.role !== 'admin') throw new HttpError(403, 'Administrator access required.');
  json(req, res, await fn({ req, res, user, body, params: m.params, query: url.searchParams }));
}

export const createApp = () => {
  const server = createServer((req, res) => handle(req, res).catch(e => {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    if (res.headersSent) return res.end();
    json(req, res, { error: status === 500 ? 'Something went wrong.' : e.message, ...e.extra }, status);
  }));
  server.requestTimeout = 120_000;
  return server;
};
