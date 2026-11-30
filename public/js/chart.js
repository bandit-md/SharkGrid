// Dependency-free canvas candlestick chart: overlays, volume, one oscillator pane,
// signal markers, crosshair, wheel / drag / pinch navigation.
import { price, when } from './ui.js';
const PALETTE = ['#4da3ff', '#ffc65c', '#c58bff', '#35e0c2', '#ff8fab', '#9fe870'];
const UP = '#2bd4a0', DOWN = '#ff6678';

export function createChart(box, legend) {
  const cv = document.createElement('canvas');
  cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', 'Candlestick chart');
  box.replaceChildren(cv);
  const g = cv.getContext('2d');
  let candles = [], overlays = [], panes = [], markers = [], levels = [], count = 140, offset = 0, hover = null, raf = 0;
  const pointers = new Map();
  const clamp = () => { count = Math.min(Math.max(count, 30), Math.max(30, candles.length)); offset = Math.min(Math.max(offset, 0), Math.max(0, candles.length - count)); };
  const draw = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(paint); };

  function paint() {
    const W = box.clientWidth, H = box.clientHeight, dpr = devicePixelRatio || 1;
    if (!W) return;
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    if (!candles.length) return;
    clamp();
    const axis = W < 500 ? 58 : 74, w = W - axis, paneH = panes.length ? Math.min(140, H * .24) : 0, mainH = H - paneH - 22;
    const end = candles.length - Math.round(offset), start = Math.max(0, end - Math.round(count)), view = candles.slice(start, end), step = w / view.length;
    const x = i => (i - start + .5) * step;
    let lo = Math.min(...view.map(k => k.low)), hi = Math.max(...view.map(k => k.high));
    for (const o of overlays) for (let i = start; i < end; i++) { const v = o.data[i]; if (v != null && v > lo * .8 && v < hi * 1.2) { lo = Math.min(lo, v); hi = Math.max(hi, v); } }
    const pad = (hi - lo || hi * .01) * .08; lo -= pad; hi += pad;
    const y = v => 8 + (hi - v) / (hi - lo) * (mainH - 16);
    g.font = '11px ui-monospace,monospace'; g.textBaseline = 'middle'; g.lineWidth = 1;
    const grid = (v, yy, label) => { g.strokeStyle = 'rgba(140,180,220,.09)'; g.beginPath(); g.moveTo(0, yy); g.lineTo(w, yy); g.stroke(); g.fillStyle = '#8296ac'; g.textAlign = 'left'; g.fillText(label, w + 7, yy); };
    for (let i = 0; i <= 5; i++) { const v = lo + (hi - lo) * i / 5; if (i && i < 5) grid(v, y(v), price(v)); }
    const maxVol = Math.max(...view.map(k => k.volume)) || 1;
    view.forEach((k, j) => {
      const i = start + j, c = k.close >= k.open ? UP : DOWN, cx = x(i), bw = Math.max(1, step * .68);
      g.globalAlpha = .2; g.fillStyle = c; const vh = k.volume / maxVol * mainH * .16; g.fillRect(cx - bw / 2, mainH - vh, bw, vh);
      g.globalAlpha = 1; g.fillRect(Math.round(cx) - .5, y(k.high), 1, y(k.low) - y(k.high));
      g.fillRect(cx - bw / 2, y(Math.max(k.open, k.close)), bw, Math.max(1, Math.abs(y(k.open) - y(k.close))));
    });
    const line = (data, color, fy) => {
      g.strokeStyle = color; g.lineWidth = 1.4; g.beginPath(); let pen = false;
      for (let i = start; i < end; i++) { if (data[i] == null) { pen = false; continue; } pen ? g.lineTo(x(i), fy(data[i])) : g.moveTo(x(i), fy(data[i])); pen = true; }
      g.stroke(); g.lineWidth = 1;
    };
    g.save(); g.beginPath(); g.rect(0, 0, w, mainH); g.clip();
    overlays.forEach((o, i) => line(o.data, PALETTE[i % PALETTE.length], y));
    g.setLineDash([5, 5]);
    for (const l of levels) { if (l.price < lo || l.price > hi) continue; g.strokeStyle = l.kind === 'support' ? 'rgba(43,212,160,.55)' : 'rgba(255,102,120,.55)'; g.beginPath(); g.moveTo(0, y(l.price)); g.lineTo(w, y(l.price)); g.stroke(); }
    g.setLineDash([]);
    const index = new Map(view.map((k, j) => [k.time, start + j]));
    for (const m of markers) {
      const i = index.get(m.time); if (i == null) continue;
      const k = candles[i], buy = m.type === 'longEntry' || m.type === 'shortExit', entry = m.type.endsWith('Entry');
      const yy = buy ? y(k.low) + 12 : y(k.high) - 12, s = entry ? 6 : 4;
      g.fillStyle = buy ? UP : DOWN; g.beginPath();
      g.moveTo(x(i), yy + (buy ? -s : s)); g.lineTo(x(i) + s, yy + (buy ? s : -s)); g.lineTo(x(i) - s, yy + (buy ? s : -s)); g.closePath();
      if (entry) g.fill(); else { g.strokeStyle = g.fillStyle; g.stroke(); }
    }
    g.restore();
    const last = candles.at(-1);
    if (offset < 1 && last.close > lo && last.close < hi) { const c = last.close >= last.open ? UP : DOWN; g.fillStyle = c; g.fillRect(w, y(last.close) - 9, axis, 18); g.fillStyle = '#04121a'; g.fillText(price(last.close), w + 7, y(last.close)); }
    if (panes.length) {
      const top = mainH + 4, vals = panes.flatMap(p => p.data.slice(start, end)).filter(v => v != null);
      if (vals.length) {
        let a = Math.min(...vals), b = Math.max(...vals); if (a === b) { a -= 1; b += 1; }
        const py = v => top + 6 + (b - v) / (b - a) * (paneH - 16);
        g.strokeStyle = 'rgba(140,180,220,.2)'; g.beginPath(); g.moveTo(0, top); g.lineTo(W, top); g.stroke();
        grid(b, py(b), price(b)); grid(a, py(a), price(a));
        panes.forEach((p, i) => line(p.data, PALETTE[(i + overlays.length) % PALETTE.length], py));
      }
    }
    g.fillStyle = '#8296ac'; g.textAlign = 'center';
    const labels = Math.max(1, Math.floor(w / 130));
    for (let i = 0; i < labels; i++) { const k = view[Math.floor((i + .5) * view.length / labels)]; if (k) g.fillText(when(k.time), (i + .5) * w / labels, H - 10); }
    let at = candles.length - 1;
    if (hover && hover.x < w) {
      at = Math.min(end - 1, Math.max(start, start + Math.floor(hover.x / step)));
      g.strokeStyle = 'rgba(230,238,247,.35)'; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(x(at), 0); g.lineTo(x(at), H - 20); g.moveTo(0, hover.y); g.lineTo(w, hover.y); g.stroke(); g.setLineDash([]);
      if (hover.y < mainH) { g.fillStyle = '#22364d'; g.fillRect(w, hover.y - 9, axis, 18); g.fillStyle = '#fff'; g.textAlign = 'left'; g.fillText(price(hi - (hover.y - 8) / (mainH - 16) * (hi - lo)), w + 7, hover.y); }
    }
    const k = candles[at];
    legend.textContent = `${when(k.time)}  O ${price(k.open)}  H ${price(k.high)}  L ${price(k.low)}  C ${price(k.close)}  ${[...overlays, ...panes].map(o => `${o.name} ${price(o.data[at])}`).join('  ')}`;
  }

  const pos = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  let pinch = 0;
  cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); pointers.set(e.pointerId, pos(e)); });
  cv.addEventListener('pointermove', e => {
    const p = pos(e), prev = pointers.get(e.pointerId);
    hover = p;
    if (prev) {
      pointers.set(e.pointerId, p);
      if (pointers.size === 2) { const [a, b] = [...pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch) count *= pinch / d; pinch = d; }
      else offset += (p.x - prev.x) / (box.clientWidth / count);
    }
    draw();
  });
  for (const ev of ['pointerup', 'pointercancel']) cv.addEventListener(ev, e => { pointers.delete(e.pointerId); pinch = 0; });
  cv.addEventListener('pointerleave', () => { hover = null; draw(); });
  cv.addEventListener('wheel', e => { e.preventDefault(); count *= e.deltaY > 0 ? 1.12 : .89; clamp(); draw(); }, { passive: false });
  const ro = new ResizeObserver(draw); ro.observe(box);

  return {
    set(data) {
      // Keep the user's scroll position when new bars arrive.
      if (offset > 0 && data.candles && candles.length) offset += data.candles.filter(k => k.time > candles.at(-1).time).length;
      ({ candles = candles, overlays = overlays, panes = panes, markers = markers, levels = levels } = data); draw();
    },
    reset() { offset = 0; count = box.clientWidth < 600 ? 70 : 140; candles = []; draw(); },
    destroy() { ro.disconnect(); cancelAnimationFrame(raf); },
  };
}

export function equityChart(canvas, points, base) {
  const W = canvas.clientWidth, H = canvas.clientHeight, dpr = devicePixelRatio || 1;
  canvas.width = W * dpr; canvas.height = H * dpr;
  const g = canvas.getContext('2d'); g.scale(dpr, dpr);
  const vals = points.map(p => p.value).concat(base), lo = Math.min(...vals), hi = Math.max(...vals);
  const x = i => i / Math.max(1, points.length - 1) * W, y = v => 12 + (hi - v) / (hi - lo || 1) * (H - 24);
  g.setLineDash([4, 5]); g.strokeStyle = '#8296ac'; g.beginPath(); g.moveTo(0, y(base)); g.lineTo(W, y(base)); g.stroke(); g.setLineDash([]);
  g.beginPath(); points.forEach((p, i) => i ? g.lineTo(x(i), y(p.value)) : g.moveTo(0, y(p.value)));
  g.strokeStyle = points.at(-1).value >= base ? UP : DOWN; g.lineWidth = 2; g.stroke();
  g.lineTo(W, H); g.lineTo(0, H); g.globalAlpha = .1; g.fillStyle = g.strokeStyle; g.fill(); g.globalAlpha = 1;
  g.fillStyle = '#8296ac'; g.font = '11px monospace'; g.fillText(Math.round(hi).toLocaleString(), 6, 11); g.fillText(Math.round(lo).toLocaleString(), 6, H - 3);
}
