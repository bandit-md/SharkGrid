// A strategy is plain JSON. It is validated here, executed by evaluate(), and compiled to
// Pine by pine.js. No user or model supplied code is ever executed.
import * as I from './indicators.js';

const int = (d, min = 1, max = 500) => ({ d, min, max, int: true });
const num = (d, min = 0.1, max = 20) => ({ d, min, max });
const src = { d: 'close', source: true };

export const CATALOG = {
  sma: { params: { length: int(50), source: src }, overlay: true },
  ema: { params: { length: int(21), source: src }, overlay: true },
  rsi: { params: { length: int(14, 2), source: src }, overlay: false },
  macd: { params: { fast: int(12), slow: int(26), signal: int(9) }, fields: ['macd', 'signal', 'hist'], overlay: false },
  bb: { params: { length: int(20, 2), mult: num(2) }, fields: ['basis', 'upper', 'lower'], overlay: true },
  atr: { params: { length: int(14) }, overlay: false },
  stoch: { params: { length: int(14), smoothK: int(3, 1, 50), smoothD: int(3, 1, 50) }, fields: ['k', 'd'], overlay: false },
  supertrend: { params: { length: int(10), mult: num(3) }, fields: ['line', 'dir'], overlay: true },
  donchian: { params: { length: int(20, 2) }, fields: ['upper', 'lower', 'mid'], overlay: true },
  vwap: { params: { length: int(24) }, overlay: true },
  volsma: { params: { length: int(20) }, overlay: false },
  adx: { params: { length: int(14, 2) }, fields: ['adx', 'pdi', 'mdi'], overlay: false },
};
export const OPS = ['>', '<', '>=', '<=', 'crossover', 'crossunder'];
const ID = /^[a-z][a-z0-9_]{0,30}$/;
const RESERVED = new Set([...I.SOURCES, 'long', 'short', 'strategy', 'ta', 'math', 'time', 'color']);

export class StrategyError extends Error {}
const fail = m => { throw new StrategyError(m); };
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);

// Returns a clean copy containing only known keys.
export function validate(input) {
  if (!isObj(input)) fail('Strategy must be an object.');
  const name = String(input.name || 'Untitled strategy').replace(/[^\w \-+/().%]/g, '').slice(0, 60) || 'Untitled strategy';
  const direction = ['long', 'short', 'both'].includes(input.direction) ? input.direction : 'long';
  const list = input.indicators ?? [];
  if (!Array.isArray(list) || list.length > 12) fail('indicators must be a list of at most 12.');
  const ids = new Map();
  const indicators = list.map(ind => {
    const def = Object.hasOwn(CATALOG, ind?.type) ? CATALOG[ind.type] : fail(`Unknown indicator type "${ind?.type}".`);
    if (!ID.test(ind.id || '') || RESERVED.has(ind.id) || ids.has(ind.id)) fail(`Invalid or duplicate indicator id "${ind.id}".`);
    const params = {};
    for (const [k, rule] of Object.entries(def.params)) {
      const v = ind.params?.[k] ?? rule.d;
      if (rule.source) { if (!I.SOURCES.includes(v)) fail(`Invalid source "${v}".`); params[k] = v; continue; }
      const n = Number(v);
      if (!Number.isFinite(n) || n < rule.min || n > rule.max || (rule.int && !Number.isInteger(n))) fail(`${ind.id}.${k} must be ${rule.int ? 'a whole number' : 'a number'} from ${rule.min} to ${rule.max}.`);
      params[k] = n;
    }
    ids.set(ind.id, def);
    return { id: ind.id, type: ind.type, params };
  });

  const operand = v => {
    if (typeof v === 'number' && Number.isFinite(v)) return v;
    if (typeof v !== 'string') fail('Operand must be a number or a series name.');
    if (I.SOURCES.includes(v)) return v;
    const [id, field, extra] = v.split('.');
    const def = ids.get(id);
    if (!def || extra !== undefined) fail(`Unknown series "${v}".`);
    if (def.fields ? !def.fields.includes(field) : field !== undefined) fail(def.fields ? `"${id}" needs one of: ${def.fields.join(', ')}.` : `"${id}" has no field "${field}".`);
    return v;
  };
  let nodes = 0;
  const cond = (c, depth = 0) => {
    if (c == null) return null;
    if (!isObj(c) || depth > 4 || ++nodes > 60) fail('Condition is malformed or too complex.');
    const group = c.all ? 'all' : c.any ? 'any' : null;
    if (group) {
      if (!Array.isArray(c[group]) || !c[group].length) fail(`"${group}" needs at least one condition.`);
      return { [group]: c[group].map(x => cond(x, depth + 1) ?? fail('Empty condition.')) };
    }
    if (!OPS.includes(c.op)) fail(`Unknown operator "${c.op}".`);
    return { op: c.op, a: operand(c.a), b: operand(c.b) };
  };
  const side = s => ({ entry: cond(s?.entry), exit: cond(s?.exit) });
  const long = side(input.long), short = side(input.short);
  if (direction !== 'short' && !long.entry) fail('A long entry rule is required.');
  if (direction !== 'long' && !short.entry) fail('A short entry rule is required.');

  const r = input.risk || {};
  const opt = (v, min, max, label) => {
    if (v == null || v === '' || v === 0) return null;
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) fail(`${label} must be from ${min} to ${max}.`);
    return n;
  };
  const risk = {
    stopPct: opt(r.stopPct, 0.05, 90, 'Stop %'), targetPct: opt(r.targetPct, 0.05, 1000, 'Target %'),
    stopAtr: opt(r.stopAtr, 0.1, 20, 'ATR stop'), rewardRisk: opt(r.rewardRisk, 0.1, 50, 'Reward:risk'),
    atrLength: opt(r.atrLength, 1, 200, 'ATR length') ?? 14,
  };
  if (!Number.isInteger(risk.atrLength)) fail('ATR length must be a whole number.');
  if (risk.rewardRisk && !risk.stopPct && !risk.stopAtr) fail('A reward:risk target needs a stop (percent or ATR).');
  return { version: 1, name, direction, indicators, long, short, risk };
}

export function computeSeries(spec, candles) {
  const out = {};
  for (const s of I.SOURCES) out[s] = candles.map(k => k[s]);
  for (const { id, type, params: p } of spec.indicators) {
    let r;
    if (type === 'sma' || type === 'ema' || type === 'rsi') r = I[type](out[p.source], p.length);
    else if (type === 'macd') r = I.macd(out.close, p.fast, p.slow, p.signal);
    else if (type === 'bb') r = I.bb(out.close, p.length, p.mult);
    else if (type === 'atr') r = I.atr(candles, p.length);
    else if (type === 'stoch') r = I.stoch(candles, p.length, p.smoothK, p.smoothD);
    else if (type === 'supertrend') r = I.supertrend(candles, p.length, p.mult);
    else if (type === 'donchian') r = I.donchian(candles, p.length);
    else if (type === 'vwap') r = I.vwap(candles, p.length);
    else if (type === 'volsma') r = I.sma(out.volume, p.length);
    else if (type === 'adx') r = I.adx(candles, p.length);
    if (Array.isArray(r)) out[id] = r;
    else for (const [f, a] of Object.entries(r)) out[`${id}.${f}`] = a;
  }
  return out;
}

function test(c, s, i) {
  if (!c) return false;
  if (c.all) return c.all.every(x => test(x, s, i));
  if (c.any) return c.any.some(x => test(x, s, i));
  const val = (v, j) => typeof v === 'number' ? v : s[v][j];
  const a = val(c.a, i), b = val(c.b, i);
  if (a == null || b == null) return false;
  if (c.op === '>') return a > b;
  if (c.op === '<') return a < b;
  if (c.op === '>=') return a >= b;
  if (c.op === '<=') return a <= b;
  if (!i) return false;
  const pa = val(c.a, i - 1), pb = val(c.b, i - 1);
  if (pa == null || pb == null) return false;
  return c.op === 'crossover' ? a > b && pa <= pb : a < b && pa >= pb;
}

export function evaluate(spec, candles) {
  const series = computeSeries(spec, candles);
  const run = c => candles.map((_, i) => test(c, series, i));
  const off = candles.map(() => false);
  const useL = spec.direction !== 'short', useS = spec.direction !== 'long';
  return {
    series,
    longEntry: useL ? run(spec.long.entry) : off, longExit: useL ? run(spec.long.exit) : off,
    shortEntry: useS ? run(spec.short.entry) : off, shortExit: useS ? run(spec.short.exit) : off,
  };
}

export function describe(c) {
  if (!c) return '—';
  if (c.all) return c.all.map(describe).join(' AND ');
  if (c.any) return '(' + c.any.map(describe).join(' OR ') + ')';
  const op = { crossover: 'crosses above', crossunder: 'crosses below' }[c.op] || c.op;
  return `${c.a} ${op} ${c.b}`;
}
