import { get, run } from './db.js';
import { PLANS, ENTITLED } from './plans.js';
import { HttpError } from './http.js';

export function planOf(userId) {
  const subs = ENTITLED.map(() => '?').join(',');
  const rows = get(`SELECT plan FROM subscriptions WHERE user_id=? AND status IN (${subs}) ORDER BY amount*(CASE interval WHEN 'month' THEN 12 ELSE 1 END) DESC LIMIT 1`, userId, ...ENTITLED);
  const key = rows && PLANS[rows.plan] ? rows.plan : 'free';
  return { key, ...PLANS[key] };
}
const period = () => new Date().toISOString().slice(0, 7);

export function balance(userId) {
  run('UPDATE users SET credit_period=?, credits_used=0 WHERE id=? AND IFNULL(credit_period,\'\')<>?', period(), userId, period());
  const u = get('SELECT credits_used, bonus_credits FROM users WHERE id=?', userId);
  const monthly = Math.max(0, planOf(userId).credits - u.credits_used);
  return { monthly, bonus: u.bonus_credits, total: monthly + u.bonus_credits };
}

// Reserves credits synchronously (no await between check and write) and returns a refund().
export function spend(userId, cost) {
  const b = balance(userId);
  if (b.total < cost) throw new HttpError(402, `This needs ${cost} AI credits; you have ${b.total}.`, { upgrade: true });
  const m = Math.min(cost, b.monthly), x = cost - m;
  run('UPDATE users SET credits_used=credits_used+?, bonus_credits=bonus_credits-? WHERE id=?', m, x, userId);
  const at = period();
  return () => run('UPDATE users SET credits_used=MAX(0, credits_used - CASE WHEN credit_period=? THEN ? ELSE 0 END), bonus_credits=bonus_credits+? WHERE id=?', at, m, x, userId);
}
