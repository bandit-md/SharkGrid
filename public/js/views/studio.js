import { h, api, action, select, download, toast } from '../ui.js';
import { state, setDraft, blank } from '../state.js';
import { go } from '../app.js';
import { validate, describe, CATALOG } from '/shared/strategy.js';

export async function save(asCopy) {
  const d = state.draft;
  if (!d.spec && !d.pine) throw new Error('Generate or write something first.');
  const body = { name: d.name || d.spec?.name, idea: d.idea, spec: d.spec, pine: d.pine, rev: d.rev };
  const { strategy } = d.id && !asCopy ? await api(`/api/strategies/${d.id}`, 'PUT', body) : await api('/api/strategies', 'POST', body);
  setDraft({ id: strategy.id, rev: strategy.rev, name: strategy.name });
  toast('Saved to your library.');
}

const TEMPLATES = [
  ['Trend cross', 'Buy when EMA 20 crosses above EMA 50. Sell when EMA 20 crosses below EMA 50. 2 ATR stop.'],
  ['Breakout', 'Buy when price closes above the 20 bar high with volume above average. 2 ATR stop, 3R target.'],
  ['Mean reversion', 'Buy when RSI is below 30 and price touches the lower bollinger band. Sell when RSI rises above 55. Stop loss 3%.'],
  ['Long / short', 'Buy when supertrend turns bullish. Close long when supertrend turns bearish. Short when supertrend turns bearish. Close short when supertrend turns bullish.'],
];

export function studio() {
  const { config: c } = state;
  const d = () => state.draft;
  const out = h('div.stack'), code = h('textarea.code', { spellcheck: false, 'aria-label': 'Pine Script editor', value: d().pine, oninput: () => setDraft({ pine: code.value }) });
  const issues = h('div.stack'), problem = h('input', { placeholder: 'Paste the TradingView error message (optional)', 'aria-label': 'Compiler error' });
  const idea = h('textarea', { value: d().idea, maxLength: 2000, rows: 5, placeholder: 'e.g. Buy when price closes above the 20 bar high with volume above average. Stop 2%, target 6%.', oninput: () => setDraft({ idea: idea.value }) });

  const apply = (r) => { setDraft({ spec: r.spec, pine: r.pine, name: r.spec.name }); code.value = r.pine; show(r); };
  const generate = async (mode, refine) => {
    const r = await api('/api/generate', 'POST', { idea: idea.value, mode, current: refine ? d().spec : undefined });
    if (r.credits) state.user.credits = r.credits;
    // A fresh idea becomes a new library entry instead of overwriting the open one.
    if (!refine) setDraft({ id: null, rev: null });
    apply(r);
  };
  const pine = kind => async () => { const r = await api('/api/pine', 'POST', { spec: d().spec, kind }); code.value = r.pine; setDraft({ pine: r.pine }); };
  const check = async () => {
    const r = await api('/api/pine/lint', 'POST', { code: code.value }); renderIssues(r.issues);
  };
  const renderIssues = list => issues.replaceChildren(...(list.length ? list.map(i => h('div.note', `Line ${i.line} · ${i.severity}: ${i.message}`)) : [h('span.tag.up', 'No common problems found')]), h('span.mute.small', 'Static checks only. TradingView’s compiler has the final word.'));

  // Editable rules: change parameters in place, or edit the full JSON.
  function show(r) {
    const spec = d().spec;
    if (!spec) return out.replaceChildren(h('p.mute', 'Your strategy will appear here.'));
    const update = next => { try { const clean = validate(next); setDraft({ spec: clean, name: clean.name }); show(); toast('Strategy updated. Regenerate Pine to match.'); } catch (e) { toast(e.message, true); show(); } };
    const params = spec.indicators.map(i => h('div.row.end', h('span.tag', i.id), Object.entries(CATALOG[i.type].params).filter(([, rule]) => !rule.source).map(([k]) =>
      h('label', { style: 'width:96px' }, k, h('input', { type: 'number', step: 'any', value: i.params[k], onchange: e => { const n = structuredClone(spec); n.indicators.find(x => x.id === i.id).params[k] = Number(e.target.value); update(n); } })))));
    const risk = [['stopPct', 'Stop %'], ['targetPct', 'Target %'], ['stopAtr', 'ATR stop ×'], ['rewardRisk', 'Reward : risk']].map(([k, l]) =>
      h('label', { style: 'width:110px' }, l, h('input', { type: 'number', step: 'any', min: 0, value: spec.risk[k] ?? '', onchange: e => update({ ...spec, risk: { ...spec.risk, [k]: e.target.value === '' ? null : Number(e.target.value) } }) })));
    const json = h('textarea.code', { value: JSON.stringify(spec, null, 2), style: 'min-height:260px' });
    out.replaceChildren(
      h('div.row.between', h('h3', spec.name), h('span.tag', r?.engine === 'ai' ? 'AI generated' : spec.direction)),
      r?.unread?.length ? h('div.note', h('b', 'Not included — please check: '), r.unread.join(' · ')) : '',
      r?.explanation ? h('p.small.mute', r.explanation) : '',
      h('table', [['Long entry', spec.long.entry], ['Long exit', spec.long.exit], ['Short entry', spec.short.entry], ['Short exit', spec.short.exit]].filter(x => x[1]).map(([l, v]) => h('tr', h('th', l), h('td', { style: 'white-space:normal' }, describe(v))))),
      ...params, h('div.row.end', risk),
      h('details', h('summary.mute.small', 'Advanced: edit rules as JSON'), h('div.stack', json, action('Apply JSON', async () => update(JSON.parse(json.value))))),
      h('div.row', action('Save', () => save(), 'primary'), d().id && action('Save as copy', () => save(true)), h('a.btn', { href: '/app/backtest' }, 'Backtest →'), h('a.btn', { href: '/app' }, 'View on chart →')));
  }
  show();

  return h('main.stack',
    h('div.row.between', h('h2', 'Indicator studio'), h('div.row', h('span.tag', `${state.user.credits.total} AI credits`), action('New', async () => { setDraft(blank()); go('/app/studio'); }))),
    h('div.grid.g2',
      h('div.glass.card.stack', h('label', 'Describe your idea', idea),
        h('div.row', h('span.mute.small', 'Templates:'), TEMPLATES.map(([name, text]) => h('button.btn', { type: 'button', onclick: () => { idea.value = text; setDraft({ idea: text }); } }, name))),
        h('div.row', action('Generate · free rules engine', () => generate('rules'), 'primary'),
          c.ai ? [action(`Generate with AI · ${c.costs.generate}`, () => generate('ai')), action(`Apply as change · ${c.costs.generate}`, () => { if (!d().spec) throw new Error('Generate a strategy first.'); return generate('ai', true); })] : h('span.mute.small', 'AI model generation is not enabled on this server.')),
        h('p.mute.small', 'The rules engine understands EMA/SMA, RSI, MACD, Bollinger, Supertrend, Stochastic, ADX, VWAP, volume, N-bar breakouts, and %/ATR/R risk settings.')),
      h('div.glass.card.stack', out)),
    h('div.glass.card.stack',
      h('div.row.between', h('h3', 'Pine Script v6'),
        h('div.row', state.user.plan.export ? [action('Build strategy', pine('strategy')), action('Build indicator', pine('indicator'))] : h('a.btn.primary', { href: '/pricing' }, 'Upgrade for Pine export'),
          action('Check', check),
          action('Copy', async () => { await navigator.clipboard.writeText(code.value); toast('Copied.'); }),
          action('Download', async () => { if (!code.value) throw new Error('The editor is empty.'); download(`${(d().name || 'sharkgrid').replace(/\W+/g, '_')}.pine`, code.value); }))),
      code, issues,
      c.ai && h('div.row', h('div', { style: 'flex:1;min-width:220px' }, problem), action(`AI debug · ${c.costs.debug}`, async () => {
        const r = await api('/api/pine/debug', 'POST', { code: code.value, problem: problem.value });
        state.user.credits = r.credits;
        if (!confirm(`Replace editor contents with the AI fix?\n\n${r.explanation.slice(0, 600)}`)) return;
        code.value = r.code; setDraft({ pine: r.code }); renderIssues(r.issues);
      }))));
}
