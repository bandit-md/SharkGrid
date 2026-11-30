// Single source of truth for pricing and limits. Amounts are in pence and are used by the
// UI, the Stripe setup script and MRR reporting.
export const CURRENCY = 'gbp';
export const PLANS = {
  free: { name: 'Free', month: 0, year: 0, credits: 10, saved: 3, bars: 1000, intervals: ['1h', '4h', '1d'], export: false, scan: 3, optimise: false },
  pro: { name: 'Pro', month: 2900, year: 29000, credits: 300, saved: 50, bars: 5000, intervals: ['5m', '15m', '1h', '4h', '1d'], export: true, scan: 12, optimise: true },
  elite: { name: 'Elite', month: 7900, year: 79000, credits: 1500, saved: 500, bars: 20000, intervals: ['1m', '5m', '15m', '1h', '4h', '1d'], export: true, scan: 12, optimise: true },
};
export const PACKS = { credits_100: { credits: 100, amount: 900 }, credits_500: { credits: 500, amount: 3500 } };
export const COSTS = { generate: 5, chat: 1, debug: 3 };
export const ENTITLED = ['active', 'trialing', 'past_due'];
