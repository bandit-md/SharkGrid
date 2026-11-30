// Bar-by-bar backtester.
//  * Signals are read on a closed bar and filled at the NEXT bar's open (no look-ahead).
//  * Stops/targets are checked intrabar; if both are inside one bar the STOP is assumed first.
//  * Gaps through a level fill at the open. Fees and slippage apply to every fill.
//  * 100% of equity per trade, no leverage, no funding/borrow costs.
import { evaluate } from './strategy.js';
import { atr } from './indicators.js';

export function backtest(spec, candles, opts = {}) {
  const capital = opts.capital ?? 10000;
  const fee = (opts.feePct ?? 0.1) / 100, slip = (opts.slippagePct ?? 0.05) / 100;
  // from/to limit the TRADED window; indicators still warm up on all earlier bars.
  const from = opts.from ?? 0, to = opts.to ?? candles.length;
  if (to < candles.length) candles = candles.slice(0, to);
  const sig = evaluate(spec, candles);
  const a = atr(candles, spec.risk.atrLength);
  const trades = [], equity = [];
  let cash = capital, pos = null, barsIn = 0;

  const close = (i, raw, reason) => {
    const px = raw * (1 - pos.side * slip);
    const gross = pos.side * (px - pos.entry) * pos.qty;
    const exitFee = px * pos.qty * fee;
    const pnl = gross - exitFee - pos.fee;
    cash += gross - exitFee;
    trades.push({
      side: pos.side === 1 ? 'long' : 'short', entryTime: pos.time, exitTime: candles[i].time,
      entry: pos.entry, exit: px, pnl, returnPct: pnl / pos.startEquity * 100,
      r: pos.riskCash ? pnl / pos.riskCash : null, bars: i - pos.index, reason,
    });
    pos = null;
  };

  const open = (i, side) => {
    if (cash <= 0) return;
    const entry = candles[i].open * (1 + side * slip);
    const qty = cash / (entry * (1 + fee));
    const entryFee = entry * qty * fee;
    const { stopPct, targetPct, stopAtr, rewardRisk } = spec.risk;
    // ATR is taken from the signal bar, which is the last information available at entry.
    const dist = stopAtr && a[i - 1] != null ? a[i - 1] * stopAtr : stopPct ? entry * stopPct / 100 : null;
    const reward = dist && rewardRisk ? dist * rewardRisk : targetPct ? entry * targetPct / 100 : null;
    pos = {
      side, entry, qty, fee: entryFee, time: candles[i].time, index: i, startEquity: cash,
      stop: dist ? entry - side * dist : null, target: reward ? entry + side * reward : null,
      riskCash: dist ? dist * qty : null,
    };
    cash -= entryFee;
  };

  for (let i = from; i < candles.length; i++) {
    const k = candles[i], p = i - 1;
    if (i > from) {
      if (pos) {
        const exit = pos.side === 1 ? sig.longExit[p] || sig.shortEntry[p] : sig.shortExit[p] || sig.longEntry[p];
        if (exit) close(i, k.open, 'signal');
      }
      if (!pos) {
        const l = sig.longEntry[p], s = sig.shortEntry[p];
        if (l !== s) open(i, l ? 1 : -1);
      }
    }
    if (pos) {
      barsIn++;
      const { side, stop, target } = pos;
      const hitStop = stop != null && (side === 1 ? k.low <= stop : k.high >= stop);
      const hitTarget = target != null && (side === 1 ? k.high >= target : k.low <= target);
      if (hitStop) close(i, side === 1 ? Math.min(k.open, stop) : Math.max(k.open, stop), 'stop');
      else if (hitTarget) close(i, side === 1 ? Math.max(k.open, target) : Math.min(k.open, target), 'target');
    }
    if (pos && i === candles.length - 1) close(i, k.close, 'end of data');
    const open$ = pos ? pos.side * (k.close - pos.entry) * pos.qty : 0;
    equity.push({ time: k.time, value: cash + open$ });
  }
  return { metrics: metrics(trades, equity, candles.slice(from), capital, barsIn), trades, equity };
}

export function metrics(trades, equity, candles, capital, barsIn) {
  const wins = trades.filter(t => t.pnl > 0), losses = trades.filter(t => t.pnl <= 0);
  const sum = a => a.reduce((s, t) => s + t.pnl, 0);
  const avg = a => a.length ? sum(a) / a.length : 0;
  const grossWin = sum(wins), grossLoss = -sum(losses);
  let peak = capital, maxDd = 0, ddStart = 0, longestDd = 0;
  const rets = [];
  equity.forEach((e, i) => {
    if (e.value >= peak) { peak = e.value; ddStart = i; }
    else { maxDd = Math.max(maxDd, (peak - e.value) / peak * 100); longestDd = Math.max(longestDd, i - ddStart); }
    const prev = i ? equity[i - 1].value : capital;
    rets.push(prev > 0 ? e.value / prev - 1 : 0);
  });
  const mean = rets.reduce((s, v) => s + v, 0) / (rets.length || 1);
  const sd = Math.sqrt(rets.reduce((s, v) => s + (v - mean) ** 2, 0) / (rets.length || 1));
  const barMs = candles.length > 1 ? (candles.at(-1).time - candles[0].time) / (candles.length - 1) : 0;
  const final = equity.length ? equity.at(-1).value : capital;
  const rs = trades.filter(t => t.r != null).map(t => t.r);
  return {
    bars: candles.length, trades: trades.length, wins: wins.length, losses: losses.length,
    winRate: trades.length ? wins.length / trades.length * 100 : null,
    netProfit: final - capital, returnPct: (final / capital - 1) * 100,
    buyHoldPct: candles.length ? (candles.at(-1).close / candles[0].open - 1) * 100 : 0,
    profitFactor: grossLoss ? grossWin / grossLoss : null,
    maxDrawdownPct: maxDd, longestDrawdownBars: longestDd,
    avgWin: avg(wins), avgLoss: avg(losses),
    payoffRatio: wins.length && losses.length && avg(losses) ? avg(wins) / -avg(losses) : null,
    expectancy: avg(trades), avgR: rs.length ? rs.reduce((s, v) => s + v, 0) / rs.length : null,
    sharpe: sd && barMs ? mean / sd * Math.sqrt(31557600000 / barMs) : null,
    exposurePct: candles.length ? barsIn / candles.length * 100 : 0,
    avgBarsHeld: trades.length ? trades.reduce((s, t) => s + t.bars, 0) / trades.length : 0,
  };
}

// Runs the strategy separately on the first 70% and last 30% of history.
export function splitTest(spec, candles, opts) {
  const cut = Math.floor(candles.length * 0.7);
  return {
    inSample: backtest(spec, candles, { ...opts, to: cut }).metrics,
    outOfSample: backtest(spec, candles, { ...opts, from: cut }).metrics,
  };
}

export function warnings(m, split) {
  const w = [];
  if (m.trades < 30) w.push(`Only ${m.trades} trades: too few to draw statistical conclusions.`);
  if (m.returnPct < m.buyHoldPct) w.push('Underperformed simply buying and holding over this period.');
  if (m.maxDrawdownPct > 30) w.push(`Peak-to-trough loss reached ${m.maxDrawdownPct.toFixed(1)}%.`);
  if (split && split.inSample.returnPct > 0 && split.outOfSample.returnPct <= 0) w.push('Profitable in the first 70% of data but not in the last 30%: possible overfitting or regime change.');
  return w;
}

// Resamples the trade returns with replacement to show how much of a result could be order
// and luck. Assumes trades are independent and measures drawdown only at trade closes.
export function monteCarlo(trades, runs = 1000) {
  if (trades.length < 10) return null;
  let seed = 12345;
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  const finals = [], drawdowns = [];
  for (let r = 0; r < runs; r++) {
    let equity = 1, peak = 1, dd = 0;
    for (let i = 0; i < trades.length; i++) {
      equity *= Math.max(0, 1 + trades[Math.floor(random() * trades.length)].returnPct / 100);
      peak = Math.max(peak, equity); dd = Math.max(dd, 1 - equity / peak);
    }
    finals.push((equity - 1) * 100); drawdowns.push(dd * 100);
  }
  const q = (list, p) => list.sort((a, b) => a - b)[Math.floor(p * (list.length - 1))];
  return { runs, returnLow: q(finals, 0.05), returnMedian: q(finals, 0.5), returnHigh: q(finals, 0.95), drawdownHigh: q(drawdowns, 0.95), lossChance: finals.filter(v => v < 0).length / runs * 100 };
}
