import { h, api, action, select, fix, price, when, stat, download, toast } from '../ui.js';
import { state, setDraft } from '../state.js';
import { tunables } from '/shared/optimise.js';
import { go } from '../app.js';
import { equityChart } from '../chart.js';

export function backtestView() {
  const { user, config: c, draft } = state;
  if (!draft.spec) return h('main', h('div.glass.card.stack', h('h2', 'Backtest'), h('p.mute', 'Create or open a strategy first.'), h('div.row', h('a.btn.primary', { href: '/app/studio' }, 'Open studio'), h('a.btn', { href: '/app/library' }, 'Open library'))));
  const form = { symbol: user.prefs.symbol || 'BTCUSDT', interval: '1h', bars: user.plan.bars >= 3000 ? 3000 : user.plan.bars, capital: 10000, feePct: 0.1, slippagePct: 0.05 };
  const input = (k, l) => h('label', l, h('input', { type: 'number', step: 'any', value: form[k], onchange: e => form[k] = e.target.value }));
  const out = h('div.stack');
  const signed = v => v >= 0 ? 'up' : 'down';
  const run = action('Run backtest', async () => {
    out.replaceChildren(h('div.glass.card', 'Fetching history and testing…'));
    let r;
    try { r = await api('/api/backtest', 'POST', { ...form, spec: draft.spec }); } catch (e) { out.replaceChildren(h('div.note', e.message)); throw e; }
    const m = r.metrics, canvas = h('canvas', { style: 'width:100%;height:260px', role: 'img', 'aria-label': 'Equity curve' });
    out.replaceChildren(
      h('div.row', h('span.tag.up', `Source: ${r.source}`), h('span.tag', `${when(r.from)} → ${when(r.to)}`), h('span.tag', `${m.bars.toLocaleString()} bars`), m.bars < r.requestedBars && h('span.tag.warn', 'Less history than requested')),
      ...r.warnings.map(w => h('div.note', w)),
      h('div.grid.g4', stat('Net return', `${fix(m.returnPct)}%`, signed(m.returnPct)), stat('Buy & hold', `${fix(m.buyHoldPct)}%`, signed(m.buyHoldPct)), stat('Win rate', m.winRate == null ? '—' : `${fix(m.winRate, 1)}%`), stat('Profit factor', m.profitFactor == null ? (m.wins ? 'No losses' : '—') : fix(m.profitFactor)),
        stat('Max drawdown', `${fix(m.maxDrawdownPct)}%`, 'down'), stat('Trades', m.trades), stat('Avg reward : risk', fix(m.payoffRatio)), stat('Average R', fix(m.avgR)),
        stat('Expectancy / trade', fix(m.expectancy), signed(m.expectancy)), stat('Sharpe (annualised)', fix(m.sharpe)), stat('Time in market', `${fix(m.exposurePct, 1)}%`), stat('Longest drawdown', `${m.longestDrawdownBars} bars`)),
      h('div.glass.card.stack', h('h3', 'Equity curve'), canvas),
      h('div.glass.card.stack', h('h3', 'Robustness: first 70% vs last 30%'), h('div.tablewrap', h('table', h('tr', ['Period', 'Return', 'Trades', 'Win rate', 'Profit factor', 'Max DD'].map(t => h('th', t))),
        [['First 70%', r.split.inSample], ['Last 30%', r.split.outOfSample]].map(([l, s]) => h('tr', h('td', l), h('td', { class: signed(s.returnPct) }, `${fix(s.returnPct)}%`), h('td', s.trades), h('td', fix(s.winRate, 1)), h('td', fix(s.profitFactor)), h('td', `${fix(s.maxDrawdownPct)}%`)))))),
      r.monteCarlo && h('div.stack', h('h3', `Monte Carlo · ${r.monteCarlo.runs.toLocaleString()} resamples of your trades`),
        h('div.grid.g4', stat('Pessimistic return (5%)', `${fix(r.monteCarlo.returnLow)}%`, signed(r.monteCarlo.returnLow)), stat('Median return', `${fix(r.monteCarlo.returnMedian)}%`, signed(r.monteCarlo.returnMedian)), stat('Optimistic return (95%)', `${fix(r.monteCarlo.returnHigh)}%`, signed(r.monteCarlo.returnHigh)), stat('Bad-case drawdown (95%)', `${fix(r.monteCarlo.drawdownHigh)}%`, 'down'), stat('Runs ending in loss', `${fix(r.monteCarlo.lossChance, 1)}%`)),
        h('p.mute.small', 'Assumes trades are independent and resembles only the history tested. Drawdown is measured at trade closes. Not a forecast.')),
      h('div.glass.card.stack', h('div.row.between', h('h3', `Trades${m.trades > r.trades.length ? ` (latest ${r.trades.length})` : ''}`),
        action('Export CSV', async () => download('trades.csv', ['side,entry_time,exit_time,entry,exit,pnl,return_pct,r,reason', ...r.trades.map(t => [t.side, new Date(t.entryTime).toISOString(), new Date(t.exitTime).toISOString(), t.entry, t.exit, t.pnl, t.returnPct, t.r ?? '', t.reason].join(','))].join('\n'), 'text/csv'))),
        h('div.tablewrap', h('table', h('tr', ['Side', 'Entry', 'Price', 'Exit', 'Price', 'P&L', 'R', 'Reason'].map(t => h('th', t))),
          [...r.trades].reverse().map(t => h('tr', h('td', t.side), h('td', when(t.entryTime)), h('td.num', price(t.entry)), h('td', when(t.exitTime)), h('td.num', price(t.exit)), h('td.num', { class: signed(t.pnl) }, fix(t.pnl)), h('td.num', fix(t.r)), h('td', t.reason)))))),
      h('div.note', 'Hypothetical results. Signals fill at the next bar open; if stop and target fall in one bar the stop is assumed first; 100% equity per trade; no leverage, funding, borrow cost or liquidity limits. Past performance does not predict future returns.'));
    equityChart(canvas, r.equity, r.options.capital);
  }, 'primary');
  return h('main.stack', h('h2', `Backtest · ${draft.spec.name}`),
    h('div.glass.card.grid.g4', { style: 'align-items:end' },
      h('label', 'Symbol', select(form.symbol, c.symbols, v => form.symbol = v)),
      h('label', 'Timeframe', select(form.interval, user.plan.intervals, v => form.interval = v)),
      h('label', `Bars (max ${user.plan.bars.toLocaleString()})`, h('input', { type: 'number', min: 200, max: user.plan.bars, value: form.bars, onchange: e => form.bars = e.target.value })),
      input('capital', 'Starting capital'), input('feePct', 'Fee % per fill'), input('slippagePct', 'Slippage % per fill'), run),
    out, optimiser(form));
}

function optimiser(form) {
  const { user, draft } = state, list = tunables(draft.spec);
  if (!user.plan.optimise) return h('div.glass.card.row.between', h('div', h('h3', 'Parameter optimiser'), h('span.mute.small', 'Search settings and check them on unseen data. Pro and Elite.')), h('a.btn.primary', { href: '/pricing' }, 'Upgrade'));
  if (!list.length) return null;
  const range = t => ({ key: t?.key || '', min: t ? (t.int ? Math.max(2, Math.round(t.value / 2)) : +(t.value / 2).toFixed(2)) : '', max: t ? (t.int ? Math.round(t.value * 2) : +(t.value * 2).toFixed(2)) : '', steps: 6 });
  const axes = [range(list[0]), range(list[1])];
  const out = h('div.stack');
  const row = n => {
    const box = h('div.grid.g4');
    const render = () => box.replaceChildren(
      h('label', `Setting ${n + 1}`, select(axes[n].key, [...(n ? [['', 'None']] : []), ...list.map(t => t.key)], v => { Object.assign(axes[n], range(list.find(t => t.key === v))); render(); })),
      ...['min', 'max', 'steps'].map(k => h('label', k === 'steps' ? 'Steps (2–8)' : k, h('input', { type: 'number', step: 'any', value: axes[n][k], disabled: !axes[n].key, onchange: e => axes[n][k] = e.target.value }))));
    render(); return box;
  };
  const pct = v => h('td.num', { class: v >= 0 ? 'up' : 'down' }, `${fix(v)}%`);
  const run = action('Optimise', async () => {
    out.replaceChildren(h('p.mute', 'Searching…'));
    let r;
    try { r = await api('/api/optimise', 'POST', { ...form, spec: draft.spec, ranges: axes.filter(a => a.key) }); } catch (e) { out.replaceChildren(h('div.note', e.message)); throw e; }
    out.replaceChildren(
      h('p.small.mute', `${r.tested} combinations on ${r.bars.toLocaleString()} bars from ${r.source}; ${r.eligible} had enough trades to rank. Ranked on the first 70% only.`),
      r.eligible ? '' : h('div.note', 'No combination produced 10 or more trades, so the order below is not meaningful.'),
      h('div.tablewrap', h('table', h('tr', ['Settings', 'Ranked return', 'Trades', 'Max DD', 'Unseen return', 'Unseen trades', ''].map(t => h('th', t))),
        r.results.map(x => h('tr', h('td.num', Object.entries(x.settings).map(([k, v]) => `${k}=${v}`).join(', ')), pct(x.inSample.returnPct), h('td', x.inSample.trades), h('td', `${fix(x.inSample.maxDrawdownPct)}%`), pct(x.outOfSample.returnPct), h('td', x.outOfSample.trades),
          h('td', action('Use', async () => { setDraft({ spec: x.spec, pine: '' }); go('/app/backtest'); toast('Settings applied. Save in the Studio to keep them.'); })))))),
      h('div.note', 'The best of many tries is usually flattered by luck. Trust it only if the unseen results hold up, and note that choosing by unseen results makes them no longer unseen.'));
  }, 'primary');
  return h('div.glass.card.stack', h('h3', 'Parameter optimiser'), row(0), row(1), h('div.row', run), out);
}
