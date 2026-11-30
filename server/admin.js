import { get, all } from './db.js';
import { PLANS, CURRENCY } from './plans.js';

export function stats() {
  const now = Date.now(), since = now - 30 * 86400_000;
  const n = (sql, ...a) => get(sql, ...a).n || 0;
  // MRR counts paying subscriptions only (trials excluded); yearly plans are divided by 12.
  // Figures are list price and do not deduct discounts, tax or fees.
  const paying = all("SELECT plan, interval, amount, user_id FROM subscriptions WHERE status IN ('active','past_due')");
  const monthly = s => s.interval === 'year' ? s.amount / 12 : s.amount;
  const mrr = Math.round(paying.reduce((t, s) => t + monthly(s), 0));
  const customers = new Set(paying.map(s => s.user_id)).size;
  const churned = n("SELECT COUNT(DISTINCT user_id) n FROM events WHERE name='churned' AND created>?", since);
  const byPlan = Object.keys(PLANS).filter(k => k !== 'free').map(k => {
    const list = paying.filter(s => s.plan === k);
    return { plan: k, count: list.length, mrr: Math.round(list.reduce((t, s) => t + monthly(s), 0)) };
  });
  // 30-day sign-up cohort, so each funnel step is a subset of the one before.
  const visitors = n("SELECT COUNT(DISTINCT visitor) n FROM events WHERE name='visit' AND created>?", since);
  const cohort = name => n(`SELECT COUNT(DISTINCT e.user_id) n FROM events e JOIN users u ON u.id=e.user_id WHERE e.name=? AND u.created>?`, name, since);
  const signups = n('SELECT COUNT(*) n FROM users WHERE created>?', since);
  const day = "strftime('%Y-%m-%d', created/1000, 'unixepoch')";
  return {
    currency: CURRENCY, mrr, arr: mrr * 12, customers, arpu: customers ? Math.round(mrr / customers) : 0,
    churned30: churned, churnRate: customers + churned ? churned / (customers + churned) * 100 : 0,
    users: n('SELECT COUNT(*) n FROM users'), signups30: signups,
    revenue30: n('SELECT SUM(amount) n FROM payments WHERE created>?', since),
    trialing: n("SELECT COUNT(*) n FROM subscriptions WHERE status='trialing'"),
    pastDue: n("SELECT COUNT(*) n FROM subscriptions WHERE status='past_due'"),
    byPlan,
    funnel: [['Visitors', visitors], ['Sign-ups', signups], ['Activated (ran a backtest or generated)', cohort('activated')], ['Started checkout', cohort('checkout_started')], ['Subscribed', cohort('subscribed')]].map(([label, value]) => ({ label, value })),
    ai: all('SELECT kind, COUNT(*) calls, SUM(ok) ok, SUM(credits) credits, SUM(input_tokens) input, SUM(output_tokens) output FROM ai_usage WHERE created>? GROUP BY kind', since),
    signupsDaily: all(`SELECT ${day} d, COUNT(*) v FROM users WHERE created>? GROUP BY d ORDER BY d`, since),
    revenueDaily: all(`SELECT ${day} d, SUM(amount) v FROM payments WHERE created>? GROUP BY d ORDER BY d`, since),
    recent: all(`SELECT u.email, u.created, COALESCE((SELECT s.plan FROM subscriptions s WHERE s.user_id=u.id AND s.status IN ('active','trialing','past_due') LIMIT 1),'free') plan,
      (SELECT COUNT(*) FROM strategies t WHERE t.user_id=u.id) saved, (SELECT COALESCE(SUM(credits),0) FROM ai_usage a WHERE a.user_id=u.id) credits FROM users u ORDER BY u.created DESC LIMIT 50`),
  };
}
