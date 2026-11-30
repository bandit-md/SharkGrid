// Rule-based market read-out: trend, momentum, volatility, patterns and levels.
import * as I from './indicators.js';

export function trend(candles) {
  if (candles.length < 60) return { label: 'insufficient data', score: 0 };
  const close = candles.map(k => k.close);
  const fast = I.ema(close, 20), slow = I.ema(close, 50), st = I.supertrend(candles, 10, 3), i = close.length - 1;
  let score = (close[i] > slow[i] ? 1 : -1) + (fast[i] > slow[i] ? 1 : -1) + (slow[i] > slow[i - 10] ? 1 : -1) + (st.dir[i] === 1 ? 1 : -1);
  const strength = I.adx(candles, 14).adx[i];
  const label = score >= 3 ? 'bullish' : score <= -3 ? 'bearish' : 'mixed';
  return { label, score, adx: strength };
}

export function patterns(c) {
  const out = [];
  for (let i = Math.max(1, c.length - 6); i < c.length; i++) {
    const k = c[i], p = c[i - 1], body = Math.abs(k.close - k.open), range = k.high - k.low || 1e-12;
    const upper = k.high - Math.max(k.open, k.close), lower = Math.min(k.open, k.close) - k.low;
    const push = (name, bias) => out.push({ name, bias, time: k.time, barsAgo: c.length - 1 - i });
    if (body / range < 0.1) push('Doji', 'neutral');
    else if (lower > 2 * body && upper < body) push('Hammer shape', 'bullish');
    else if (upper > 2 * body && lower < body) push('Shooting-star shape', 'bearish');
    if (k.close > k.open && p.close < p.open && k.close >= p.open && k.open <= p.close) push('Bullish engulfing', 'bullish');
    if (k.close < k.open && p.close > p.open && k.open >= p.close && k.close <= p.open) push('Bearish engulfing', 'bearish');
  }
  return out;
}

export function levels(c, wing = 5) {
  const pivots = [];
  for (let i = wing; i < c.length - wing; i++) {
    const win = c.slice(i - wing, i + wing + 1);
    if (c[i].high === Math.max(...win.map(k => k.high))) pivots.push(c[i].high);
    if (c[i].low === Math.min(...win.map(k => k.low))) pivots.push(c[i].low);
  }
  const price = c.at(-1).close, tol = (I.atr(c, 14).at(-1) || price * 0.005) * 0.8;
  const clusters = [];
  for (const p of pivots.sort((a, b) => a - b)) {
    const last = clusters.at(-1);
    if (last && p - last.price < tol) { last.price = (last.price * last.touches + p) / (last.touches + 1); last.touches++; }
    else clusters.push({ price: p, touches: 1 });
  }
  return {
    support: clusters.filter(l => l.price < price).slice(-3).reverse(),
    resistance: clusters.filter(l => l.price > price).slice(0, 3),
  };
}

// Pass CLOSED candles only so patterns and signals do not change after the fact.
export function analyse(c) {
  const close = c.map(k => k.close), i = c.length - 1;
  const rsi = I.rsi(close, 14)[i], m = I.macd(close, 12, 26, 9), atr = I.atr(c, 14);
  const atrPct = atr[i] / close[i] * 100;
  const recent = atr.slice(-100).filter(x => x != null);
  const rank = recent.filter(x => x <= atr[i]).length / (recent.length || 1) * 100;
  return {
    price: close[i], asOf: c[i].time, trend: trend(c), rsi, macdHist: m.hist[i], macdRising: m.hist[i] > m.hist[i - 1],
    atr: atr[i], atrPct, volatilityRank: rank,
    volumeRatio: c[i].volume / (I.sma(c.map(k => k.volume), 20)[i] || 1),
    patterns: patterns(c), levels: levels(c.slice(-300)),
  };
}

const px = n => n >= 100 ? n.toFixed(2) : n.toPrecision(5);
export function explain(a, symbol, interval) {
  const lines = [`**${symbol} · ${interval}** — last closed price ${px(a.price)}.`];
  lines.push(`**Trend:** ${a.trend.label} (score ${a.trend.score} of ±4)${a.trend.adx != null ? `, ADX ${a.trend.adx.toFixed(0)} (${a.trend.adx > 25 ? 'directional' : 'weak / ranging'})` : ''}.`);
  lines.push(`**Momentum:** RSI ${a.rsi.toFixed(1)}${a.rsi > 70 ? ' (overbought zone)' : a.rsi < 30 ? ' (oversold zone)' : ''}; MACD histogram ${a.macdHist > 0 ? 'positive' : 'negative'} and ${a.macdRising ? 'rising' : 'falling'}.`);
  lines.push(`**Volatility:** ATR ${a.atrPct.toFixed(2)}% of price, higher than ${a.volatilityRank.toFixed(0)}% of recent bars. Volume ${a.volumeRatio.toFixed(1)}× its 20-bar average.`);
  const lv = x => x.length ? x.map(l => `${px(l.price)} (${l.touches}×)`).join(', ') : 'none detected';
  lines.push(`**Support:** ${lv(a.levels.support)}`, `**Resistance:** ${lv(a.levels.resistance)}`);
  lines.push(`**Candle patterns (last 6 closed bars):** ${a.patterns.length ? a.patterns.map(p => `${p.name} ${p.barsAgo} bar(s) ago`).join('; ') : 'none'}.`);
  const ideas = [];
  if (a.trend.adx != null && a.trend.adx < 20) ideas.push('trend-following rules tend to whipsaw here; consider an "ADX above 20" filter');
  if (a.volatilityRank > 75) ideas.push('volatility is elevated; ATR-based stops adapt better than fixed %');
  if (a.volumeRatio < 0.7) ideas.push('volume is thin; a volume-above-average filter may reduce weak breakouts');
  if (!ideas.length) ideas.push('test any rule change on out-of-sample data before trusting it');
  lines.push(`**Indicator ideas:** ${ideas.join('; ')}.`);
  lines.push('Descriptive analysis of past data. Not financial advice or a forecast.');
  return lines.join('\n');
}
