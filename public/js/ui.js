// h() only ever creates text nodes from strings, so user and model content cannot inject HTML.
export function h(tag, attrs, ...kids) {
  const [name, ...cls] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (cls.length) el.className = cls.join(' ');
  if (attrs && (attrs instanceof Node || typeof attrs !== 'object' || Array.isArray(attrs))) { kids.unshift(attrs); attrs = null; }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className += ' ' + v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.flat(9).filter(k => k != null && k !== false));
  if (name === 'select' && attrs?.value != null) el.value = attrs.value;
  return el;
}
export const select = (value, options, onchange, attrs = {}) =>
  h('select', { ...attrs, value, onchange: e => onchange(e.target.value) }, options.map(o => { const [v, l] = Array.isArray(o) ? o : [o, o]; return h('option', { value: v }, l); }));

export function toast(message, error) {
  const t = h('div', { class: error ? 'err' : '' }, message);
  document.getElementById('toast').replaceChildren(t);
  setTimeout(() => t.remove(), 6000);
}
export async function api(path, method = 'GET', body) {
  const r = await fetch(path, { method, headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' }, body: method === 'GET' ? undefined : JSON.stringify(body || {}) });
  const data = await r.json().catch(() => ({ error: 'Unexpected server response.' }));
  if (!r.ok) throw Object.assign(new Error(data.error || 'Request failed.'), { status: r.status, ...data });
  return data;
}
// Button that disables itself while its async action runs and reports errors.
export function action(label, fn, cls = '') {
  const b = h('button.btn', { class: cls, type: 'button', onclick: async () => {
    b.disabled = true;
    try { await fn(); } catch (e) { toast(e.message + (e.upgrade ? ' See Pricing to upgrade.' : ''), true); }
    finally { b.disabled = false; }
  } }, label);
  return b;
}
export const price = n => n == null ? '—' : n >= 1000 ? n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : n >= 1 ? n.toFixed(3) : n.toPrecision(4);
export const fix = (n, d = 2) => n == null || !Number.isFinite(n) ? '—' : n.toFixed(d);
export const money = (minor, cur = 'gbp') => new Intl.NumberFormat('en-GB', { style: 'currency', currency: cur, maximumFractionDigits: minor % 100 ? 2 : 0 }).format(minor / 100);
export const when = t => new Date(t).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: '2-digit', hour: '2-digit', minute: '2-digit' });
export function download(name, text, type = 'text/plain') {
  const a = h('a', { href: URL.createObjectURL(new Blob([text], { type })), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
export const rich = text => String(text).split(/(\*\*[^*]+\*\*)/).map(p => p.startsWith('**') && p.endsWith('**') ? h('strong', p.slice(2, -2)) : p);
export const stat = (label, value, cls = '') => h('div.glass.card.stat', h('span.mute.small', label), h('b', { class: cls }, value));
