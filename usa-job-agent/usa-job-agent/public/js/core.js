// Core helpers: API client, safe HTML templating, toasts, modals, state.

export const state = { user: null, unread: 0, profiles: 0 };

export class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export async function api(path, { method = 'GET', body, raw = false } = {}) {
  const opts = { method, headers: { 'X-Requested-With': 'fetch' }, credentials: 'same-origin' };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(`/api${path}`, opts);
  } catch {
    throw new ApiError(0, 'Network error – check your connection and try again.');
  }
  if (raw) {
    if (!res.ok) throw new ApiError(res.status, (await res.json().catch(() => ({}))).error || `Error ${res.status}`);
    return res;
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && state.user) { state.user = null; location.hash = '#/login'; }
    throw new ApiError(res.status, data.error || `Request failed (${res.status})`);
  }
  return data;
}

// ---- Safe templating: html`...` escapes every interpolation unless wrapped in raw().
const RAW = Symbol('raw');
export const raw = (s) => ({ [RAW]: String(s) });
export function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function render(v) {
  if (v === null || v === undefined || v === false) return '';
  if (Array.isArray(v)) return v.map(render).join('');
  if (typeof v === 'object' && v[RAW] !== undefined) return v[RAW];
  return esc(v);
}
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => { out += s + (i < vals.length ? render(vals[i]) : ''); });
  return raw(out);
}
export const toStr = (h) => (h && h[RAW] !== undefined ? h[RAW] : String(h));
export function mount(el, h) { el.innerHTML = toStr(h); }

export function safeUrl(u) {
  try { const url = new URL(u); return ['http:', 'https:'].includes(url.protocol) ? url.toString() : '#'; } catch { return '#'; }
}

// ---- Toasts
export function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  document.getElementById('toasts').appendChild(el);
  setTimeout(() => el.remove(), kind === 'error' ? 6000 : 3500);
}

// ---- Modal (side drawer by default)
export function openModal(content, { center = false, onClose } = {}) {
  const root = document.getElementById('modalRoot');
  root.innerHTML = `<div class="modal-bg ${center ? 'center' : ''}"><div class="modal ${center ? 'center' : ''}" role="dialog" aria-modal="true">
    <div class="row spread"><span></span><button class="btn ghost sm" data-close aria-label="Close">✕</button></div>
    <div class="modal-body">${toStr(content)}</div></div></div>`;
  const bg = root.firstElementChild;
  const close = () => { root.innerHTML = ''; document.removeEventListener('keydown', onKey); onClose && onClose(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  bg.addEventListener('click', (e) => { if (e.target === bg || e.target.closest('[data-close]')) close(); });
  return { el: bg.querySelector('.modal-body'), close };
}

export function confirmDialog(message, { okText = 'Confirm', danger = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const m = openModal(html`<h2>Please confirm</h2><p>${message}</p>
      <div class="row" style="justify-content:flex-end"><button class="btn" data-no>Cancel</button>
      <button class="btn ${danger ? 'danger' : 'primary'}" data-yes>${okText}</button></div>`,
    { center: true, onClose: () => { if (!done) resolve(false); } });
    m.el.querySelector('[data-no]').onclick = () => { done = true; resolve(false); m.close(); };
    m.el.querySelector('[data-yes]').onclick = () => { done = true; resolve(true); m.close(); };
  });
}

// ---- Formatting
export function money(n) { return n ? `$${Math.round(n / 1000)}k` : ''; }
export function salary(j) {
  if (!j.salary_min && !j.salary_max) return '';
  if (j.salary_min && j.salary_max && j.salary_min !== j.salary_max) return `${money(j.salary_min)}–${money(j.salary_max)}`;
  return money(j.salary_min || j.salary_max);
}
export function ago(d) {
  if (!d) return '';
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  const days = Math.round(s / 86400);
  return days < 60 ? `${days}d ago` : new Date(d).toLocaleDateString();
}
export function dateStr(d) { return d ? new Date(d).toLocaleString() : '—'; }
export function scoreColor(s) { return s >= 75 ? '#15803d' : s >= 55 ? '#1d4ed8' : s >= 40 ? '#b45309' : '#94a3b8'; }

export function formData(form) {
  const out = {};
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else if (el.type === 'radio') { if (el.checked) out[el.name] = el.value; } else out[el.name] = el.value;
  }
  return out;
}

export async function withBusy(btn, fn) {
  const prev = btn ? btn.innerHTML : '';
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span>'; }
  try { return await fn(); } finally { if (btn) { btn.disabled = false; btn.innerHTML = prev; } }
}

export function download(path, fallbackName) {
  return api(path, { raw: true }).then(async (res) => {
    const blob = await res.blob();
    const cd = res.headers.get('Content-Disposition') || '';
    const name = (cd.match(/filename="([^"]+)"/) || [])[1] || fallbackName;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  });
}

export const STATES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', PR: 'Puerto Rico', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming' };
