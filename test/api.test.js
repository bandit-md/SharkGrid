import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createHmac } from 'node:crypto';
import { fakeCandles } from './fixtures.js';

// Local stand-ins for the exchange, Stripe and the AI API.
let marketDown = false, aiDown = false, subStatus = 'active';
const steps = { '1m': 60e3, '5m': 300e3, '15m': 900e3, '1h': 3600e3, '4h': 14400e3, '1d': 86400e3 };
const upstream = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), out = d => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(d)); };
  if (u.pathname === '/api/v3/klines') {
    if (marketDown) return res.writeHead(500).end();
    const all = fakeCandles(6000, steps[u.searchParams.get('interval')]), end = +u.searchParams.get('endTime') || Infinity;
    return out(all.filter(k => k.time <= end).slice(-u.searchParams.get('limit')).map(k => [k.time, `${k.open}`, `${k.high}`, `${k.low}`, `${k.close}`, `${k.volume}`]));
  }
  if (u.pathname.startsWith('/products/')) return res.writeHead(500).end();
  if (u.pathname === '/v1/messages') { if (aiDown) return res.writeHead(529).end('busy'); return out({ content: [{ type: 'text', text: JSON.stringify({ spec: { name: 'AI', long: { entry: { op: '>', a: 'close', b: 1 } } }, explanation: 'ok', unsupported: [] }) }], usage: { input_tokens: 10, output_tokens: 20 } }); }
  if (u.pathname === '/v1/customers') return out({ id: 'cus_1' });
  if (u.pathname === '/v1/checkout/sessions') return out({ url: 'https://checkout.example/s' });
  if (u.pathname === '/v1/billing_portal/sessions') return out({ url: 'https://portal.example/p' });
  if (u.pathname === '/v1/subscriptions/sub_1') return out({ id: 'sub_1', customer: 'cus_1', status: subStatus, created: 1700000000, cancel_at_period_end: false, items: { data: [{ quantity: 1, current_period_end: 1900000000, price: { id: 'price_py', unit_amount: 29000 } }] } });
  res.writeHead(404).end();
});
await new Promise(r => upstream.listen(0, r));
const up = `http://127.0.0.1:${upstream.address().port}`;
Object.assign(process.env, { DB_PATH: ':memory:', PORT: '3999', APP_URL: 'http://localhost:3999', BINANCE_BASE: up, COINBASE_BASE: up, ANTHROPIC_BASE: up, ANTHROPIC_API_KEY: 'test', STRIPE_BASE: up, STRIPE_SECRET_KEY: 'sk_test', STRIPE_WEBHOOK_SECRET: 'whsec_test', STRIPE_PRICE_PRO_YEAR: 'price_py', STRIPE_PRICE_CREDITS_100: 'price_c' });
const { createApp } = await import('../server/app.js');
const { run } = await import('../server/db.js');
const app = createApp();
before(() => new Promise(r => app.listen(3999, r)));
after(() => { app.close(); upstream.close(); app.closeAllConnections(); upstream.closeAllConnections(); });

const client = () => { let cookie = ''; return async (path, method = 'GET', body, headers = {}) => {
  const r = await fetch(`http://localhost:3999${path}`, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body && (typeof body === 'string' ? body : JSON.stringify(body)) });
  const c = r.headers.get('set-cookie'); if (c) cookie = c.split(';')[0];
  const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data, headers: r.headers };
}; };
const a = client(), b = client();
const spec = { name: 'S', long: { entry: { op: 'crossover', a: 'close', b: 'e' }, exit: { op: 'crossunder', a: 'close', b: 'e' } }, indicators: [{ id: 'e', type: 'ema', params: { length: 20 } }] };
const hook = (event, secret = 'whsec_test') => { const raw = JSON.stringify(event), t = Math.floor(Date.now() / 1000); return a('/api/stripe/webhook', 'POST', raw, { 'stripe-signature': `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}` }); };

test('static files are served safely', async () => {
  const home = await a('/');
  assert.equal(home.status, 200); assert.match(home.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal((await a('/shared/strategy.js')).status, 200);
  assert.equal((await a('/shared/pine.js')).status, 404);
  for (const p of ['/shared/../server/config.js', '/%2e%2e/package.json', '/shared/%2e%2e%2fserver/db.js', '/server/db.js']) assert.equal((await a(p)).status, 404, p);
});

test('auth rules', async () => {
  assert.equal((await a('/api/auth/register', 'POST', { email: 'a@x.io', password: 'longpassword1' })).status, 400);
  const r = await a('/api/auth/register', 'POST', { email: 'A@x.io', password: 'longpassword1', acceptRisk: true, role: 'admin' });
  assert.equal(r.status, 200); assert.equal(r.data.user.role, 'user'); assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Lax/);
  await b('/api/auth/register', 'POST', { email: 'b@x.io', password: 'longpassword1', acceptRisk: true });
  assert.equal((await client()('/api/auth/login', 'POST', { email: 'a@x.io', password: 'nope' })).status, 401);
  assert.equal((await client()('/api/strategies')).status, 401);
  assert.equal((await a('/api/admin/stats')).status, 403);
  assert.equal((await a('/api/strategies', 'POST', { spec }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await a('/api/strategies', 'POST', 'x', { 'content-type': 'text/plain' })).status, 415);
});

test('free plan limits, ownership and sync conflicts', async () => {
  const first = (await a('/api/strategies', 'POST', { spec })).data.strategy;
  await a('/api/strategies', 'POST', { spec }); await a('/api/strategies', 'POST', { spec });
  assert.equal((await a('/api/strategies', 'POST', { spec })).status, 402);
  assert.equal((await b(`/api/strategies/${first.id}`, 'PUT', { spec, rev: 1 })).status, 404);
  assert.equal((await b(`/api/strategies/${first.id}`, 'DELETE', {})).status, 404);
  assert.equal((await a(`/api/strategies/${first.id}`, 'PUT', { spec, rev: 1 })).data.strategy.rev, 2);
  assert.equal((await a(`/api/strategies/${first.id}`, 'PUT', { spec, rev: 1 })).status, 409);
  assert.equal((await a('/api/pine', 'POST', { spec })).status, 402);
  assert.equal((await a('/api/market/candles?interval=5m')).status, 402);
});

test('market data, backtest, signals and outage behaviour', async () => {
  const m = await a('/api/market/candles?symbol=BTCUSDT&interval=1h');
  assert.equal(m.data.source, 'Binance'); assert.equal(m.data.candles.length, 500); assert.equal(m.data.lastClosed, false);
  const bt = await a('/api/backtest', 'POST', { spec, symbol: 'BTCUSDT', interval: '1h', bars: 999999 });
  assert.equal(bt.status, 200); assert.equal(bt.data.metrics.bars, 1000);
  assert.equal((await a('/api/signals', 'POST', { spec, symbol: 'BTCUSDT', interval: '1h' })).status, 200);
  assert.equal((await a('/api/market/mtf?symbol=BTCUSDT')).data.frames.length, 4);
  assert.match((await a('/api/assistant', 'POST', { symbol: 'BTCUSDT', interval: '1h' })).data.reply, /Trend/);
  assert.equal((await a('/api/market/candles?symbol=../etc')).status, 400);
  marketDown = true;
  const down = await a('/api/market/candles?symbol=ETHUSDT&interval=1d');
  assert.equal(down.status, 503); assert.equal(down.data.candles, undefined);
  marketDown = false;
});

test('AI credits are charged once, refunded on failure and capped', async () => {
  assert.equal((await a('/api/generate', 'POST', { idea: 'Buy when RSI is below 30', mode: 'rules' })).status, 200);
  assert.equal((await a('/api/me')).data.user.credits.total, 10);
  assert.equal((await a('/api/generate', 'POST', { idea: 'Buy when RSI is below 30' })).data.pine, '');
  const ok = await a('/api/generate', 'POST', { idea: 'buy the dip please', mode: 'ai' });
  assert.equal(ok.data.credits.total, 5);
  aiDown = true;
  assert.equal((await a('/api/generate', 'POST', { idea: 'buy the dip please', mode: 'ai' })).status, 502);
  assert.equal((await a('/api/me')).data.user.credits.total, 5);
  aiDown = false;
  const both = await Promise.all([1, 2].map(() => a('/api/generate', 'POST', { idea: 'buy the dip please', mode: 'ai' })));
  assert.deepEqual(both.map(r => r.status).sort(), [200, 402]);
});

test('scanner and optimiser respect plan limits', async () => {
  const scan = await a('/api/scan', 'POST', { spec, interval: '1h' });
  assert.equal(scan.data.rows.length, 3);
  assert.equal((await a('/api/optimise', 'POST', { spec, interval: '1h', symbol: 'BTCUSDT' })).status, 402);
});

test('Stripe webhooks drive plans, packs and MRR', async () => {
  assert.equal((await a('/api/billing/checkout', 'POST', { item: 'pro_year' })).data.url, 'https://checkout.example/s');
  const sub = { id: 'evt_1', type: 'customer.subscription.created', data: { object: { id: 'sub_1' } } };
  assert.equal((await hook(sub, 'wrong')).status, 400);
  assert.equal((await a('/api/me')).data.user.plan.key, 'free');
  assert.equal((await hook(sub)).status, 200); await hook(sub);
  assert.equal((await a('/api/me')).data.user.plan.key, 'pro');
  assert.equal((await a('/api/pine', 'POST', { spec })).status, 200);
  const opt = await a('/api/optimise', 'POST', { spec, interval: '1h', symbol: 'BTCUSDT', ranges: [{ key: 'e.length', min: 10, max: 40, steps: 4 }] });
  assert.equal(opt.status, 200); assert.equal(opt.data.tested, 4);
  assert.equal((await a('/api/scan', 'POST', { spec, interval: '1h' })).data.rows.length, 12);
  assert.equal((await a('/api/billing/checkout', 'POST', { item: 'pro_year' })).data.url, 'https://portal.example/p');
  const before = (await a('/api/me')).data.user.credits.bonus;
  const pack = id => ({ id, type: 'checkout.session.completed', data: { object: { id: 'cs_1', mode: 'payment', payment_status: 'paid', customer: 'cus_1', amount_total: 900, metadata: { item: 'credits_100' } } } });
  await hook(pack('evt_2')); await hook(pack('evt_3'));
  assert.equal((await a('/api/me')).data.user.credits.bonus, before + 100);
  assert.equal((await a('/api/account/delete', 'POST', { password: 'longpassword1' })).status, 409);
  run("UPDATE users SET role='admin' WHERE email='a@x.io'");
  const s = (await a('/api/admin/stats')).data;
  assert.equal(s.mrr, Math.round(29000 / 12)); assert.equal(s.customers, 1); assert.equal(s.revenue30, 900);
  subStatus = 'canceled'; await hook({ id: 'evt_4', type: 'customer.subscription.deleted', data: { object: { id: 'sub_1' } } });
  assert.equal((await a('/api/me')).data.user.plan.key, 'free');
  assert.equal((await a('/api/admin/stats')).data.mrr, 0);
});

test('logout, account deletion and login rate limit', async () => {
  assert.equal((await b('/api/account/delete', 'POST', { password: 'longpassword1' })).status, 200);
  assert.equal((await b('/api/me')).data.user, null);
  let last; for (let i = 0; i < 12; i++) last = await client()('/api/auth/login', 'POST', { email: 'z@x.io', password: 'x' });
  assert.equal(last.status, 429);
});
