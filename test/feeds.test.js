// Rows below are real public API responses captured on 30 Nov 2026, used to pin the formats.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const BINANCE = [[1796050800000, '59101.72000000', '59169.84000000', '58463.10000000', '58894.67000000', '1613.03904000'], [1796054400000, '58894.66000000', '59256.43000000', '58722.58000000', '58946.70000000', '830.19805000']];
const COINBASE = [[1796054400, 58630.47, 59196.7, 58813.38, 58877.15, 580.4617962], [1796050800, 58374.46, 59090.04, 59014.4, 58813.38, 915.56330015]];

test('feed adapters map real exchange rows correctly', async () => {
  let down = false, served = false;
  globalThis.fetch = async url => {
    const binance = String(url).includes('/api/v3/');
    if (binance && down) return { ok: false, status: 500 };
    const rows = binance ? BINANCE : served ? [] : (served = true, COINBASE);
    return { ok: true, json: async () => rows };
  };
  const { candles } = await import('../server/market.js');
  const a = await candles('BTCUSDT', '1h', 100);
  assert.equal(a.source, 'Binance');
  assert.deepEqual(a.candles[0], { time: 1796050800000, open: 59101.72, high: 59169.84, low: 58463.1, close: 58894.67, volume: 1613.03904 });
  down = true;
  const b = await candles('ETHUSDT', '1h', 100);
  assert.equal(b.source, 'Coinbase (USD)');
  assert.deepEqual(b.candles[0], { time: 1796050800000, open: 59014.4, high: 59090.04, low: 58374.46, close: 58813.38, volume: 915.56330015 });
});
