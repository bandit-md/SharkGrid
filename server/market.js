// Real exchange data only: Binance public market data, with Coinbase as fallback.
// If neither responds, an error is returned. Prices are never simulated.
import { config } from './config.js';
import { HttpError } from './http.js';

export const INTERVALS = { '1m': 60, '5m': 300, '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400 };
export const SYMBOLS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT', 'XRPUSDT', 'ADAUSDT', 'DOGEUSDT', 'AVAXUSDT', 'LINKUSDT', 'DOTUSDT', 'LTCUSDT', 'BCHUSDT'];

async function fetchJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'SharkGrid/1.0' } });
  if (!r.ok) throw new Error(`upstream ${r.status}`);
  return r.json();
}

const cache = new Map();
async function cached(key, ttl, fn) {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.promise;
  const promise = fn();
  cache.set(key, { promise, expires: Date.now() + ttl });
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  promise.catch(() => cache.delete(key));
  return promise;
}

const valid = k => [k.time, k.open, k.high, k.low, k.close, k.volume].every(Number.isFinite) && k.low > 0 && k.high >= k.low;

async function binance(symbol, interval, limit) {
  let out = [], end;
  while (out.length < limit) {
    const n = Math.min(1000, limit - out.length);
    const rows = await fetchJson(`${config.binanceBase}/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${n}${end ? `&endTime=${end}` : ''}`);
    if (!rows.length) break;
    out = rows.map(r => ({ time: r[0], open: +r[1], high: +r[2], low: +r[3], close: +r[4], volume: +r[5] })).concat(out);
    end = rows[0][0] - 1;
    if (rows.length < n) break;
  }
  return out;
}

// Coinbase quotes USD (not USDT), returns 300 bars per call and has no 4h granularity.
async function coinbase(symbol, interval, limit) {
  const sec = interval === '4h' ? 3600 : INTERVALS[interval];
  const product = symbol.replace(/USDT$/, '-USD');
  const need = Math.min(interval === '4h' ? limit * 4 : limit, 1500);
  const map = new Map();
  let end = Math.floor(Date.now() / 1000);
  while (map.size < need) {
    const start = end - sec * 299;
    const rows = await fetchJson(`${config.coinbaseBase}/products/${product}/candles?granularity=${sec}&start=${new Date(start * 1000).toISOString()}&end=${new Date(end * 1000).toISOString()}`);
    if (!rows.length) break;
    for (const [t, low, high, open, close, volume] of rows) map.set(t * 1000, { time: t * 1000, open, high, low, close, volume });
    end = start - sec;
  }
  let list = [...map.values()].sort((a, b) => a.time - b.time);
  if (interval === '4h') {
    const g = new Map();
    for (const k of list) {
      const t = Math.floor(k.time / 14400000) * 14400000, x = g.get(t);
      if (!x) g.set(t, { ...k, time: t });
      else { x.high = Math.max(x.high, k.high); x.low = Math.min(x.low, k.low); x.close = k.close; x.volume += k.volume; }
    }
    list = [...g.values()].slice(1); // the oldest bucket may be partial
  }
  return list.slice(-limit);
}

export async function candles(symbol, interval, limit = 500) {
  if (!SYMBOLS.includes(symbol)) throw new HttpError(400, 'Unsupported symbol.');
  if (!Object.hasOwn(INTERVALS, interval)) throw new HttpError(400, 'Unsupported interval.');
  const ttl = limit > 1000 ? 60_000 : 4000;
  return cached(`${symbol}:${interval}:${limit}`, ttl, async () => {
    for (const [source, fn] of [['Binance', binance], ['Coinbase (USD)', coinbase]]) {
      try {
        const list = (await fn(symbol, interval, limit)).filter(valid);
        if (list.length > 1) {
          const ms = INTERVALS[interval] * 1000, last = list.at(-1);
          return { source, symbol, interval, candles: list, lastClosed: Date.now() >= last.time + ms, stale: Date.now() - last.time > ms * 3, fetchedAt: Date.now() };
        }
      } catch (e) { console.warn(`market ${source} ${symbol} ${interval}: ${e.message}`); }
    }
    throw new HttpError(503, 'Live market data is unavailable right now. No substitute data is shown.');
  });
}
export const closedOnly = d => d.lastClosed ? d.candles : d.candles.slice(0, -1);
