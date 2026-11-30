// Creates SharkGrid products and prices in your Stripe account and prints the env lines.
// Safe to re-run: prices are found again by lookup_key.
import { config } from '../server/config.js';
import { stripe } from '../server/stripe.js';
import { PLANS, PACKS, CURRENCY } from '../server/plans.js';

if (!config.stripeKey) { console.error('Set STRIPE_SECRET_KEY first (use a test key to begin).'); process.exit(1); }
async function price(key, name, amount, interval) {
  const lookup = `sharkgrid_${key}_${CURRENCY}_${amount}`;
  let p = (await stripe('GET', `/v1/prices?lookup_keys[]=${lookup}`)).data[0];
  p ??= await stripe('POST', '/v1/prices', { currency: CURRENCY, unit_amount: amount, lookup_key: lookup, product_data: { name }, ...(interval ? { recurring: { interval } } : {}) });
  console.log(`STRIPE_PRICE_${key.toUpperCase()}=${p.id}`);
}
for (const k of ['pro', 'elite']) for (const i of ['month', 'year']) await price(`${k}_${i}`, `SharkGrid ${PLANS[k].name} (${i}ly)`, PLANS[k][i], i);
for (const [k, v] of Object.entries(PACKS)) await price(k, `SharkGrid ${v.credits} AI credits`, v.amount);
console.log(`\nAdd a webhook endpoint: ${config.appUrl}/api/stripe/webhook
Events: checkout.session.completed, checkout.session.async_payment_succeeded, customer.subscription.created,
customer.subscription.updated, customer.subscription.deleted, invoice.paid
Then set STRIPE_WEBHOOK_SECRET, and enable the Customer Portal (allow plan switching between these prices).`);
