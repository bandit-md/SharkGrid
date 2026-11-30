import { h, api, action, select, price, when } from '../ui.js';
import { state } from '../state.js';

const LABEL = { longEntry: 'Buy', shortEntry: 'Sell short', longExit: 'Exit long', shortExit: 'Cover short' };

export function scanner() {
  const { user, config: c, draft } = state;
  if (!draft.spec) return h('main', h('div.glass.card.stack', h('h2', 'Market scanner'), h('p.mute', 'Create or open a strategy first.'), h('a.btn.primary', { href: '/app/studio' }, 'Open studio')));
  let interval = user.plan.intervals.includes('1h') ? '1h' : user.plan.intervals[0];
  const out = h('div.stack');
  const run = action('Scan markets', async () => {
    out.replaceChildren(h('p.mute', 'Scanning…'));
    let r;
    try { r = await api('/api/scan', 'POST', { spec: draft.spec, interval }); } catch (e) { out.replaceChildren(h('div.note', e.message)); throw e; }
    out.replaceChildren(h('div.glass.card.stack',
      h('div.tablewrap', h('table', h('tr', ['Market', 'Last close', 'Trend', 'Latest signal', 'Bars ago', 'Source'].map(t => h('th', t))),
        r.rows.map(x => x.error ? h('tr', h('td', x.symbol), h('td.mute', { colSpan: 5 }, x.error)) : h('tr',
          h('td', h('b', x.symbol)), h('td.num', price(x.price)), h('td', x.trend),
          h('td', x.signal ? h('span.tag', { class: /longEntry|shortExit/.test(x.signal.type) ? 'up' : 'down', title: when(x.signal.time) }, LABEL[x.signal.type]) : 'None'),
          h('td.num', x.signal ? x.signal.barsAgo : '—'), h('td.mute', x.stale ? `${x.source} (stale)` : x.source))))),
      r.scanned < r.total && h('p.small', `Your plan scans ${r.scanned} of ${r.total} pairs. `, h('a.grad', { href: '/pricing' }, 'Upgrade'))));
  }, 'primary');
  return h('main.stack', h('h2', `Scanner · ${draft.spec.name}`),
    h('div.glass.card.row.end', h('label', 'Timeframe', select(interval, user.plan.intervals, v => interval = v)), run),
    out, h('p.mute.small', 'Signals use closed bars only and are a snapshot at the time of the scan, not advice or live alerts.'));
}
