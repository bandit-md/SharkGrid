// Deterministic plain-English parser used when no AI key is configured (and as a free mode).
// Anything it cannot understand is reported back, never silently dropped.
import { validate } from './strategy.js';

// Every word in a clause must be one the engine understands. Otherwise a qualifier such as
// "for 3 candles", "5% above" or "after a pullback" would be dropped silently.
const KNOWN = new Set(('a above adx an and at average avg band bands bar bars basis bb bearish below beneath bollinger break breakout breaks bullish buy by candle candles close closes closing cross crosses crossing crossover crossunder current day days down drop drops ema enter enters exceeds fall falls flip flips go goes going greater high highest hist histogram hit hits is its last less level line long low lower lowest macd market mean mid middle more move moves of on out over overbought oversold past period periods previous price reach reaches rise rises rsi sell short signal sma spike st stoch stochastic super supertrend surge tag tags than the then to touch touches trend turn turns under up upper volume volumes vwap when zero k d direction becomes become gets get moving above-average').split(' '));
const understood = c => (c.match(/[a-z%]+(?:-[a-z]+)?/g) || []).every(w => KNOWN.has(w));

export function parseIdea(text) {
  const inds = new Map(), unread = [], notes = [];
  const add = (type, params, id) => { if (!inds.has(id)) inds.set(id, { id, type, params }); return id; };
  const MA = (kind, n) => add(kind, { length: Number(n), source: 'close' }, `${kind}_${n}`);
  const t = ' ' + String(text).toLowerCase().slice(0, 2000)
    .replace(/(\d+)\s*[- ]?(period|bar|day|length)s?[- ]+(ema|sma)/g, '$3 $1')
    .replace(/\b(\d+)\s*[- ]?(ema|sma)\b/g, '$2 $1')
    .replace(/exponential moving average/g, 'ema').replace(/(simple )?moving average/g, 'sma') + ' ';

  const risk = {};
  let rest = t;
  const take = (re, fn) => { rest = rest.replace(re, (...m) => { fn(...m.slice(1)); return ' '; }); };
  take(/(\d+(?:\.\d+)?)\s*(?:x\s*)?atr\s*stop(?:[- ]?loss)?/g, n => risk.stopAtr = +n);
  take(/stop(?:[- ]?loss)?\s*(?:of|at|is)?\s*(\d+(?:\.\d+)?)\s*(?:x\s*)?atr/g, n => risk.stopAtr = +n);
  take(/(\d+(?:\.\d+)?)\s*%\s*stop(?:[- ]?loss)?/g, n => risk.stopPct = +n);
  take(/stop(?:[- ]?loss)?\s*(?:of|at|is)?\s*(\d+(?:\.\d+)?)\s*%/g, n => risk.stopPct = +n);
  take(/(\d+(?:\.\d+)?)\s*%\s*(?:take[- ]?profit|target|profit target)/g, n => risk.targetPct = +n);
  take(/(?:take[- ]?profit|profit target|target)\s*(?:of|at|is)?\s*(\d+(?:\.\d+)?)\s*%/g, n => risk.targetPct = +n);
  take(/(?:take[- ]?profit|target)?\s*(?:of|at)?\s*\b(\d+(?:\.\d+)?)\s*r\b(?:\s*(?:take[- ]?profit|target))?/g, n => risk.rewardRisk = +n);
  take(/(\d+(?:\.\d+)?)\s*(?::|to)\s*1\s*(?:reward(?:[- ]to[- ]risk)?|risk[- ]?reward|r:r)(?:\s*ratio)?/g, n => risk.rewardRisk = +n);

  const dirWord = c => /\b(below|under|beneath|less than|drops?|falls?|bearish|down)\b|</.test(c) ? 'down' : /\b(above|over|greater than|more than|rises?|bullish|up|breaks? ?out)\b|>/.test(c) ? 'up' : null;
  const isCross = c => /cross|breaks?\b|turns?\b|flips?\b|moves? (back )?(above|below)/.test(c);

  const clause = c => {
    if (!understood(c)) return null;
    const d = dirWord(c), cross = isCross(c);
    const op = cross ? (d === 'down' ? 'crossunder' : 'crossover') : (d === 'down' ? '<' : '>');
    // Qualifiers this engine cannot express: refuse the clause rather than drop the qualifier.
    if (/\b(not|no|without|unless|except|daily|weekly|monthly|hourly|\d+ ?(m|h|min|mins|minute|minutes|hour|hours)|consecutive|in a row|ago|twice|divergence|trailing)\b/.test(c)) return null;
    let m;
    const mas = [...c.matchAll(/\b(ema|sma)\s*\(?\s*(\d+)/g)];
    if (mas.length === 2 && d) return { op, a: MA(mas[0][1], mas[0][2]), b: MA(mas[1][1], mas[1][2]) };
    if (/\brsi\b/.test(c)) {
      const len = +(c.match(/rsi\s*\(\s*(\d+)\s*\)/)?.[1] ?? c.match(/(\d+)[- ]period rsi/)?.[1] ?? 14);
      const clean = c.replace(/rsi\s*\(\s*\d+\s*\)|\d+[- ]period/g, 'rsi');
      let level = clean.match(/(?:above|below|under|over|than|>|<)\s*(\d+(?:\.\d+)?)/)?.[1];
      if (/oversold/.test(c)) return { op: cross ? 'crossover' : '<', a: add('rsi', { length: len, source: 'close' }, `rsi_${len}`), b: +(level ?? 30) };
      if (/overbought/.test(c)) return { op: cross ? 'crossunder' : '>', a: add('rsi', { length: len, source: 'close' }, `rsi_${len}`), b: +(level ?? 70) };
      if (level && d) return { op, a: add('rsi', { length: len, source: 'close' }, `rsi_${len}`), b: +level };
      return null;
    }
    if (/\bmacd\b/.test(c) && d) {
      const id = add('macd', { fast: 12, slow: 26, signal: 9 }, 'macd_1');
      if (/histogram|zero/.test(c)) return { op, a: /histogram/.test(c) ? `${id}.hist` : `${id}.macd`, b: 0 };
      return { op, a: `${id}.macd`, b: `${id}.signal` };
    }
    if (/super ?trend/.test(c) && d) return { op, a: `${add('supertrend', { length: 10, mult: 3 }, 'st_1')}.dir`, b: 0 };
    if (/bollinger|\bbb\b|(upper|lower|middle) band/.test(c)) {
      const band = /lower/.test(c) ? 'lower' : /upper/.test(c) ? 'upper' : /middle|basis|mid/.test(c) ? 'basis' : null;
      if (!band) return null;
      const id = add('bb', { length: 20, mult: 2 }, 'bb_1');
      const o = d ? op : /touch|hit|reach|tag/.test(c) ? (band === 'lower' ? '<=' : '>=') : null;
      if (!o) return null;
      return { op: o, a: o === '<=' ? 'low' : o === '>=' ? 'high' : 'close', b: `${id}.${band}` };
    }
    if ((m = c.match(/(\d+)[- ]?(?:bar|day|period|candle)s?[- ]*(high|low)/) || c.match(/(high|low)(?:est)? of (?:the )?(?:last |past |previous )?(\d+)/))) {
      const n = +(/\d/.test(m[1]) ? m[1] : m[2]), side = /\d/.test(m[1]) ? m[2] : m[1];
      const id = add('donchian', { length: n }, `dc_${n}`);
      return { op: side === 'high' ? '>' : '<', a: 'close', b: `${id}.${side === 'high' ? 'upper' : 'lower'}` };
    }
    if (/volume/.test(c) && /average|avg|mean|sma|spike|surge|high/.test(c)) return { op: d === 'down' ? '<' : '>', a: 'volume', b: add('volsma', { length: 20 }, 'volsma_20') };
    if (/\badx\b/.test(c) && (m = c.match(/(\d+(?:\.\d+)?)/))) return { op: d === 'down' ? '<' : '>', a: `${add('adx', { length: 14 }, 'adx_14')}.adx`, b: +m[1] };
    if (/stoch/.test(c)) {
      const id = add('stoch', { length: 14, smoothK: 3, smoothD: 3 }, 'stoch_1');
      if ((m = c.match(/(?:above|below|under|over)\s*(\d+)/))) return { op, a: `${id}.k`, b: +m[1] };
      if (/oversold/.test(c)) return { op: '<', a: `${id}.k`, b: 20 };
      if (/overbought/.test(c)) return { op: '>', a: `${id}.k`, b: 80 };
      return d && cross ? { op, a: `${id}.k`, b: `${id}.d` } : null;
    }
    if (/vwap/.test(c) && d) return { op, a: 'close', b: add('vwap', { length: 24 }, 'vwap_24') };
    if (mas.length === 1 && d) return { op, a: 'close', b: MA(mas[0][1], mas[0][2]) };
    return null;
  };

  const groups = { longEntry: [], longExit: [], shortEntry: [], shortExit: [] };
  let current = 'longEntry';
  const sentences = rest.split(/(?:[.;\n]+(?!\d))|\bthen\b|(?<!\b(?:close|exit|go|enter|and)),?\s+(?=(?:and\s+)?(?:sell|exit|close (?:the )?(?:long|short|position|trade|when|if)|short when|go short|go long|buy)\b)/);
  for (const sentence of sentences) {
    const s = sentence.trim().replace(/^(and|but)\s+/, '');
    if (!s) continue;
    if (/^(exit\b|close (when|if)\b)|\b(exit|close) (the )?(long|short|position|trade)/.test(s)) current = /short/.test(s) ? 'shortExit' : 'longExit';
    else if (/^(sell short|short|go short)\b|\b(go short|short when|short entry|enter short)\b/.test(s)) current = 'shortEntry';
    else if (/^sell\b|\bsell (when|if)\b/.test(s)) current = 'longExit';
    else if (/^(buy|long|go long|enter)\b|\b(buy|go long|long when|long entry)\b/.test(s)) current = 'longEntry';
    const body = s.replace(/^(please\s+)?(buy|sell short|sell|go long|go short|enter long|enter short|long|short|exit|close(?= (?:the )?(?:long|short|position|trade|when|if)\b))\b( (the )?(long|short|position|trade))?\s*(when|if|once|on)?\s*/, '');
    const any = /\bor\b/.test(body);
    if (any && /\band\b|,|\bwhile\b|\bwith\b/.test(body)) return { ok: false, unread: [s], error: 'One sentence mixes "and" with "or", which is ambiguous. Split it, or edit the rules as JSON.' };
    const found = [];
    for (const part of body.split(/\s*(?:,|\band\b|\bor\b|\bwhile\b|\bwhen\b|\bif\b|\bwith\b|\bprovided\b)\s*/)) {
      const p = part.trim();
      if (!p || /^(the |a |an |use |also )?(price|strategy|trade|please)?$/.test(p)) continue;
      const r = clause(p);
      if (r) found.push(r);
      else unread.push(p);
    }
    if (any && found.length > 1) groups[current].push({ any: found });
    else groups[current].push(...found);
  }
  const join = g => !g.length ? null : g.length === 1 ? g[0] : { all: g };
  const long = { entry: join(groups.longEntry), exit: join(groups.longExit) };
  const short = { entry: join(groups.shortEntry), exit: join(groups.shortExit) };
  if (!long.entry && !short.entry) return { ok: false, unread, error: 'No entry rule recognised. Try: "Buy when EMA 9 crosses above EMA 21 and RSI is below 70. Sell when EMA 9 crosses below EMA 21. 2 ATR stop, 3R target."' };
  if (/trailing/.test(t)) notes.push('Trailing stops are not supported: any stop shown is FIXED from the entry price.');
  const direction = long.entry && short.entry ? 'both' : long.entry ? 'long' : 'short';
  if (!long.exit && !short.exit && !Object.keys(risk).length) notes.push('No exit rule, stop or target given: positions only close at the end of data. Add one.');
  const used = JSON.stringify([long, short]);
  const indicators = [...inds.values()].filter(i => used.includes(`"${i.id}"`) || used.includes(`"${i.id}.`));
  const name = indicators.map(i => i.id.replace(/_1$/, '').replace('_', ' ').toUpperCase()).slice(0, 3).join(' + ') || 'Price strategy';
  try { return { ok: true, spec: validate({ name, direction, indicators, long, short, risk }), unread, notes }; }
  catch (e) { return { ok: false, unread, error: e.message }; }
}
