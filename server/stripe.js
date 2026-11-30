import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';
import { get, run, track } from './db.js';
import { HttpError } from './http.js';
import { PACKS, CURRENCY } from './plans.js';

export const billingEnabled = () => Boolean(config.stripeKey && config.stripeWebhookSecret);

function form(obj, prefix, out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v == null) continue;
    if (typeof v === 'object') form(v, key, out); else out.append(key, String(v));
  }
  return out;
}
export async function stripe(method, path, body, idempotencyKey) {
  const r = await fetch(`${config.stripeBase}${path}`, {
    method, signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Bearer ${config.stripeKey}`, ...(body ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}), ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
    body: body ? form(body).toString() : undefined,
  });
  const data = await r.json();
  if (!r.ok) { console.error('Stripe', r.status, data.error?.message); throw new HttpError(502, 'The payment provider returned an error.'); }
  return data;
}

async function customerFor(user) {
  if (user.stripe_customer) return user.stripe_customer;
  const c = await stripe('POST', '/v1/customers', { email: user.email, metadata: { user_id: user.id } }, `customer-${user.id}-${user.created}`);
  run('UPDATE users SET stripe_customer=? WHERE id=?', c.id, user.id);
  return c.id;
}

export async function checkout(user, item) {
  if (!billingEnabled()) throw new HttpError(503, 'Billing is not configured yet.');
  const price = Object.hasOwn(config.prices, item) && config.prices[item];
  if (!price) throw new HttpError(400, 'That product is not available.');
  const isPack = Object.hasOwn(PACKS, item);
  if (!isPack && get("SELECT 1 FROM subscriptions WHERE user_id=? AND status NOT IN ('canceled','incomplete_expired')", user.id))
    return portal(user); // change plans in the portal so nobody is billed twice
  const customer = await customerFor(user);
  const s = await stripe('POST', '/v1/checkout/sessions', {
    mode: isPack ? 'payment' : 'subscription', customer, client_reference_id: user.id,
    line_items: [{ price, quantity: 1 }], allow_promotion_codes: true,
    success_url: `${config.appUrl}/app/billing?checkout=success`, cancel_url: `${config.appUrl}/pricing`,
    metadata: { user_id: user.id, item },
  });
  track('checkout_started', user.id);
  return s.url;
}
export async function portal(user) {
  if (!billingEnabled() || !user.stripe_customer) throw new HttpError(400, 'No billing account yet.');
  return (await stripe('POST', '/v1/billing_portal/sessions', { customer: user.stripe_customer, return_url: `${config.appUrl}/app/billing` })).url;
}

export function verifySignature(raw, header, secret, now = Date.now()) {
  const parts = String(header || '').split(',').map(p => p.split('='));
  const t = parts.find(p => p[0] === 't')?.[1];
  if (!t || !secret || Math.abs(now / 1000 - Number(t)) > 300) return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(`${t}.`).update(raw).digest('hex'));
  return parts.some(([k, v]) => k === 'v1' && v?.length === expected.length && timingSafeEqual(Buffer.from(v), expected));
}

// Reads the subscription's CURRENT state from Stripe, so event ordering cannot corrupt it.
export async function syncSubscription(id) {
  const s = await stripe('GET', `/v1/subscriptions/${encodeURIComponent(id)}`);
  const user = get('SELECT id FROM users WHERE stripe_customer=?', s.customer);
  if (!user) return;
  const item = s.items.data[0];
  const key = Object.entries(config.prices).find(([, v]) => v === item.price.id)?.[0];
  if (!key || key.startsWith('credits')) return console.warn('Unknown price on subscription', item.price.id);
  const [plan, interval] = key.split('_');
  const before = get('SELECT status FROM subscriptions WHERE id=?', s.id);
  const end = item.current_period_end ?? s.current_period_end;
  run(`INSERT INTO subscriptions(id,user_id,plan,interval,status,amount,cancel_at_end,period_end,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET plan=excluded.plan, interval=excluded.interval, status=excluded.status, amount=excluded.amount, cancel_at_end=excluded.cancel_at_end, period_end=excluded.period_end, updated=excluded.updated`,
    s.id, user.id, plan, interval, s.status, item.price.unit_amount * (item.quantity || 1), s.cancel_at_period_end || s.cancel_at ? 1 : 0, end ? end * 1000 : null, s.created * 1000, Date.now());
  if (s.status === 'active' && before?.status !== 'active') track('subscribed', user.id);
  if (s.status === 'canceled' && before && before.status !== 'canceled') track('churned', user.id);
}

export async function handleEvent(event) {
  if (get('SELECT 1 FROM stripe_events WHERE id=?', event.id)) return;
  const o = event.data.object;
  if (event.type.startsWith('customer.subscription.')) await syncSubscription(o.id);
  else if (event.type === 'checkout.session.completed' || event.type === 'checkout.session.async_payment_succeeded') {
    if (o.mode === 'subscription') await syncSubscription(o.subscription);
    else if (o.payment_status === 'paid') {
      const pack = PACKS[o.metadata?.item];
      const user = get('SELECT id FROM users WHERE stripe_customer=?', o.customer);
      // Keyed on the checkout session so a pack can never be credited twice.
      if (pack && user && run('INSERT OR IGNORE INTO payments(id,user_id,kind,amount,created) VALUES(?,?,?,?,?)', o.id, user.id, 'credits', o.amount_total, Date.now()).changes)
        run('UPDATE users SET bonus_credits=bonus_credits+? WHERE id=?', pack.credits, user.id);
    }
  } else if (event.type === 'invoice.paid' && o.amount_paid > 0 && o.currency === CURRENCY) {
    const user = get('SELECT id FROM users WHERE stripe_customer=?', o.customer);
    run('INSERT OR IGNORE INTO payments(id,user_id,kind,amount,created) VALUES(?,?,?,?,?)', o.id, user?.id ?? null, 'subscription', o.amount_paid, Date.now());
  }
  run('INSERT OR IGNORE INTO stripe_events(id,created) VALUES(?,?)', event.id, Date.now());
}
