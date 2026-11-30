import { h, api, action, money, when, stat, toast } from '../ui.js';
import { state, setDraft, setUser, blank } from '../state.js';
import { go, refreshUser } from '../app.js';

export function library() {
  const list = h('div.grid.g3', h('p.mute', 'Loading…'));
  let alive = true;
  const open = (s, to) => { setDraft({ id: s.id, rev: s.rev, name: s.name, idea: s.idea, spec: s.spec, pine: s.pine }); go(to); };
  const load = async () => {
    try {
      const [{ strategies }] = await Promise.all([api('/api/strategies'), refreshUser()]);
      if (!alive) return;
      list.replaceChildren(...(strategies.length ? strategies.map(s => h('div.glass.card.stack.feature',
        h('div.row.between', h('h3', s.name), s.spec && h('span.tag', s.spec.direction)),
        h('p.mute.small', s.idea.slice(0, 140) || 'No description'), h('span.mute.small', `Updated ${when(s.updated)} · revision ${s.rev}`),
        h('div.row', action('Edit', async () => open(s, '/app/studio')), s.spec && action('Backtest', async () => open(s, '/app/backtest')), s.spec && action('Chart', async () => open(s, '/app')),
          action('Delete', async () => { if (!confirm(`Delete "${s.name}"?`)) return; await api(`/api/strategies/${s.id}`, 'DELETE'); if (state.draft.id === s.id) setDraft({ id: null, rev: null }); await load(); }, 'danger'))))
        : [h('div.glass.card.stack', h('p', 'Your library is empty.'), h('a.btn.primary', { href: '/app/studio' }, 'Create your first strategy'))]));
    } catch (e) { list.replaceChildren(h('div.note', e.message)); }
  };
  load();
  const onFocus = () => load();
  addEventListener('focus', onFocus);
  const el = h('main.stack', h('div.row.between', h('h2', 'Strategy library'), h('span.mute.small', 'Synced to your account across devices'), action('Refresh', load)), list);
  el.cleanup = () => { alive = false; removeEventListener('focus', onFocus); };
  return el;
}

export function account() {
  const { user, config: c } = state;
  if (new URLSearchParams(location.search).get('checkout') === 'success') {
    toast('Payment received. Your plan updates as soon as Stripe confirms it.');
    history.replaceState(null, '', '/app/account');
    setTimeout(() => refreshUser().then(() => location.pathname === '/app/account' && go('/app/account')), 4000);
  }
  const cur = h('input', { type: 'password', autocomplete: 'current-password' }), next = h('input', { type: 'password', autocomplete: 'new-password' }), del = h('input', { type: 'password', autocomplete: 'current-password' });
  const s = user.subscription;
  return h('main.stack', h('h2', 'Dashboard & account'), h('p.mute', user.email),
    h('div.grid.g4', stat('Plan', user.plan.name), stat('AI credits left', user.credits.total), stat('Monthly / premium', `${user.credits.monthly} / ${user.credits.bonus}`), stat('Saved strategies', `${user.saved} / ${user.plan.saved}`)),
    h('div.grid.g2',
      h('div.glass.card.stack', h('h3', 'Subscription'),
        s ? h('p', `${s.plan.toUpperCase()} (${s.interval}ly) · ${s.status}${s.period_end ? ` · ${s.cancel_at_end ? 'ends' : 'renews'} ${when(s.period_end)}` : ''}`) : h('p.mute', 'You are on the Free plan.'),
        s?.status === 'past_due' && h('div.note', 'Your last payment failed. Update your card in the billing portal.'),
        h('div.row', h('a.btn.primary', { href: '/pricing' }, 'Plans & credits'), user.hasBilling && c.billing && action('Billing portal', async () => { location.href = (await api('/api/billing/portal', 'POST')).url; }))),
      h('div.glass.card.stack', h('h3', 'Change password'), h('label', 'Current', cur), h('label', 'New (10+ characters)', next),
        action('Update password', async () => { await api('/api/account/password', 'POST', { current: cur.value, next: next.value }); cur.value = next.value = ''; toast('Password changed. Other devices were signed out.'); })),
      h('div.glass.card.stack', h('h3', 'Delete account'), h('p.mute.small', 'Permanently removes your account and saved strategies. Cancel any subscription first.'), h('label', 'Password', del),
        action('Delete my account', async () => { if (!confirm('This cannot be undone. Delete?')) return; await api('/api/account/delete', 'POST', { password: del.value }); setDraft(blank()); setUser(null); go('/'); }, 'danger'))));
}

export function admin() {
  const out = h('div.stack', h('p.mute', 'Loading…'));
  api('/api/admin/stats').then(a => {
    const m = v => money(v, a.currency);
    const bars = (title, rows, fmt) => {
      const byDay = new Map(rows.map(r => [r.d, r.v]));
      const days = Array.from({ length: 30 }, (_, i) => new Date(Date.now() - (29 - i) * 86400_000).toISOString().slice(0, 10));
      const max = Math.max(1, ...byDay.values());
      return h('div.glass.card.stack', h('h3', title), h('div.bars', days.map(d => h('i', { title: `${d}: ${fmt(byDay.get(d) || 0)}`, style: `height:${(byDay.get(d) || 0) / max * 100}%` }))));
    };
    const top = Math.max(1, a.funnel[0].value, a.funnel[1].value);
    const table = (heads, rows) => h('div.tablewrap', h('table', h('tr', heads.map(t => h('th', t))), rows.map(r => h('tr', r.map(v => h('td', v))))));
    out.replaceChildren(
      h('div.grid.g4', stat('MRR', m(a.mrr)), stat('ARR run-rate', m(a.arr)), stat('Paying customers', a.customers), stat('ARPU', m(a.arpu)),
        stat('Collected (30d)', m(a.revenue30)), stat('Users', a.users), stat('Churn (30d, approx.)', `${a.churnRate.toFixed(1)}%`), stat('Trialing / past due', `${a.trialing} / ${a.pastDue}`)),
      h('p.mute.small', 'MRR = active and past-due subscriptions at list price, yearly ÷ 12. Excludes discounts, tax, refunds and Stripe fees.'),
      h('div.grid.g2', bars('Sign-ups, last 30 days', a.signupsDaily, String), bars('Revenue collected, last 30 days', a.revenueDaily, m)),
      h('div.grid.g2',
        h('div.glass.card.stack', h('h3', 'Conversion funnel (30d cohort)'), a.funnel.map(f => h('div', h('div.row.between.small', h('span', f.label), h('b.num', f.value)), h('div.meter', h('i', { style: `width:${Math.min(100, f.value / top * 100)}%` }))))),
        h('div.glass.card.stack', h('h3', 'Subscriptions by plan'), table(['Plan', 'Subscribers', 'MRR'], a.byPlan.map(p => [p.plan, p.count, m(p.mrr)])),
          h('h3', 'AI usage (30d)'), a.ai.length ? table(['Action', 'Calls', 'OK', 'Credits', 'Tokens in', 'Tokens out'], a.ai.map(x => [x.kind, x.calls, x.ok, x.credits, x.input, x.output])) : h('p.mute.small', 'No AI model calls yet.'))),
      h('div.glass.card.stack', h('h3', 'Latest customers'), table(['Email', 'Joined', 'Plan', 'Saved', 'AI credits used'], a.recent.map(u => [u.email, when(u.created), u.plan, u.saved, u.credits]))));
  }).catch(e => out.replaceChildren(h('div.note', e.message)));
  return h('main.stack', h('h2', 'Revenue & operations'), out);
}
