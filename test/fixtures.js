// TEST DATA ONLY. Deterministic synthetic candles used by the test suite, never by the app.
export function fakeCandles(n, step = 3600_000, end = Math.floor(Date.now() / step) * step) {
  let s = 7, prev = 100;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: n }, (_, i) => {
    const open = prev, close = Math.max(5, open + Math.sin(i / 23) * .8 + (rnd() - .5) * 3);
    prev = close;
    return { time: end - (n - 1 - i) * step, open, close, high: Math.max(open, close) + rnd(), low: Math.min(open, close) - rnd(), volume: 100 + rnd() * 900 };
  });
}
