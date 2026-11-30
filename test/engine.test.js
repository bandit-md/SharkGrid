import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as I from '../shared/indicators.js';
import { validate, evaluate } from '../shared/strategy.js';
import { backtest } from '../shared/backtest.js';
import { parseIdea } from '../shared/parser.js';
import { toPine, lintPine } from '../shared/pine.js';
import { analyse, explain } from '../shared/analysis.js';
import { fakeCandles } from './fixtures.js';
import { splitTest, monteCarlo } from '../shared/backtest.js';
import { optimise } from '../shared/optimise.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
const bar = (o, h, l, c, i) => ({ time: i * 3600_000, open: o, high: h, low: l, close: c, volume: 1 });

test('moving averages and RSI match hand calculations', () => {
  assert.deepEqual(I.sma([1, 2, 3, 4], 3), [null, null, 2, 3]);
  assert.deepEqual(I.ema([2, 4, 8], 3), [2, 3, 5.5]);
  near(I.rma([1, 2, 3, 6], 3).at(-1), 10 / 3);
  assert.equal(I.rsi([1, 2, 3, 4, 5], 3).at(-1), 100);
  assert.equal(I.rsi([5, 4, 3, 2, 1], 3).at(-1), 0);
  near(I.stdev([2, 4, 4, 4, 5, 5, 7, 9], 8).at(-1), 2);
});

test('indicators never look ahead', () => {
  const c = fakeCandles(300);
  const spec = validate({ indicators: ['ema', 'rsi', 'macd', 'bb', 'atr', 'stoch', 'supertrend', 'donchian', 'vwap', 'volsma', 'adx', 'sma'].map(t => ({ id: `x_${t}`, type: t })), long: { entry: { op: '>', a: 'close', b: 'x_ema' } } });
  const full = evaluate(spec, c).series, cut = evaluate(spec, c.slice(0, 200)).series;
  for (const k of Object.keys(full)) assert.deepEqual(full[k].slice(0, 200), cut[k], k);
});

const always = (risk = {}) => validate({ direction: 'long', long: { entry: { op: '>', a: 'close', b: 0 } }, risk });

test('fills at next open, with fees', () => {
  const c = [bar(100, 101, 99, 100, 0), bar(110, 121, 109, 120, 1)];
  const r = backtest(always(), c, { feePct: 0, slippagePct: 0 });
  assert.equal(r.trades[0].entry, 110);
  near(r.metrics.netProfit, 10000 / 110 * 10);
  const f = backtest(always(), c, { feePct: 1, slippagePct: 0 });
  near(f.metrics.netProfit, f.trades[0].pnl);
  assert.ok(f.metrics.netProfit < r.metrics.netProfit);
});

test('stop is assumed first when a bar hits both, and gaps fill at the open', () => {
  const opts = { feePct: 0, slippagePct: 0 };
  const both = backtest(always({ stopPct: 5, targetPct: 5 }), [bar(100, 100, 100, 100, 0), bar(100, 110, 90, 100, 1)], opts);
  assert.equal(both.trades[0].reason, 'stop'); near(both.trades[0].exit, 95); near(both.trades[0].r, -1);
  const gap = backtest(always({ stopPct: 5 }), [bar(100, 100, 100, 100, 0), bar(100, 101, 99, 100, 1), bar(80, 81, 79, 80, 2)], opts);
  assert.equal(gap.trades[0].exit, 80);
});

test('short trades profit when price falls; equity reconciles with trades', () => {
  const s = validate({ direction: 'short', short: { entry: { op: '>', a: 'close', b: 0 } } });
  assert.ok(backtest(s, [bar(100, 100, 100, 100, 0), bar(100, 100, 80, 80, 1)]).metrics.netProfit > 0);
  const spec = parseIdea('Buy when EMA 5 crosses above EMA 20. Sell when EMA 5 crosses below EMA 20. Short when EMA 5 crosses below EMA 20. 2 ATR stop, 2R target').spec;
  const r = backtest(spec, fakeCandles(1500));
  assert.ok(r.metrics.trades > 5);
  near(Math.round(r.trades.reduce((t, x) => t + x.pnl, 0) * 1e6) / 1e6, Math.round(r.metrics.netProfit * 1e6) / 1e6);
  assert.ok(r.metrics.maxDrawdownPct >= 0 && r.metrics.maxDrawdownPct <= 100);
});

test('parser builds rules and reports what it cannot read', () => {
  const r = parseIdea('Buy when EMA 9 crosses above EMA 21 and RSI is below 70 and the moon is full. Sell when EMA 9 crosses below EMA 21. Stop loss 2%, take profit 4%');
  assert.equal(r.ok, true);
  assert.equal(r.spec.long.entry.all.length, 2);
  assert.equal(r.spec.long.exit.op, 'crossunder');
  assert.equal(r.spec.risk.stopPct, 2); assert.equal(r.spec.risk.targetPct, 4);
  assert.ok(r.unread.some(u => u.includes('moon')));
  const b = parseIdea('Long when supertrend turns bullish, close long when supertrend turns bearish. Short when supertrend turns bearish');
  assert.equal(b.spec.long.exit.op, 'crossunder'); assert.equal(b.spec.short.entry.op, 'crossunder');
  assert.equal(parseIdea('make me rich').ok, false);
  assert.equal(parseIdea('Buy when RSI below 30 and close above 50 EMA or MACD crosses above signal').ok, false);
  assert.equal(parseIdea('Buy when RSI below 30 or close above 50 EMA').spec.long.entry.any.length, 2);
  for (const text of ['Buy when RSI is below 30 and close above 50 EMA', 'Buy when RSI is below 30. Close above 50 EMA']) {
    const p = parseIdea(text).spec;
    assert.equal(p.long.entry.all.length, 2, text); assert.equal(p.long.exit, null, text);
  }
  assert.equal(parseIdea('Buy when RSI is below 30, close when RSI is above 60').spec.long.exit.b, 60);
  assert.ok(parseIdea('Buy when RSI is below 30 and daily close above 50 EMA').unread.length);
  assert.ok(parseIdea('Buy when RSI is not below 30 and close above 50 EMA').unread.length);
});

test('validator rejects injection and unknown input', () => {
  const entry = { op: '>', a: 'close', b: 1 };
  assert.throws(() => validate({ long: { entry: { op: '>', a: 'process.exit', b: 1 } } }));
  assert.throws(() => validate({ indicators: [{ id: 'a\nplot', type: 'ema' }], long: { entry } }));
  assert.throws(() => validate({ indicators: [{ id: 'a', type: '__proto__' }], long: { entry } }));
  assert.throws(() => validate({ indicators: [{ id: 'a', type: 'ema', params: { length: 1e9 } }], long: { entry } }));
  assert.ok(!validate({ name: '")\nstrategy.entry("x', long: { entry } }).name.includes('"'));
});

test('generated Pine passes static checks for every indicator type', () => {
  const types = { sma: 'a', ema: 'b', rsi: 'c', macd: 'd.macd', bb: 'e.upper', atr: 'f', stoch: 'g.k', supertrend: 'h.dir', donchian: 'i.upper', vwap: 'j', volsma: 'k', adx: 'l.adx' };
  const spec = { direction: 'both', indicators: Object.entries(types).map(([type, ref]) => ({ id: ref.split('.')[0], type })),
    long: { entry: { any: Object.values(types).map(b => ({ op: 'crossover', a: 'close', b })) } }, short: { entry: { op: '<', a: 'close', b: 'a' } }, risk: { stopAtr: 2, rewardRisk: 3 } };
  for (const kind of ['strategy', 'indicator']) {
    const code = toPine(spec, kind);
    assert.deepEqual(lintPine(code), [], code);
    assert.match(code, /^\/\/@version=6/);
  }
});

test('linter finds common errors', () => {
  const messages = lintPine('study("x")\na = sma(close, 5\n').map(i => i.message).join('|');
  assert.match(messages, /version/); assert.match(messages, /outdated/); assert.match(messages, /Unclosed/);
});

test('analysis produces a readable summary', () => {
  assert.match(explain(analyse(fakeCandles(400)), 'BTCUSDT', '1h'), /Trend:/);
});

test('parser refuses qualifiers it cannot express', () => {
  for (const q of ['price is 5% above the 50 EMA', 'RSI is below 30 for 3 candles', 'EMA 9 is above EMA 21 after a pullback', 'RSI crosses above 30 on BTC'])
    assert.equal(parseIdea(`Buy when ${q}`).ok, false, q);
});

test('reward:risk without a stop is rejected, not ignored', () => {
  assert.equal(parseIdea('Buy when RSI below 30. 3R target').ok, false);
});

test('Pine percent stops are measured from the fill price', () => {
  const code = toPine({ long: { entry: { op: '>', a: 'close', b: 1 } }, risk: { stopPct: 2, rewardRisk: 2 } });
  assert.match(code, /stop=strategy.position_avg_price - strategy.position_avg_price \* 0.02/);
  assert.doesNotMatch(code, /riskDist/);
});

test('out-of-sample period keeps indicator warm-up', () => {
  const c = fakeCandles(900);
  const s = validate({ indicators: [{ id: 'e', type: 'ema', params: { length: 200 } }], long: { entry: { op: '>', a: 'close', b: 'e' }, exit: { op: '<', a: 'close', b: 'e' } } });
  const out = splitTest(s, c).outOfSample;
  assert.equal(out.bars, 270);
  assert.deepEqual(out, backtest(s, c, { from: 630 }).metrics);
});

test('optimiser ranks on in-sample data only', () => {
  const c = fakeCandles(1500), spec = parseIdea('Buy when EMA 5 crosses above EMA 20. Sell when EMA 5 crosses below EMA 20').spec;
  const ranges = [{ key: 'ema_5.length', min: 3, max: 12, steps: 4 }];
  const r = optimise(spec, c, ranges);
  assert.equal(r.tested, 4);
  const changed = c.map((k, i) => i < 1050 ? k : { ...k, open: 50, close: 50, high: 51, low: 49 });
  assert.deepEqual(optimise(spec, changed, ranges).results.map(x => x.settings), r.results.map(x => x.settings));
  assert.throws(() => optimise(spec, c, [{ key: 'risk.__proto__', min: 1, max: 2 }]));
});

test('Monte Carlo is repeatable and needs enough trades', () => {
  const trades = Array.from({ length: 20 }, (_, i) => ({ returnPct: i % 2 ? 3 : -1 }));
  const m = monteCarlo(trades);
  assert.deepEqual(m, monteCarlo(trades));
  assert.ok(m.returnLow <= m.returnMedian && m.returnMedian <= m.returnHigh);
  assert.equal(monteCarlo(trades.slice(0, 5)), null);
});
