import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const e = process.env;
export const config = {
  port: Number(e.PORT) || 3000,
  appUrl: (e.APP_URL || `http://localhost:${Number(e.PORT) || 3000}`).replace(/\/$/, ''),
  production: e.NODE_ENV === 'production',
  trustProxy: e.TRUST_PROXY === '1',
  dbPath: e.DB_PATH || resolve(ROOT, 'data/sharkgrid.db'),
  aiKey: e.ANTHROPIC_API_KEY || '',
  aiModel: e.AI_MODEL || 'claude-sonnet-5-5',
  aiBase: e.ANTHROPIC_BASE || 'https://api.anthropic.com',
  stripeKey: e.STRIPE_SECRET_KEY || '',
  stripeWebhookSecret: e.STRIPE_WEBHOOK_SECRET || '',
  stripeBase: e.STRIPE_BASE || 'https://api.stripe.com',
  prices: {
    pro_month: e.STRIPE_PRICE_PRO_MONTH, pro_year: e.STRIPE_PRICE_PRO_YEAR,
    elite_month: e.STRIPE_PRICE_ELITE_MONTH, elite_year: e.STRIPE_PRICE_ELITE_YEAR,
    credits_100: e.STRIPE_PRICE_CREDITS_100, credits_500: e.STRIPE_PRICE_CREDITS_500,
  },
  binanceBase: e.BINANCE_BASE || 'https://data-api.binance.vision',
  coinbaseBase: e.COINBASE_BASE || 'https://api.exchange.coinbase.com',
};
