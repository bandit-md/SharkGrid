// Grid search over up to two settings. Ranking uses ONLY the first 70% of history; the last
// 30% is reported afterwards so overfitting is visible.
import { validate, CATALOG, StrategyError } from './strategy.js';
import { backtest } from './backtest.js';

export const MAX_STEPS = 8, MIN_TRADES = 10;
const RISK = ['stopPct', 'targetPct', 'stopAtr', 'rewardRisk'];

export function tunables(spec) {
  const out = [];
  for (const i of spec.indicators) for (const [k, rule] of Object.entries(CATALOG[i.type].params)) if (!rule.source) out.push({ key: `${i.id}.${k}`, value: i.params[k], int: Boolean(rule.int) });
  for (const k of RISK) if (spec.risk[k]) out.push({ key: `risk.${k}`, value: spec.risk[k], int: false });
  return out;
}

function values({ min, max, steps }, int) {
  const n = Math.min(MAX_STEPS, Math.max(2, Math.floor(Number(steps)) || 5));
  const a = Number(min), b = Number(max);
  if (!(a > 0) || !(b > a)) throw new StrategyError('Each range needs 0 < min < max.');
  return [...new Set(Array.from({ length: n }, (_, i) => { const v = a + (b - a) * i / (n - 1); return int ? Math.round(v) : Math.round(v * 100) / 100; }))];
}

export function optimise(spec, candles, ranges, opts = {}) {
  if (!Array.isArray(ranges) || ranges.length < 1 || ranges.length > 2) throw new StrategyError('Choose one or two settings to optimise.');
  const known = new Map(tunables(spec).map(t => [t.key, t]));
  const axes = ranges.map(r => {
    const t = known.get(r?.key);
    if (!t) throw new StrategyError('Unknown setting.');
    return { key: t.key, values: values(r, t.int) };
  });
  if (axes.length === 2 && axes[0].key === axes[1].key) throw new StrategyError('Choose two different settings.');
  const combos = axes.reduce((acc, ax) => acc.flatMap(c => ax.values.map(v => [...c, [ax.key, v]])), [[]]);
  const cut = Math.floor(candles.length * 0.7);
  const results = combos.map(combo => {
    const next = structuredClone(spec);
    for (const [key, v] of combo) {
      const [id, field] = key.split('.');
      if (id === 'risk') next.risk[field] = v; else next.indicators.find(i => i.id === id).params[field] = v;
    }
    const clean = validate(next);
    const m = backtest(clean, candles, { ...opts, to: cut }).metrics;
    // Return per unit of drawdown; thin samples are ranked last.
    const score = m.trades >= MIN_TRADES ? m.returnPct / Math.max(1, m.maxDrawdownPct) : null;
    return { settings: Object.fromEntries(combo), spec: clean, score, inSample: m };
  }).sort((x, y) => (y.score ?? -Infinity) - (x.score ?? -Infinity));
  const top = results.slice(0, 8).map(r => ({ ...r, outOfSample: backtest(r.spec, candles, { ...opts, from: cut }).metrics }));
  return { tested: combos.length, eligible: results.filter(r => r.score != null).length, results: top };
}
