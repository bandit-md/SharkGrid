// Pure indicator maths. Warm-up values are null. Formulas follow Pine's ta.* definitions
// so that exported scripts and in-app results agree.
export const SOURCES = ['open', 'high', 'low', 'close', 'volume'];

const nulls = n => new Array(n).fill(null);

export function sma(src, len) {
  const out = nulls(src.length);
  let sum = 0, count = 0;
  for (let i = 0; i < src.length; i++) {
    if (src[i] == null) { sum = 0; count = 0; continue; }
    sum += src[i]; count++;
    if (count > len) { sum -= src[i - len]; count = len; }
    if (count === len) out[i] = sum / len;
  }
  return out;
}

function recursive(src, len, alpha, seedWithSma) {
  const out = nulls(src.length);
  const seed = seedWithSma ? sma(src, len) : null;
  let prev = null;
  for (let i = 0; i < src.length; i++) {
    if (src[i] == null) continue;
    if (prev == null) prev = seedWithSma ? seed[i] : src[i];
    else prev = alpha * src[i] + (1 - alpha) * prev;
    out[i] = prev;
  }
  return out;
}
export const ema = (src, len) => recursive(src, len, 2 / (len + 1), false);
export const rma = (src, len) => recursive(src, len, 1 / len, true);

function extreme(src, len, fn) {
  const out = nulls(src.length);
  for (let i = len - 1; i < src.length; i++) {
    let v = src[i - len + 1];
    for (let j = i - len + 2; j <= i; j++) v = fn(v, src[j]);
    out[i] = v;
  }
  return out;
}
export const highest = (src, len) => extreme(src, len, Math.max);
export const lowest = (src, len) => extreme(src, len, Math.min);

export function stdev(src, len) {
  const mean = sma(src, len);
  return src.map((_, i) => {
    if (mean[i] == null) return null;
    let s = 0;
    for (let j = i - len + 1; j <= i; j++) s += (src[j] - mean[i]) ** 2;
    return Math.sqrt(s / len);
  });
}

export function rsi(src, len) {
  const up = src.map((v, i) => i ? Math.max(v - src[i - 1], 0) : null);
  const dn = src.map((v, i) => i ? Math.max(src[i - 1] - v, 0) : null);
  const u = rma(up, len), d = rma(dn, len);
  return u.map((v, i) => v == null ? null : d[i] === 0 ? (v === 0 ? 50 : 100) : 100 - 100 / (1 + v / d[i]));
}

export function trueRange(c) {
  return c.map((k, i) => i ? Math.max(k.high - k.low, Math.abs(k.high - c[i - 1].close), Math.abs(k.low - c[i - 1].close)) : k.high - k.low);
}
export const atr = (c, len) => rma(trueRange(c), len);

export function macd(src, fast, slow, signal) {
  const f = ema(src, fast), s = ema(src, slow);
  const line = src.map((_, i) => f[i] - s[i]);
  const sig = ema(line, signal);
  return { macd: line, signal: sig, hist: line.map((v, i) => v - sig[i]) };
}

export function bb(src, len, mult) {
  const basis = sma(src, len), dev = stdev(src, len);
  return {
    basis,
    upper: basis.map((v, i) => v == null ? null : v + mult * dev[i]),
    lower: basis.map((v, i) => v == null ? null : v - mult * dev[i]),
  };
}

export function stoch(c, len, smoothK, smoothD) {
  const hh = highest(c.map(k => k.high), len), ll = lowest(c.map(k => k.low), len);
  const raw = c.map((k, i) => hh[i] == null ? null : hh[i] === ll[i] ? 50 : 100 * (k.close - ll[i]) / (hh[i] - ll[i]));
  const k = sma(raw, smoothK);
  return { k, d: sma(k, smoothD) };
}

// dir: 1 = bullish, -1 = bearish
export function supertrend(c, len, mult) {
  const a = atr(c, len), line = nulls(c.length), dir = nulls(c.length);
  let up = null, dn = null, d = -1;
  for (let i = 0; i < c.length; i++) {
    if (a[i] == null) continue;
    const mid = (c[i].high + c[i].low) / 2;
    let nUp = mid + mult * a[i], nDn = mid - mult * a[i];
    if (up != null) {
      const pc = c[i - 1].close;
      nUp = nUp < up || pc > up ? nUp : up;
      nDn = nDn > dn || pc < dn ? nDn : dn;
      if (d === -1 && c[i].close > nUp) d = 1;
      else if (d === 1 && c[i].close < nDn) d = -1;
    }
    up = nUp; dn = nDn; dir[i] = d; line[i] = d === 1 ? dn : up;
  }
  return { line, dir };
}

// Channel of the PREVIOUS len bars (current bar excluded) so breakouts are detectable.
export function donchian(c, len) {
  const shift = a => [null, ...a.slice(0, -1)];
  const upper = shift(highest(c.map(k => k.high), len)), lower = shift(lowest(c.map(k => k.low), len));
  return { upper, lower, mid: upper.map((v, i) => v == null ? null : (v + lower[i]) / 2) };
}

export function vwap(c, len) {
  const pv = sma(c.map(k => (k.high + k.low + k.close) / 3 * k.volume), len);
  const v = sma(c.map(k => k.volume), len);
  return pv.map((x, i) => x == null || !v[i] ? null : x / v[i]);
}

export function adx(c, len) {
  const plus = c.map((k, i) => { if (!i) return null; const u = k.high - c[i - 1].high, d = c[i - 1].low - k.low; return u > d && u > 0 ? u : 0; });
  const minus = c.map((k, i) => { if (!i) return null; const u = k.high - c[i - 1].high, d = c[i - 1].low - k.low; return d > u && d > 0 ? d : 0; });
  const tr = trueRange(c).map((v, i) => i ? v : null);
  const t = rma(tr, len), p = rma(plus, len), m = rma(minus, len);
  const pdi = p.map((v, i) => v == null || !t[i] ? null : 100 * v / t[i]);
  const mdi = m.map((v, i) => v == null || !t[i] ? null : 100 * v / t[i]);
  const dx = pdi.map((v, i) => v == null ? null : 100 * Math.abs(v - mdi[i]) / ((v + mdi[i]) || 1));
  return { adx: rma(dx, len), pdi, mdi };
}
