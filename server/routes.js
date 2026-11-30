import { createHash } from 'node:crypto';
import { get, all, run, track } from './db.js';
import { HttpError, json, readBody, rateLimit, clientIp } from './http.js';
import * as auth from './auth.js';
import { PLANS, PACKS, COSTS, CURRENCY } from './plans.js';
import { planOf, balance, spend } from './credits.js';
import * as market from './market.js';
import * as ai from './ai.js';
import * as billing from './stripe.js';
import { config } from './config.js';
import { stats } from './admin.js';
import { validate, evaluate, StrategyError } from '../shared/strategy.js';
import { backtest, splitTest, warnings, monteCarlo } from '../shared/backtest.js';
import { parseIdea } from '../shared/parser.js';
import { toPine, lintPine } from '../shared/pine.js';
import { analyse, explain, trend } from '../shared/analysis.js';

import { optimise } from '../shared/optimise.js';

export const routes = [];
// opts: auth ('user'|'admin'), raw (Buffer body, no origin check)
const route = (method, path, opts, fn) => routes.push({ method, parts: path.split('/'), opts, fn });
const USER = { auth: 'user' };

const me = u => u && {
  email: u.email, role: u.role, prefs: JSON.parse(u.prefs), plan: planOf(u.id), credits: balance(u.id),
  saved: get('SELECT COUNT(*) n FROM strategies WHERE user_id=?', u.id).n,
  subscription: get('SELECT plan, interval, status, cancel_at_end, period_end FROM subscriptions WHERE user_id=? ORDER BY updated DESC LIMIT 1', u.id) || null,
  hasBilling: Boolean(u.stripe_customer),
};
const allowInterval = (plan, i) => { if (!plan.intervals.includes(i)) throw new HttpError(402, `The ${i} timeframe is not included in the ${plan.name} plan.`, { upgrade: true }); };
const guestPlan = u => u ? planOf(u.id) : PLANS.free;
const specOf = s => { try { return validate(s); } catch (e) { if (e instanceof StrategyError) throw new HttpError(400, e.message); throw e; } };

route('GET', '/api/health', {}, () => { get('SELECT 1'); return { ok: true }; });
route('GET', '/api/config', {}, () => ({
  plans: PLANS, packs: PACKS, costs: COSTS, currency: CURRENCY, symbols: market.SYMBOLS, intervals: Object.keys(market.INTERVALS),
  ai: ai.aiEnabled(), billing: billing.billingEnabled(),
}));
route('POST', '/api/track', {}, ({ req, user }) => {
  const day = new Date().toISOString().slice(0, 10);
  // Cookieless daily visitor hash: no IP address is stored.
  const v = createHash('sha256').update(`${day}|${clientIp(req)}|${req.headers['user-agent']}`).digest('hex').slice(0, 24);
  if (!get("SELECT 1 FROM events WHERE name='visit' AND visitor=?", v)) track('visit', user?.id, v);
  return { ok: true };
});

route('GET', '/api/me', {}, ({ user }) => ({ user: me(user) || null }));
for (const kind of ['register', 'login']) route('POST', `/api/auth/${kind}`, {}, async ({ req, res, body }) => {
  rateLimit(`auth:${clientIp(req)}`, 20, 15 * 60_000);
  if (kind === 'login') rateLimit(`login:${String(body.email).toLowerCase()}`, 10, 15 * 60_000);
  const id = await auth[kind](body);
  auth.startSession(res, id);
  return { user: me(get('SELECT * FROM users WHERE id=?', id)) };
});
route('POST', '/api/auth/logout', {}, ({ req, res }) => { auth.endSession(req, res); return { ok: true }; });
route('POST', '/api/account/password', USER, async ({ res, user, body }) => {
  rateLimit(`pw:${user.id}`, 10, 15 * 60_000);
  if (!await auth.checkPassword(String(body.current || ''), user.pass)) throw new HttpError(400, 'Current password is incorrect.');
  auth.checkNewPassword(body.next);
  run('UPDATE users SET pass=? WHERE id=?', await auth.hashPassword(body.next), user.id);
  run('DELETE FROM sessions WHERE user_id=?', user.id);
  auth.startSession(res, user.id);
  return { ok: true };
});
route('PUT', '/api/account/prefs', USER, ({ user, body }) => {
  const prefs = JSON.parse(user.prefs);
  if (market.SYMBOLS.includes(body.symbol)) prefs.symbol = body.symbol;
  if (Object.hasOwn(market.INTERVALS, body.interval)) prefs.interval = body.interval;
  if (Array.isArray(body.watchlist)) prefs.watchlist = body.watchlist.filter(s => market.SYMBOLS.includes(s)).slice(0, 12);
  run('UPDATE users SET prefs=? WHERE id=?', JSON.stringify(prefs), user.id);
  return { prefs };
});
route('POST', '/api/account/delete', USER, async ({ req, res, user, body }) => {
  rateLimit(`del:${user.id}`, 5, 15 * 60_000);
  if (!await auth.checkPassword(String(body.password || ''), user.pass)) throw new HttpError(400, 'Password is incorrect.');
  if (get("SELECT 1 FROM subscriptions WHERE user_id=? AND status NOT IN ('canceled','incomplete_expired') AND cancel_at_end=0", user.id))
    throw new HttpError(409, 'Cancel your subscription in the billing portal first.');
  auth.endSession(req, res);
  run('DELETE FROM users WHERE id=?', user.id);
  return { ok: true };
});

route('GET', '/api/market/candles', {}, async ({ req, user, query }) => {
  rateLimit(`mkt:${clientIp(req)}`, 120, 60_000);
  const interval = query.get('interval') || '1h';
  allowInterval(guestPlan(user), interval);
  const limit = Math.min(1000, Math.max(100, parseInt(query.get('limit'), 10) || 500));
  return market.candles(query.get('symbol') || 'BTCUSDT', interval, limit);
});
// Multi-timeframe trend is a read-only summary, available on every plan.
route('GET', '/api/market/mtf', {}, async ({ req, query }) => {
  rateLimit(`mtf:${clientIp(req)}`, 40, 60_000);
  const symbol = query.get('symbol') || 'BTCUSDT';
  if (!market.SYMBOLS.includes(symbol)) throw new HttpError(400, 'Unsupported symbol.');
  const frames = await Promise.all(['15m', '1h', '4h', '1d'].map(async interval => {
    try { return { interval, ...trend(market.closedOnly(await market.candles(symbol, interval, 200))) }; }
    catch { return { interval, label: 'unavailable', score: 0 }; }
  }));
  return { frames };
});

const enoughData = c => { if (c.length < 60) throw new HttpError(503, 'Not enough market history is available.'); return c; };

route('POST', '/api/backtest', USER, async ({ user, body }) => {
  rateLimit(`bt:${user.id}`, 30, 60_000);
  const plan = planOf(user.id), spec = specOf(body.spec);
  allowInterval(plan, body.interval);
  const bars = Math.min(plan.bars, Math.max(200, parseInt(body.bars, 10) || 1000));
  const num = (v, d, min, max) => Number.isFinite(+v) && v !== '' && v != null ? Math.min(max, Math.max(min, +v)) : d;
  const opts = { capital: num(body.capital, 10000, 100, 1e9), feePct: num(body.feePct, 0.1, 0, 5), slippagePct: num(body.slippagePct, 0.05, 0, 5) };
  const data = await market.candles(body.symbol, body.interval, bars + 1);
  const c = enoughData(market.closedOnly(data)).slice(-bars);
  const r = backtest(spec, c, opts), split = splitTest(spec, c, opts);
  track('activated', user.id);
  const step = Math.max(1, Math.ceil(r.equity.length / 800));
  return {
    metrics: r.metrics, split, warnings: warnings(r.metrics, split), monteCarlo: monteCarlo(r.trades), options: opts, source: data.source,
    from: c[0].time, to: c.at(-1).time, requestedBars: bars,
    trades: r.trades.slice(-500), equity: r.equity.filter((_, i) => i % step === 0 || i === r.equity.length - 1),
  };
});

route('POST', '/api/optimise', USER, async ({ user, body }) => {
  const plan = planOf(user.id);
  if (!plan.optimise) throw new HttpError(402, 'The optimiser is included in Pro and Elite.', { upgrade: true });
  rateLimit(`opt:${user.id}`, 6, 60_000);
  const spec = specOf(body.spec);
  allowInterval(plan, body.interval);
  // Capped so one search cannot stall the server for other users.
  const bars = Math.min(5000, plan.bars, Math.max(500, parseInt(body.bars, 10) || 3000));
  const data = await market.candles(body.symbol, body.interval, bars + 1);
  const c = enoughData(market.closedOnly(data)).slice(-bars);
  const cost = (v, d) => Number.isFinite(+v) && v !== '' && v != null ? Math.min(5, Math.max(0, +v)) : d;
  try { return { ...optimise(spec, c, body.ranges, { feePct: cost(body.feePct, 0.1), slippagePct: cost(body.slippagePct, 0.05) }), bars: c.length, source: data.source }; }
  catch (e) { if (e instanceof StrategyError) throw new HttpError(400, e.message); throw e; }
});

// Runs one strategy across several markets and reports the latest closed-bar signal.
route('POST', '/api/scan', USER, async ({ user, body }) => {
  rateLimit(`scan:${user.id}`, 6, 60_000);
  const plan = planOf(user.id), spec = specOf(body.spec);
  allowInterval(plan, body.interval);
  const queue = market.SYMBOLS.slice(0, plan.scan), rows = [];
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let symbol; (symbol = queue.shift());) {
      try {
        const data = await market.candles(symbol, body.interval, 500);
        const c = enoughData(market.closedOnly(data)), s = evaluate(spec, c);
        let signal = null;
        for (let i = c.length - 1; i >= 0 && !signal; i--) {
          const type = ['longEntry', 'shortEntry', 'longExit', 'shortExit'].find(t => s[t][i]);
          if (type) signal = { type, barsAgo: c.length - 1 - i, time: c[i].time };
        }
        rows.push({ symbol, price: c.at(-1).close, trend: trend(c).label, signal, source: data.source, stale: data.stale });
      } catch { rows.push({ symbol, error: 'Data unavailable' }); }
    }
  }));
  rows.sort((a, b) => (a.signal?.barsAgo ?? 1e9) - (b.signal?.barsAgo ?? 1e9) || a.symbol.localeCompare(b.symbol));
  return { rows, scanned: rows.length, total: market.SYMBOLS.length };
});

async function metered(user, kind, fn) {
  rateLimit(`ai:${user.id}`, 10, 60_000);
  const refund = spend(user.id, COSTS[kind]);
  const log = (ok, u = {}) => run('INSERT INTO ai_usage(user_id,kind,credits,input_tokens,output_tokens,ok,created) VALUES(?,?,?,?,?,?,?)', user.id, kind, ok ? COSTS[kind] : 0, u.input_tokens || 0, u.output_tokens || 0, ok ? 1 : 0, Date.now());
  try { const r = await fn(); log(true, r.usage); delete r.usage; return { ...r, credits: balance(user.id) }; }
  catch (e) { refund(); log(false); throw e; }
}

route('POST', '/api/generate', USER, async ({ user, body }) => {
  const idea = String(body.idea || '').trim().slice(0, 2000);
  if (idea.length < 8) throw new HttpError(400, 'Describe your trading idea in a sentence or two.');
  let out;
  if (body.mode === 'ai') {
    const current = body.current ? specOf(body.current) : null;
    out = await metered(user, 'generate', () => ai.generateSpec(idea, current));
    out.engine = 'ai';
  } else {
    rateLimit(`parse:${user.id}`, 60, 60_000);
    const r = parseIdea(idea);
    if (!r.ok) throw new HttpError(422, r.error, { unread: r.unread });
    out = { spec: r.spec, unread: r.unread, explanation: r.notes.join(' '), engine: 'rules' };
  }
  track('activated', user.id);
  return { ...out, pine: planOf(user.id).export ? toPine(out.spec) : '' };
});
route('POST', '/api/pine', USER, ({ user, body }) => {
  if (!planOf(user.id).export) throw new HttpError(402, 'Pine Script export is included in Pro and Elite.', { upgrade: true });
  return { pine: toPine(specOf(body.spec), body.kind === 'indicator' ? 'indicator' : 'strategy') };
});
route('POST', '/api/pine/lint', USER, ({ body }) => ({ issues: lintPine(String(body.code || '').slice(0, 60000)) }));
route('POST', '/api/pine/debug', USER, async ({ user, body }) => {
  const code = String(body.code || '').slice(0, 30000);
  if (!code.trim()) throw new HttpError(400, 'Nothing to debug.');
  return metered(user, 'debug', async () => { const r = await ai.debugPine(code, String(body.problem || '').slice(0, 2000)); return { ...r, issues: lintPine(r.code) }; });
});

route('POST', '/api/assistant', USER, async ({ user, body }) => {
  const plan = planOf(user.id), { symbol, interval } = body;
  allowInterval(plan, interval);
  const data = await market.candles(symbol, interval, 500);
  const a = analyse(enoughData(market.closedOnly(data)));
  if (body.mode !== 'ai') { rateLimit(`read:${user.id}`, 30, 60_000); return { reply: explain(a, symbol, interval), engine: 'rules', source: data.source }; }
  const history = (Array.isArray(body.messages) ? body.messages : []).slice(-8)
    .map(m => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content || '').slice(0, 4000) })).filter(m => m.content);
  while (history[0]?.role === 'assistant') history.shift();
  if (history.at(-1)?.role !== 'user') throw new HttpError(400, 'Ask a question first.');
  const strategy = body.spec ? specOf(body.spec) : undefined;
  const out = await metered(user, 'chat', async () => { const r = await ai.chat(history, { symbol, interval, source: data.source, ...a, strategy }); return { reply: r.text, usage: r.usage }; });
  return { ...out, engine: 'ai', source: data.source };
});

route('POST', '/api/signals', USER, async ({ user, body }) => {
  rateLimit(`sig:${user.id}`, 60, 60_000);
  allowInterval(planOf(user.id), body.interval);
  const spec = specOf(body.spec);
  const c = market.closedOnly(await market.candles(body.symbol, body.interval, 500));
  const s = evaluate(spec, c);
  const out = [];
  c.forEach((k, i) => { for (const type of ['longEntry', 'longExit', 'shortEntry', 'shortExit']) if (s[type][i]) out.push({ time: k.time, price: k.close, type }); });
  return { signals: out.slice(-200) };
});

const row = r => ({ ...r, spec: r.spec ? JSON.parse(r.spec) : null });
function fields(body) {
  const spec = body.spec ? specOf(body.spec) : null;
  return [String(body.name || spec?.name || 'Untitled').slice(0, 60), String(body.idea || '').slice(0, 2000), spec ? JSON.stringify(spec) : null, String(body.pine || '').slice(0, 60000)];
}
route('GET', '/api/strategies', USER, ({ user }) => ({ strategies: all('SELECT id,name,idea,spec,pine,rev,updated FROM strategies WHERE user_id=? ORDER BY updated DESC', user.id).map(row) }));
route('POST', '/api/strategies', USER, ({ user, body }) => {
  const plan = planOf(user.id), values = fields(body);
  if (get('SELECT COUNT(*) n FROM strategies WHERE user_id=?', user.id).n >= plan.saved) throw new HttpError(402, `Your ${plan.name} plan stores ${plan.saved} strategies.`, { upgrade: true });
  const id = Number(run('INSERT INTO strategies(user_id,name,idea,spec,pine,updated) VALUES(?,?,?,?,?,?)', user.id, ...values, Date.now()).lastInsertRowid);
  return { strategy: row(get('SELECT id,name,idea,spec,pine,rev,updated FROM strategies WHERE id=?', id)) };
});
route('PUT', '/api/strategies/:id', USER, ({ user, body, params }) => {
  const done = run('UPDATE strategies SET name=?,idea=?,spec=?,pine=?,rev=rev+1,updated=? WHERE id=? AND user_id=? AND rev=?', ...fields(body), Date.now(), +params.id, user.id, +body.rev);
  const current = get('SELECT id,name,idea,spec,pine,rev,updated FROM strategies WHERE id=? AND user_id=?', +params.id, user.id);
  if (!current) throw new HttpError(404, 'Strategy not found.');
  if (!done.changes) throw new HttpError(409, 'This strategy was changed on another device. Reopen it from the library, or save as a copy.');
  return { strategy: row(current) };
});
route('DELETE', '/api/strategies/:id', USER, ({ user, params }) => {
  if (!run('DELETE FROM strategies WHERE id=? AND user_id=?', +params.id, user.id).changes) throw new HttpError(404, 'Strategy not found.');
  return { ok: true };
});

route('POST', '/api/billing/checkout', USER, async ({ user, body }) => { rateLimit(`co:${user.id}`, 10, 60_000); return { url: await billing.checkout(user, String(body.item)) }; });
route('POST', '/api/billing/portal', USER, async ({ user }) => ({ url: await billing.portal(user) }));
route('POST', '/api/stripe/webhook', { raw: true }, async ({ req }) => {
  const raw = await readBody(req, 1_000_000);
  if (!billing.verifySignature(raw, req.headers['stripe-signature'], config.stripeWebhookSecret)) throw new HttpError(400, 'Invalid signature.');
  await billing.handleEvent(JSON.parse(raw));
  return { received: true };
});
route('GET', '/api/admin/stats', { auth: 'admin' }, () => stats());
export { json };
