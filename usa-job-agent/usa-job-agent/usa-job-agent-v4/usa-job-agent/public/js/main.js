import { api, state, html, mount, toast } from './core.js';
import { landingView } from './views/landing.js';
import { dashboardView } from './views/dashboard.js';
import { profilesView } from './views/profiles.js';
import { trackerView } from './views/tracker.js';
import { alertsView } from './views/alerts.js';
import { companiesView } from './views/companies.js';
import { accountView } from './views/account.js';
import { adminView } from './views/admin.js';
import { reportsView } from './views/reports.js';

const routes = {
  '': { view: null },
  login: { view: landingView, public: true },
  register: { view: landingView, public: true },
  dashboard: { view: dashboardView },
  profiles: { view: profilesView },
  tracker: { view: trackerView },
  alerts: { view: alertsView },
  companies: { view: companiesView },
  account: { view: accountView },
  reports: { view: reportsView },
  admin: { view: adminView, admin: true },
};

export async function refreshMe() {
  const me = await api('/auth/me');
  state.user = me.user;
  state.unread = me.unread || 0;
  state.profiles = me.profiles || 0;
  renderNav();
}

function renderNav() {
  const nav = document.getElementById('nav');
  const cur = (location.hash.replace(/^#\/?/, '').split(/[/?]/)[0]) || '';
  const link = (r, label, extra = '') => html`<a href="#/${r}" class="${cur === r ? 'active' : ''}">${label}${extra}</a>`;
  if (!state.user) {
    mount(nav, html`${link('login', 'Sign in')}${link('register', 'Create account')}`);
    return;
  }
  mount(nav, html`
    ${link('dashboard', 'Jobs')}
    ${link('reports', 'Market report')}
    ${link('profiles', 'Profiles')}
    ${link('tracker', 'Tracker')}
    ${link('alerts', 'Alerts', state.unread ? html`<span class="pill">${state.unread}</span>` : '')}
    ${link('companies', 'Companies')}
    ${state.user.role === 'admin' ? link('admin', 'Admin') : ''}
    ${link('account', 'Account')}
    <button class="linklike" id="logoutBtn">Sign out</button>`);
  document.getElementById('logoutBtn').onclick = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    state.user = null;
    location.hash = '#/login';
    toast('Signed out');
  };
}

let renderSeq = 0;
async function route() {
  const seq = ++renderSeq;
  const hash = location.hash.replace(/^#\/?/, '');
  const [path, query = ''] = hash.split('?');
  const name = path.split('/')[0];
  const params = Object.fromEntries(new URLSearchParams(query));
  const main = document.getElementById('main');
  document.getElementById('nav').classList.remove('open');
  window.scrollTo(0, 0);

  if (!(name in routes)) { location.hash = state.user ? '#/dashboard' : '#/login'; return; }
  if (name === '') { location.hash = state.user ? (state.profiles ? '#/dashboard' : '#/profiles?new=1') : '#/login'; return; }
  const r = routes[name];
  if (!r.public && !state.user) { location.hash = '#/login'; return; }
  if (r.public && state.user) { location.hash = '#/dashboard'; return; }
  if (r.admin && state.user.role !== 'admin') { location.hash = '#/dashboard'; return; }
  renderNav();
  try {
    await r.view(main, { name, params, path, isCurrent: () => seq === renderSeq });
    main.focus({ preventScroll: true });
  } catch (e) {
    if (seq !== renderSeq) return;
    mount(main, html`<div class="card"><h2>Something went wrong</h2><p class="muted">${e.message}</p>
      <button class="btn" id="retry">Try again</button></div>`);
    document.getElementById('retry').onclick = route;
  }
}

window.addEventListener('hashchange', route);
document.getElementById('navToggle').addEventListener('click', (e) => {
  const nav = document.getElementById('nav');
  nav.classList.toggle('open');
  e.currentTarget.setAttribute('aria-expanded', nav.classList.contains('open'));
});

// Poll unread alerts count every 2 minutes while signed in.
setInterval(() => { if (state.user && !document.hidden) refreshMe().catch(() => {}); }, 120000);

refreshMe().catch(() => {}).finally(route);
