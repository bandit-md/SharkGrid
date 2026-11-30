import { h, api, action, money, toast } from '../ui.js';
import { state, setUser, setDraft } from '../state.js';
import { go } from '../app.js';

const FEATURES = [
  ['Plain English → indicator', 'Describe entries, exits and risk. Get a structured strategy you can inspect, edit, chart and test. Anything not understood is flagged.'],
  ['Pine Script studio', 'Export Pine v6 strategies and indicators, edit them, run static checks and get AI-assisted debugging.'],
  ['Real exchange data', 'Candles come from Binance, with Coinbase as fallback. If no feed responds you see an error, never invented prices.'],
  ['Honest backtests', 'Next-bar fills, fees, slippage, stop-first assumption and an in-sample / out-of-sample split.'],
  ['Optimiser and scanner', 'Search settings on one slice of history, check them on unseen data, then scan markets for fresh signals.'],
  ['Signals and multi-timeframe', 'Entry and exit markers on closed bars, with trend read-outs across 15m, 1h, 4h and 1d.'],
  ['Chart assistant', 'Trend, momentum, volatility, candle shapes and support/resistance, explained with ideas to test next.'],
];

export function plans(compact) {
  const { config: c, user } = state;
  let yearly = false;
  const box = h('div.stack');
  const render = () => box.replaceChildren(
    h('div.row', { style: 'justify-content:center' }, [false, true].map(v => h('button.btn', { class: yearly === v ? 'on' : '', type: 'button', onclick: () => { yearly = v; render(); } }, v ? 'Yearly · 2 months free' : 'Monthly'))),
    h('div.grid.g3', Object.entries(c.plans).map(([key, p]) => {
      const item = `${key}_${yearly ? 'year' : 'month'}`, current = user?.plan.key === key;
      return h('div.glass.card.price', { class: key === 'pro' ? 'hot' : '' },
        h('div.row.between', h('h3', p.name), current ? h('span.tag.up', 'Your plan') : key === 'pro' && h('span.tag', 'Recommended')),
        h('div', h('b', money(yearly ? p.year : p.month, c.currency)), h('span.mute', key === 'free' ? ' forever' : yearly ? ' / year' : ' / month')),
        h('ul', [`${p.credits.toLocaleString()} AI credits each month`, `${p.saved} saved strategies`, `Backtests up to ${p.bars.toLocaleString()} bars`, `Timeframes: ${p.intervals.join(', ')}`, p.export ? 'Pine Script export' : 'Free rule-based generator', `Market scanner: ${p.scan} pairs`, p.optimise ? 'Parameter optimiser' : 'Multi-timeframe trend view'].map(t => h('li', t))),
        key === 'free' ? h('a.btn', { href: user ? '/app' : '/register' }, user ? 'Open terminal' : 'Start free')
          : !user ? h('a.btn.primary', { href: '/register' }, `Choose ${p.name}`)
          : action(!c.billing ? 'Billing not yet enabled' : user.plan.key !== 'free' ? 'Manage in billing portal' : `Upgrade to ${p.name}`, async () => { location.href = (await api('/api/billing/checkout', 'POST', { item })).url; }, 'primary'));
    })),
    !compact && h('div.grid.g2', Object.entries(c.packs).map(([key, k]) => h('div.glass.card.row.between',
      h('div', h('h3', `${k.credits} premium AI credits`), h('span.mute.small', 'One-off purchase. Does not expire monthly.')),
      user ? action(money(k.amount, c.currency), async () => { location.href = (await api('/api/billing/checkout', 'POST', { item: key })).url; }) : h('a.btn', { href: '/register' }, money(k.amount, c.currency))))),
    h('p.mute.small', { style: 'text-align:center' }, `AI model actions cost credits: generate ${c.costs.generate}, chat ${c.costs.chat}, debug ${c.costs.debug}. Subscriptions renew until cancelled; cancel any time in the billing portal.`));
  render();
  return box;
}

export function landing() {
  const idea = h('textarea', { 'aria-label': 'Your trading idea', value: 'Buy when EMA 9 crosses above EMA 21 and RSI is below 70. Sell when EMA 9 crosses below EMA 21. 2 ATR stop, 3R target.' });
  return h('main',
    h('section.hero', h('span.tag.up', 'AI-assisted trading research'),
      h('h1', 'Turn a trading idea into ', h('span.grad', 'tested, exportable code.')),
      h('p', 'SharkGrid builds indicators from plain English, runs them on real market data and shows you where they break, before you risk anything.'),
      h('div.glass.card.demo.stack', idea,
        h('div.row.between', h('span.mute.small', 'No card needed on Free.'), h('button.btn.primary', { type: 'button', onclick: () => { setDraft({ id: null, rev: null, idea: idea.value, spec: null, pine: '', name: '' }); go(state.user ? '/app/studio' : '/register'); } }, 'Build this strategy →')))),
    h('section.section', h('h2', 'One workflow, from hunch to evidence'), h('div.grid.g3', FEATURES.map(([t, d]) => h('div.glass.card.feature', h('h3', t), h('p', d))))),
    h('section.section', h('h2', { style: 'text-align:center' }, 'Straightforward plans'), plans(true)),
    h('div.note', 'Trading involves substantial risk of loss. SharkGrid is a research tool: it does not give financial advice, execute trades or promise returns. Backtested results are hypothetical and do not predict future performance.'));
}
export const pricing = () => h('main.stack', h('h2', { style: 'text-align:center' }, 'Pricing'), plans(false));

export function authView(mode) {
  const reg = mode === 'register';
  const email = h('input', { type: 'email', autocomplete: 'email', required: true });
  const pw = h('input', { type: 'password', autocomplete: reg ? 'new-password' : 'current-password', required: true, minLength: reg ? 10 : 1 });
  const ack = h('input', { type: 'checkbox' });
  const btn = h('button.btn.primary', { type: 'submit' }, reg ? 'Create account' : 'Sign in');
  return h('main', h('form.glass.card.auth.stack', { onsubmit: async e => {
    e.preventDefault(); btn.disabled = true;
    try { setUser((await api(`/api/auth/${mode}`, 'POST', { email: email.value, password: pw.value, acceptRisk: ack.checked })).user); go(state.draft.idea && !state.draft.spec ? '/app/studio' : '/app'); }
    catch (err) { toast(err.message, true); btn.disabled = false; }
  } },
    h('h2', reg ? 'Create your account' : 'Welcome back'),
    h('label', 'Email', email), h('label', reg ? 'Password (10+ characters)' : 'Password', pw),
    reg && h('div.small', ack, 'I understand trading carries a risk of loss and have read the ', h('a.grad', { href: '/risk', target: '_blank' }, 'risk disclosure'), ', ', h('a.grad', { href: '/terms', target: '_blank' }, 'terms'), ' and ', h('a.grad', { href: '/privacy', target: '_blank' }, 'privacy notice'), '.'),
    btn, h('a.mute.small', { href: reg ? '/login' : '/register' }, reg ? 'Already have an account? Sign in' : 'New here? Create an account')));
}

const LEGAL = {
  risk: ['Risk disclosure', [
    'Trading cryptoassets and other instruments involves a high risk of losing some or all of your money. Leveraged products can lose more, faster.',
    'SharkGrid provides software for research and education. Nothing it displays or generates, including AI output, signals and trend labels, is financial, investment, tax or legal advice, or a recommendation to buy or sell.',
    'Backtests are hypothetical. They use historical data and simplified assumptions about fills, fees, slippage and liquidity, and can be overfitted. Past performance does not predict future results.',
    'Market data comes from third-party exchanges and may be delayed, incomplete or wrong. AI output can be inaccurate. Review all code before using it.',
    'Cryptoassets are largely unregulated in the UK and you are unlikely to be protected if something goes wrong. Only risk money you can afford to lose.']],
  terms: ['Terms of use (draft)', [
    'This is a template the operator must complete and have reviewed before accepting payments: legal entity name, address, governing law, refund and cancellation rights.',
    'You may use SharkGrid for your own research. Do not attack, scrape, resell or share access to the service.',
    'Subscriptions renew automatically until cancelled in the billing portal. Plan limits and AI credits apply. Monthly credits reset each calendar month.',
    'The service is provided without a guarantee of availability, accuracy or profitability, to the extent the law allows.']],
  privacy: ['Privacy notice (draft)', [
    'The operator must add its identity, contact address, lawful bases and retention periods before launch.',
    'Stored: your email, a salted password hash, preferences, saved strategies, subscription status, AI usage counts and product events. Visit counts use a daily hash; IP addresses are not stored in the database.',
    'Processors: Stripe handles payments. When you use AI model features, your text, strategy and market snapshot are sent to Anthropic. TradingView receives your request if you open its chart tab.',
    'A strictly necessary session cookie keeps you signed in, and an unsaved draft is kept in your browser. You can delete your account on the Account page.']],
};
export const legal = key => h('main', h('div.glass.card.stack', { style: 'max-width:760px;margin:auto' }, h('h2', LEGAL[key][0]), LEGAL[key][1].map(p => h('p', p))));
