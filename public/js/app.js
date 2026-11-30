import { h, api, action, toast } from './ui.js';
import { state, setUser, setDraft, blank } from './state.js';
import { landing, pricing, authView, legal } from './views/public.js';
import { terminal } from './views/terminal.js';
import { studio } from './views/studio.js';
import { backtestView } from './views/backtest.js';
import { scanner } from './views/scanner.js';
import { library, account, admin } from './views/account.js';

const routes = {
  '/': [landing], '/pricing': [pricing], '/login': [() => authView('login')], '/register': [() => authView('register')],
  '/risk': [() => legal('risk')], '/terms': [() => legal('terms')], '/privacy': [() => legal('privacy')],
  '/app': [terminal], '/app/studio': [studio, true], '/app/backtest': [backtestView, true], '/app/library': [library, true], '/app/scanner': [scanner, true],
  '/app/account': [account, true], '/app/billing': [account, true], '/app/admin': [admin, true],
};
const root = document.getElementById('root');
let view;

export async function refreshUser() { setUser((await api('/api/me')).user); }
export function go(path) { history.pushState(null, '', path); render(); }

function render() {
  let path = location.pathname.replace(/(.)\/$/, '$1');
  if (path === '/app/billing') { history.replaceState(null, '', '/app/account' + location.search); path = '/app/account'; }
  let route = routes[path];
  if (!route) route = [() => h('main', h('h2', 'Page not found'), h('a.btn', { href: '/' }, 'Home'))];
  if (route[1] && !state.user) { history.replaceState(null, '', '/login'); path = '/login'; route = routes[path]; }
  view?.cleanup?.();
  const u = state.user;
  const links = [['/app', 'Terminal'], ...(u ? [['/app/studio', 'Studio'], ['/app/backtest', 'Backtest'], ['/app/scanner', 'Scanner'], ['/app/library', 'Library'], ['/app/account', 'Account']] : []), ['/pricing', 'Pricing'], ...(u?.role === 'admin' ? [['/app/admin', 'Admin']] : [])];
  view = route[0]();
  root.replaceChildren(
    h('header.top', h('a.brand', { href: '/' }, h('img', { src: '/favicon.svg', alt: '' }), 'SHARKGRID'),
      h('nav.nav', links.map(([href, label]) => h('a', { href, class: href === path ? 'on' : '' }, label))),
      u ? action('Sign out', async () => { await api('/api/auth/logout', 'POST'); setDraft(blank()); setUser(null); go('/'); }) : h('div.row', h('a.btn', { href: '/login' }, 'Sign in'), h('a.btn.primary', { href: '/register' }, 'Start free'))),
    view,
    h('footer', h('div.row', h('a', { href: '/risk' }, 'Risk disclosure'), h('a', { href: '/terms' }, 'Terms'), h('a', { href: '/privacy' }, 'Privacy')),
      h('p', 'Risk warning: trading carries a high risk of loss. SharkGrid is not a broker or financial adviser. Hypothetical and past performance do not guarantee future results.')));
  scrollTo(0, 0);
}

document.addEventListener('click', e => {
  const a = e.target.closest?.('a[href^="/"]');
  if (!a || a.target || a.download || e.metaKey || e.ctrlKey || e.button) return;
  e.preventDefault(); go(a.getAttribute('href'));
});
addEventListener('popstate', render);
try {
  const [config, me] = await Promise.all([api('/api/config'), api('/api/me')]);
  state.config = config; setUser(me.user); render();
  api('/api/track', 'POST').catch(() => {});
} catch (e) { root.textContent = 'SharkGrid could not start. Please reload.'; toast(e.message, true); }
