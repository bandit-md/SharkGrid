import { h, api, action, select, price, fix, when, rich, toast } from '../ui.js';
import { state } from '../state.js';
import { createChart } from '../chart.js';
import { validate, evaluate, CATALOG } from '/shared/strategy.js';
import { levels } from '/shared/analysis.js';

const ind = (id, type, params) => ({ id, type, params });
const cross = (a, b) => ({ long: { entry: { op: 'crossover', a, b }, exit: { op: 'crossunder', a, b } } });
const PRESETS = {
  ema: { name: 'EMA 20/50 cross', indicators: [ind('ema_20', 'ema', { length: 20 }), ind('ema_50', 'ema', { length: 50 })], ...cross('ema_20', 'ema_50') },
  st: { name: 'Supertrend', indicators: [ind('st', 'supertrend', {})], direction: 'both', long: { entry: { op: 'crossover', a: 'st.dir', b: 0 } }, short: { entry: { op: 'crossunder', a: 'st.dir', b: 0 } } },
  rsi: { name: 'RSI reversion', indicators: [ind('rsi', 'rsi', {})], long: { entry: { op: 'crossover', a: 'rsi', b: 30 }, exit: { op: '>', a: 'rsi', b: 60 } } },
  macd: { name: 'MACD cross', indicators: [ind('m', 'macd', {})], ...cross('m.macd', 'm.signal') },
};

export function terminal() {
  const { user, config: c, draft } = state;
  const plan = user?.plan ?? c.plans.free;
  const prefs = user?.prefs || {};
  let symbol = prefs.symbol || 'BTCUSDT', interval = plan.intervals.includes(prefs.interval) ? prefs.interval : '1h';
  let strat = draft.spec ? 'draft' : 'ema', data = null, spec = null, seq = 0, alive = true, view = 'sg', timer;

  const legend = h('div.legend'), box = h('div.chartbox'), tvBox = h('div.chartbox', { hidden: true });
  const status = h('span.tag', 'Connecting'), last = h('b.num', { style: 'font-size:1.5rem' }, '—'), change = h('span.num');
  const mtf = h('div.grid.g4'), feed = h('div.tablewrap'), chat = h('div.chat', { 'aria-live': 'polite' });
  let chart;
  queueMicrotask(() => { chart = createChart(box, legend); load(); });

  function currentSpec() {
    try { return validate(strat === 'draft' ? state.draft.spec : PRESETS[strat]); } catch (e) { toast(e.message, true); return validate(PRESETS.ema); }
  }
  function render() {
    spec = currentSpec();
    const candles = data.candles, sig = evaluate(spec, candles);
    const overlays = [], panes = [];
    let oscillator = null;
    for (const i of spec.indicators) {
      const def = CATALOG[i.type], fields = (i.type === 'supertrend' ? ['line'] : def.fields) || [null];
      if (!def.overlay) { oscillator ??= i.type; if (oscillator !== i.type) continue; }
      for (const f of fields) (def.overlay ? overlays : panes).push({ name: f ? `${i.id}.${f}` : i.id, data: sig.series[f ? `${i.id}.${f}` : i.id] });
    }
    // Signals only from closed bars, so a marker never disappears afterwards.
    const closed = data.lastClosed ? candles.length : candles.length - 1, markers = [];
    for (let k = 0; k < closed; k++) for (const type of ['longEntry', 'longExit', 'shortEntry', 'shortExit']) if (sig[type][k]) markers.push({ time: candles[k].time, price: candles[k].close, type });
    const lv = levels(candles.slice(0, closed).slice(-300));
    chart.set({ candles, overlays, panes, markers, levels: [...lv.support.map(l => ({ ...l, kind: 'support' })), ...lv.resistance.map(l => ({ ...l, kind: 'resistance' }))] });
    const k = candles.at(-1), ref = candles[Math.max(0, candles.length - 2)].close, pct = (k.close / ref - 1) * 100;
    last.textContent = price(k.close); change.textContent = `${pct >= 0 ? '+' : ''}${pct.toFixed(2)}% bar`; change.className = `num ${pct >= 0 ? 'up' : 'down'}`;
    feed.replaceChildren(markers.length ? h('table', h('tr', ['Bar', 'Signal', 'Close'].map(t => h('th', t))), markers.slice(-30).reverse().map(m => h('tr',
      h('td', when(m.time)), h('td', { class: /longEntry|shortExit/.test(m.type) ? 'up' : 'down' }, { longEntry: 'Buy (long entry)', longExit: 'Exit long', shortEntry: 'Sell (short entry)', shortExit: 'Cover short' }[m.type]), h('td.num', price(m.price))))) : h('p.mute.small', 'No signals in the loaded bars.'));
  }
  async function load() {
    const mine = ++seq;
    clearTimeout(timer);
    try {
      const d = await api(`/api/market/candles?symbol=${symbol}&interval=${interval}&limit=500`);
      if (mine !== seq || !alive) return;
      data = d; render();
      status.textContent = d.stale ? `Stale · ${d.source}` : `Live · ${d.source}`; status.className = `tag ${d.stale ? 'warn' : 'up'}`;
    } catch (e) {
      if (mine !== seq || !alive) return;
      status.textContent = data ? 'Feed interrupted: showing last data' : e.message; status.className = 'tag down';
      if (!data) legend.textContent = e.message;
    }
    if (alive) timer = setTimeout(() => document.hidden ? load.later() : load(), 5000);
  }
  load.later = () => { timer = setTimeout(() => document.hidden ? load.later() : load(), 5000); };
  async function loadMtf() {
    const mine = symbol;
    try {
      const { frames } = await api(`/api/market/mtf?symbol=${symbol}`);
      if (mine !== symbol || !alive) return;
      mtf.replaceChildren(...frames.map(f => h('div.glass.card.row.between', h('b', f.interval), h('span.tag', { class: f.label === 'bullish' ? 'up' : f.label === 'bearish' ? 'down' : '' }, f.label))));
    } catch { mtf.replaceChildren(h('span.mute.small', 'Multi-timeframe view unavailable.')); }
  }
  const mtfTimer = setInterval(() => !document.hidden && loadMtf(), 60_000);
  loadMtf();

  const tv = () => {
    const code = { '1m': '1', '5m': '5', '15m': '15', '1h': '60', '4h': '240', '1d': 'D' }[interval];
    tvBox.replaceChildren(h('iframe', { title: 'TradingView chart', src: `https://s.tradingview.com/widgetembed/?symbol=BINANCE%3A${symbol}&interval=${code}&theme=dark&style=1&hide_side_toolbar=0&saveimage=0`, loading: 'lazy' }));
  };
  const switchView = v => { view = v; box.hidden = v !== 'sg'; legend.hidden = v !== 'sg'; tvBox.hidden = v !== 'tv'; if (v === 'tv') tv(); tabs.forEach(t => t.classList.toggle('on', t.dataset.v === v)); };
  const tabs = [['sg', 'SharkGrid chart'], ['tv', 'TradingView']].map(([v, l]) => h('button.btn', { type: 'button', 'data-v': v, class: v === view ? 'on' : '', onclick: () => switchView(v) }, l));
  const changed = () => { data = null; chart.reset(); status.textContent = 'Loading'; status.className = 'tag'; last.textContent = change.textContent = '—'; chat.replaceChildren(); history.length = 0; load(); loadMtf(); if (view === 'tv') tv(); if (user) api('/api/account/prefs', 'PUT', { symbol, interval }).then(r => state.user.prefs = r.prefs).catch(() => {}); };

  const history = [];
  const say = (text, me) => { chat.append(h('div.msg', { class: me ? 'me' : '' }, rich(text))); chat.scrollTop = chat.scrollHeight; };
  const read = action('Read this chart · free', async () => { say((await api('/api/assistant', 'POST', { symbol, interval })).reply); }, 'primary');
  const question = h('input', { placeholder: 'Ask about this chart or your indicator…', 'aria-label': 'Question', maxLength: 2000, onkeydown: e => e.key === 'Enter' && ask.click() });
  const ask = action(`Ask AI · ${c.costs.chat}`, async () => {
    const q = question.value.trim(); if (!q) return;
    say(q, true); history.push({ role: 'user', content: q }); question.value = '';
    try { const r = await api('/api/assistant', 'POST', { mode: 'ai', symbol, interval, messages: history, spec }); history.push({ role: 'assistant', content: r.reply }); state.user.credits = r.credits; say(r.reply); }
    catch (e) { history.pop(); question.value = q; throw e; }
  });

  // Position sizing: how many units lose exactly the chosen risk if the stop is hit.
  const size = h('div.msg', 'Enter your figures.');
  const field = label => h('input', { type: 'number', step: 'any', min: 0, 'aria-label': label, oninput: () => calc() });
  const account = field('Account size'), riskPct = field('Risk percent'), entry = field('Entry price'), stop = field('Stop price');
  const calc = () => {
    const [a, r, e, s] = [account, riskPct, entry, stop].map(x => Number(x.value));
    if (!(a > 0 && r > 0 && r <= 100 && e > 0 && s > 0 && e !== s)) return void (size.textContent = 'Enter your figures.');
    const units = a * r / 100 / Math.abs(e - s), value = units * e;
    size.textContent = `${e > s ? 'Long' : 'Short'}: ${+units.toPrecision(5)} units, position ${fix(value)}, at risk ${fix(a * r / 100)} (before fees and slippage).${value > a ? ` Needs ${fix(value / a, 1)}× leverage, which magnifies losses.` : ''}`;
  };
  const sizer = h('div.glass.card.stack', h('h3', 'Position size calculator'),
    h('div.grid', { style: 'grid-template-columns:1fr 1fr' }, h('label', 'Account', account), h('label', 'Risk %', riskPct), h('label', 'Entry', entry), h('label', 'Stop', stop)),
    action('Use last price', async () => { if (!data) throw new Error('No price loaded yet.'); entry.value = data.candles.at(-1).close; calc(); }), size);

  const el = h('main.stack',
    h('div.glass.card.row.between',
      h('div.row', select(symbol, c.symbols, v => { symbol = v; changed(); }, { style: 'width:auto', 'aria-label': 'Symbol' }), last, change, status),
      h('div.row', plan.intervals.length && c.intervals.map(i => h('button.btn', { type: 'button', class: i === interval ? 'on' : '', title: plan.intervals.includes(i) ? '' : 'Upgrade required', onclick: e => {
        if (!plan.intervals.includes(i)) return toast(`${i} needs a higher plan.`, true);
        interval = i; [...e.target.parentNode.children].forEach(b => b.classList.toggle('on', b === e.target)); changed();
      } }, plan.intervals.includes(i) ? i : `${i} 🔒`)))),
    mtf,
    h('div.split',
      h('div.stack',
        h('div.glass.card.stack', h('div.row.between', h('div.row', tabs),
          select(strat, [...(state.draft.spec ? [['draft', `My strategy: ${state.draft.spec.name}`]] : []), ...Object.entries(PRESETS).map(([k, p]) => [k, p.name])], v => { strat = v; data && render(); }, { style: 'width:auto;max-width:100%', 'aria-label': 'Indicator' })),
          legend, box, tvBox,
          h('p.mute.small', 'Dashed lines: recent support/resistance. TradingView tab is their hosted widget; to run your own script there, export Pine from the Studio and paste it into the Pine Editor.')),
        h('div.glass.card.stack', h('h3', 'Signals on closed bars'), feed)),
      h('div.stack', h('div.glass.card.stack', h('div.row.between', h('h3', 'Chart assistant'), h('span.tag', c.ai ? 'AI available' : 'Rule-based')),
        user ? [read, chat, c.ai ? [question, ask] : h('p.mute.small', 'Conversational AI is not enabled on this server.')] : h('a.btn.primary', { href: '/register' }, 'Create a free account to use'),
        h('p.mute.small', 'Signals and commentary are not financial advice.')), sizer)));
  el.cleanup = () => { alive = false; clearTimeout(timer); clearInterval(mtfTimer); chart?.destroy(); };
  return el;
}
