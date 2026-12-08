import { api, html, mount, toast, withBusy, ago, dateStr, confirmDialog, formData, state } from '../core.js';

const TABS = [['overview', 'Overview'], ['sources', 'Sources'], ['config', 'API configuration'], ['companies', 'Companies'], ['users', 'Users'], ['tasks', 'Tasks & logs']];

export async function adminView(main, { params, isCurrent }) {
  const tab = TABS.some(([k]) => k === params.tab) ? params.tab : 'overview';
  mount(main, html`<h1>Admin</h1>
    <div class="tabs" role="tablist">${TABS.map(([k, l]) => html`<button class="${k === tab ? 'active' : ''}" data-tab="${k}" role="tab">${l}</button>`)}</div>
    <div id="atab"><div class="empty"><span class="spinner"></span></div></div>`);
  main.querySelector('.tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) location.hash = `#/admin?tab=${b.dataset.tab}`;
  });
  const el = document.getElementById('atab');
  const fn = { overview, sources, config, companies, users, tasks }[tab];
  await fn(el, isCurrent);
}

async function runTask(type, btn, extra = {}) {
  await withBusy(btn, async () => {
    try {
      const r = await api('/admin/run', { method: 'POST', body: { type, ...extra } });
      toast(`Started “${type}” (task #${r.task.id}). See Tasks & logs.`, 'ok');
    } catch (ex) { toast(ex.message, 'error'); }
  });
}

async function overview(el, isCurrent) {
  const s = await api('/admin/stats');
  if (!isCurrent()) return;
  const byDay = Object.fromEntries(s.daily.map((d) => [String(d.day).slice(0, 10), d.n]));
  const days = Array.from({ length: 14 }, (_, i) => { const d = new Date(Date.now() - (13 - i) * 86400000).toISOString().slice(0, 10); return { day: d, n: byDay[d] || 0 }; });
  const max = Math.max(1, ...days.map((d) => d.n));
  const tcount = Object.fromEntries(s.tasks.map((t) => [t.status, t.n]));
  mount(el, html`
    <div class="stats">
      <div class="stat"><b>${s.users.total}</b><span>Users (${s.users.new7d} new / ${s.users.active7d} active this week)</span></div>
      <div class="stat"><b>${s.jobs.active.toLocaleString()}</b><span>Active jobs (${s.jobs.total.toLocaleString()} stored)</span></div>
      <div class="stat"><b>${s.jobs.new24h.toLocaleString()}</b><span>New jobs, last 24h</span></div>
      <div class="stat"><b>${s.companies.active}</b><span>Active company boards (${s.companies.invalid} invalid)</span></div>
    </div>
    <div class="grid2">
      <div class="card"><h2>Run now</h2>
        <p class="small muted">The full daily pipeline runs automatically. Use these to run steps on demand.</p>
        <div class="row">
          <button class="btn primary" data-run="daily">Full daily pipeline</button>
          <button class="btn" data-run="ingest">Discover jobs</button>
          <button class="btn" data-run="match_all">Re-match all profiles</button>
          <button class="btn" data-run="verify_links">Verify links</button>
          <button class="btn" data-run="alerts">Send alerts</button>
          <button class="btn" data-run="discover_companies">Find career pages (40)</button>
          <button class="btn" data-run="market_report">Save today's market report</button>
        </div>
        <hr>
        <div class="small">Tasks this week: ${tcount.done || 0} done · ${tcount.failed || 0} failed · ${(tcount.queued || 0) + (tcount.running || 0)} pending</div>
        <div class="small">Profiles: ${s.profiles.total} · Tracked applications: ${s.applications.total}</div>
        <div class="small">Links verified: ${s.jobs.verified.toLocaleString()} · closed/dead: ${s.jobs.dead.toLocaleString()} · found on 2+ sources (deduplicated): ${s.jobs.multi_source.toLocaleString()}</div>
      </div>
      <div class="card"><h2>New jobs per day (14 days)</h2>
        <div class="bars">${days.map((d) => html`<div style="height:${Math.round((d.n / max) * 100)}%" data-t="${d.day}: ${d.n}"></div>`)}</div>
        <h3 style="margin-top:1rem">Active jobs by source</h3>
        <div>${s.bySource.map((b) => html`<span class="chip">${b.source}: ${b.n.toLocaleString()}</span>`)}</div>
      </div>
    </div>`);
  el.querySelectorAll('[data-run]').forEach((b) => { b.onclick = () => runTask(b.dataset.run, b); });
}

async function sources(el, isCurrent) {
  const { sources: rows } = await api('/admin/sources');
  if (!isCurrent()) return;
  mount(el, html`<div class="card"><p class="small muted">Free sources need no setup. Keyed sources need a free API key in <a href="#/admin?tab=config">API configuration</a>.</p>
    <div class="table-wrap"><table><thead><tr><th>Source</th><th>Tier</th><th>Enabled</th><th>Last run</th><th>Last result</th><th>Runs / errors</th><th></th></tr></thead>
    <tbody>${rows.map((r) => html`<tr>
      <td><b>${r.label}</b><div class="tiny muted">${r.source}</div></td>
      <td>${r.tier === 'free' ? html`<span class="badge green">free</span>` : r.configured ? html`<span class="badge blue">key set</span>` : html`<span class="badge amber" title="Needs ${r.requires.join(', ')}">needs key</span>`}</td>
      <td><label class="check"><input type="checkbox" data-src="${r.source}" ${r.enabled ? 'checked' : ''}> ${r.enabled ? 'on' : 'off'}</label></td>
      <td class="small">${r.last_run_at ? ago(r.last_run_at) : 'never'}</td>
      <td class="small">${r.last_ok === null ? '—' : r.last_ok ? html`<span class="badge green">${r.last_count} jobs</span>` : html`<span class="badge red" title="${r.last_error || ''}">error</span> <span class="tiny muted">${(r.last_error || '').slice(0, 80)}</span>`}</td>
      <td class="small">${r.total_runs} / ${r.total_errors}</td>
      <td><button class="btn sm" data-ingest="${r.source}">Run</button></td></tr>`)}</tbody></table></div></div>`);
  el.querySelectorAll('[data-src]').forEach((c) => {
    c.onchange = async () => {
      try { await api(`/admin/sources/${c.dataset.src}`, { method: 'PATCH', body: { enabled: c.checked } }); toast('Saved', 'ok'); sources(el, isCurrent); } catch (ex) { toast(ex.message, 'error'); }
    };
  });
  el.querySelectorAll('[data-ingest]').forEach((b) => { b.onclick = () => runTask('ingest', b, { sources: [b.dataset.ingest] }); });
}

const HELP = {
  OPENAI_API_KEY: 'Optional (paid). Enables LLM re-ranking + summaries of top matches.',
  OPENAI_MODEL: 'Default gpt-4o-mini',
  ANTHROPIC_API_KEY: 'Optional (paid). Used instead of OpenAI when set.',
  ANTHROPIC_MODEL: 'Default claude-haiku-4-5',
  USAJOBS_API_KEY: 'Free key: developer.usajobs.gov/apirequest',
  USAJOBS_USER_AGENT: 'The email you registered the USAJOBS key with',
  ADZUNA_APP_ID: 'Free: developer.adzuna.com',
  ADZUNA_APP_KEY: 'Free: developer.adzuna.com',
  JOOBLE_API_KEY: 'Free: jooble.org/api/about',
  RAPIDAPI_KEY: 'JSearch on RapidAPI (free tier ~200 req/mo): Google for Jobs + LinkedIn + Indeed + ZipRecruiter listings',
  BRAVE_API_KEY: 'Brave Search API ($5 free credit/month ≈ 1,000 searches): finds LinkedIn, Indeed, Glassdoor & ZipRecruiter job links',
  JOBLINKS_MAX_QUERIES: 'Searches per daily run for job links (default 24 with Brave, 3 with SerpApi)',
  SERPAPI_KEY: 'SerpApi (free 100 searches/mo): Google for Jobs results, which include LinkedIn, Indeed, Glassdoor and company postings',
  CAREERJET_AFFID: 'Free affiliate id: careerjet.com/partners',
  FINDWORK_API_KEY: 'Free: findwork.dev/developers',
  THEMUSE_API_KEY: 'Optional free key: themuse.com/developers (raises rate limits)',
  SMTP_HOST: 'e.g. smtp-relay.brevo.com or smtp.resend.com (free tiers)',
  SMTP_PORT: '587 (STARTTLS) or 465 (TLS)',
  SMTP_USER: '', SMTP_PASS: '', SMTP_FROM: 'e.g. JobScout <alerts@yourdomain.com>',
};

async function config(el, isCurrent) {
  const { settings } = await api('/admin/settings');
  if (!isCurrent()) return;
  mount(el, html`<form class="card" id="cfg">
    <p class="small muted">Keys saved here are encrypted in the database and override environment variables. Leave a secret unchanged to keep it; clear the field to remove it.</p>
    <div class="grid2">${settings.map((s) => html`<div class="field"><label for="cfg-${s.key}">${s.key}
        ${s.configured ? html`<span class="badge green">${s.source}</span>` : html`<span class="badge">not set</span>`}</label>
      <input id="cfg-${s.key}" name="${s.key}" type="${s.secret ? 'password' : 'text'}" value="${s.value}" autocomplete="off" data-orig="${s.value}">
      <div class="hint">${HELP[s.key] || ''}</div></div>`)}</div>
    <div class="row"><button class="btn primary" type="submit">Save configuration</button>
      <button class="btn" type="button" id="testMail">Send test email to me</button></div></form>`);
  const f = document.getElementById('cfg');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const values = {};
    for (const [k, v] of Object.entries(formData(f))) {
      const orig = f.elements[k].dataset.orig;
      if (v !== orig) values[k] = v;
    }
    if (!Object.keys(values).length) { toast('No changes'); return; }
    try { await withBusy(f.querySelector('[type=submit]'), () => api('/admin/settings', { method: 'PUT', body: { values } })); toast('Configuration saved', 'ok'); config(el, isCurrent); } catch (ex) { toast(ex.message, 'error'); }
  });
  document.getElementById('testMail').onclick = (e) => withBusy(e.currentTarget, async () => {
    try { await api('/admin/test-email', { method: 'POST', body: { to: state.user.email } }); toast(`Test email sent to ${state.user.email}`, 'ok'); } catch (ex) { toast(ex.message, 'error'); }
  });
}

async function companies(el, isCurrent) {
  const { companies: rows } = await api('/admin/companies');
  if (!isCurrent()) return;
  mount(el, html`<div class="card"><p class="small muted">Users add companies through career-page discovery. Disable boards you don't want scanned; invalid boards were not reachable (e.g. 404).</p>
    <div class="table-wrap"><table><thead><tr><th>Company</th><th>ATS / token</th><th>Status</th><th>Jobs</th><th>Last scan</th><th>Added by</th><th></th></tr></thead>
    <tbody>${rows.map((c) => html`<tr data-id="${c.id}"><td><b>${c.name}</b></td><td class="small">${c.ats} / ${c.ats_token}</td>
      <td><select data-status style="width:auto">${['active', 'disabled', 'invalid'].map((s) => html`<option ${s === c.status ? 'selected' : ''}>${s}</option>`)}</select>
        ${c.last_error ? html`<div class="tiny muted">${c.last_error.slice(0, 80)}</div>` : ''}</td>
      <td>${c.jobs_found}</td><td class="small">${c.last_checked_at ? ago(c.last_checked_at) : '—'}</td><td class="small">${c.added_by_email || 'seed'}</td>
      <td><button class="btn sm danger" data-del>Delete</button></td></tr>`)}</tbody></table></div></div>`);
  el.querySelectorAll('[data-status]').forEach((s) => {
    s.onchange = async () => {
      try { await api(`/admin/companies/${s.closest('[data-id]').dataset.id}`, { method: 'PATCH', body: { status: s.value } }); toast('Saved', 'ok'); } catch (ex) { toast(ex.message, 'error'); }
    };
  });
  el.querySelectorAll('[data-del]').forEach((b) => {
    b.onclick = async () => {
      if (!(await confirmDialog('Delete this company board? Its existing jobs stay until they expire.', { okText: 'Delete', danger: true }))) return;
      await api(`/admin/companies/${b.closest('[data-id]').dataset.id}`, { method: 'DELETE' });
      toast('Deleted'); companies(el, isCurrent);
    };
  });
}

async function users(el, isCurrent) {
  const { users: rows } = await api('/admin/users');
  if (!isCurrent()) return;
  mount(el, html`<div class="card"><div class="table-wrap"><table><thead><tr><th>User</th><th>Role</th><th>Status</th><th>Profiles</th><th>Tracked</th><th>Joined</th><th>Last login</th><th></th></tr></thead>
    <tbody>${rows.map((u) => html`<tr data-id="${u.id}"><td><b>${u.name}</b><div class="tiny muted">${u.email}</div></td>
      <td>${u.role === 'admin' ? html`<span class="badge blue">admin</span>` : 'user'}</td>
      <td>${u.is_active ? html`<span class="badge green">active</span>` : html`<span class="badge red">disabled</span>`}</td>
      <td>${u.profiles}</td><td>${u.applications}</td><td class="small">${dateStr(u.created_at)}</td><td class="small">${u.last_login_at ? ago(u.last_login_at) : '—'}</td>
      <td>${u.id === state.user.id ? html`<span class="tiny muted">you</span>` : html`
        <button class="btn sm" data-role="${u.role === 'admin' ? 'user' : 'admin'}">${u.role === 'admin' ? 'Make user' : 'Make admin'}</button>
        <button class="btn sm ${u.is_active ? 'danger' : ''}" data-active="${u.is_active ? 'false' : 'true'}">${u.is_active ? 'Disable' : 'Enable'}</button>`}</td></tr>`)}</tbody></table></div></div>`);
  el.querySelectorAll('[data-role],[data-active]').forEach((b) => {
    b.onclick = async () => {
      const id = b.closest('[data-id]').dataset.id;
      const body = b.dataset.role ? { role: b.dataset.role } : { is_active: b.dataset.active === 'true' };
      try { await api(`/admin/users/${id}`, { method: 'PATCH', body }); toast('Updated', 'ok'); users(el, isCurrent); } catch (ex) { toast(ex.message, 'error'); }
    };
  });
}

async function tasks(el, isCurrent) {
  const [{ tasks: rows }, { audit }] = await Promise.all([api('/admin/tasks'), api('/admin/audit')]);
  if (!isCurrent()) return;
  const badge = (s) => html`<span class="badge ${s === 'done' ? 'green' : s === 'failed' ? 'red' : s === 'running' ? 'blue' : 'amber'}">${s}</span>`;
  mount(el, html`<div class="card"><div class="row spread"><h2 style="margin:0">Background tasks</h2><button class="btn sm" id="refreshT">Refresh</button></div>
    <div class="table-wrap"><table><thead><tr><th>#</th><th>Type</th><th>Status</th><th>Created</th><th>Duration</th><th>Result / error</th></tr></thead>
    <tbody>${rows.map((t) => html`<tr><td>${t.id}</td><td>${t.type}</td><td>${badge(t.status)}${t.attempts > 1 ? html` <span class="tiny">try ${t.attempts}</span>` : ''}</td>
      <td class="small">${dateStr(t.created_at)}</td>
      <td class="small">${t.started_at && t.finished_at ? `${Math.round((new Date(t.finished_at) - new Date(t.started_at)) / 1000)}s` : t.status === 'running' ? 'running…' : '—'}</td>
      <td class="small">${t.error ? html`<span style="color:var(--red)">${t.error}</span>` : html`<details><summary>view</summary><pre class="tiny" style="white-space:pre-wrap;max-width:520px">${JSON.stringify(t.result, null, 1)}</pre></details>`}</td></tr>`)}</tbody></table></div></div>
    <div class="card" style="margin-top:1rem"><h2>Audit log</h2><div class="table-wrap"><table><thead><tr><th>When</th><th>User</th><th>Action</th><th>Details</th></tr></thead>
    <tbody>${audit.map((a) => html`<tr><td class="small">${dateStr(a.created_at)}</td><td class="small">${a.email || '—'}</td><td>${a.action}</td><td class="tiny">${JSON.stringify(a.details)}</td></tr>`)}</tbody></table></div></div>`);
  document.getElementById('refreshT').onclick = () => tasks(el, isCurrent);
}
