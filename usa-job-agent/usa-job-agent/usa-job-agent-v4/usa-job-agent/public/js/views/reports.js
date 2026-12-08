import { api, html, mount, toast, download, STATES, formData, ago } from '../core.js';
import { portalLinks } from '../portals.js';

const fmt = (n) => (n == null ? '—' : Number(n).toLocaleString());
const money = (n) => (n ? `$${Math.round(n / 1000)}k` : '—');
const pct = (n, t) => (t ? `${Math.round((n / t) * 1000) / 10}%` : '0%');

function barTable(title, rows, total, { key = 'key', label = (r) => r[key], link, limit = 15, showSalary = false, id } = {}) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  const shown = rows.slice(0, limit);
  return html`<div class="card rcard" ${id ? html`id="${id}"` : ''}>
    <div class="row spread"><h2 style="margin:0">${title}</h2><span class="tiny muted">${rows.length} segments</span></div>
    <table class="rtable"><thead><tr><th>${title.replace(/^By /, '')}</th><th class="num">Jobs</th><th class="num">%</th><th class="num">New 24h</th>${showSalary ? html`<th class="num">Avg pay</th>` : ''}</tr></thead>
    <tbody>${shown.map((r) => html`<tr>
      <td><div class="rbar"><span style="width:${Math.max(2, Math.round((r.n / max) * 100))}%"></span></div>
        ${link ? html`<a href="${link(r)}">${label(r)}</a>` : html`<span>${label(r)}</span>`}</td>
      <td class="num"><b>${fmt(r.n)}</b></td><td class="num muted">${pct(r.n, total)}</td><td class="num">${r.new24h != null ? fmt(r.new24h) : ''}</td>
      ${showSalary ? html`<td class="num">${money(r.avg_salary)}</td>` : ''}</tr>`)}</tbody></table>
    ${rows.length > limit ? html`<button class="btn sm ghost" data-more="${id}">Show all ${rows.length}</button>` : ''}
  </div>`;
}

export async function reportsView(main, { params, isCurrent }) {
  const tab = params.tab === 'daily' ? 'daily' : 'live';
  const facets = await api('/jobs/facets');
  if (!isCurrent()) return;
  mount(main, html`
    <div class="row spread" style="margin-bottom:.5rem"><div><h1 style="margin:0">US Job Market Report</h1>
      <p class="muted small" style="margin:0">Every active US job we track, split by niche, state, company, industry, seniority, pay and source. Search any role, e.g. “AI engineer”.</p></div></div>
    <div class="tabs"><button class="${tab === 'live' ? 'active' : ''}" data-tab="live">Live report</button><button class="${tab === 'daily' ? 'active' : ''}" data-tab="daily">Daily reports</button></div>
    <div id="rbody"></div>`);
  main.querySelector('.tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b) location.hash = `#/reports?tab=${b.dataset.tab}`;
  });
  const body = document.getElementById('rbody');
  if (tab === 'daily') return dailyTab(body, isCurrent);

  mount(body, html`<form id="rform" class="card rfilters">
      <div class="field" style="flex:2;min-width:220px"><label for="r-q">Role / keywords</label><input id="r-q" name="q" type="search" placeholder="e.g. AI engineer, nurse, data analyst"></div>
      <div class="field"><label for="r-cat">Niche</label><select id="r-cat" name="category"><option value="">All niches</option>${facets.categories.map((c) => html`<option value="${c.key}">${c.key}</option>`)}</select></div>
      <div class="field"><label for="r-state">State</label><select id="r-state" name="state"><option value="">All states</option>${Object.entries(STATES).map(([k, n]) => html`<option value="${k}">${n}</option>`)}</select></div>
      <div class="field"><label for="r-ind">Industry</label><select id="r-ind" name="industry"><option value="">All industries</option>${facets.industries.map((c) => html`<option value="${c.key}">${c.key}</option>`)}</select></div>
      <div class="field"><label for="r-wp">Workplace</label><select id="r-wp" name="workplace"><option value="">Any</option><option value="remote">Remote</option><option value="hybrid">Hybrid</option><option value="onsite">On-site</option></select></div>
      <div class="field"><label for="r-exp">Seniority</label><select id="r-exp" name="experience"><option value="">Any</option><option value="internship">Internship</option><option value="entry">Entry</option><option value="mid">Mid</option><option value="senior">Senior</option><option value="lead">Lead+</option></select></div>
      <div class="field"><label for="r-posted">Posted within</label><select id="r-posted" name="posted_within"><option value="">Any time</option><option value="1">24 hours</option><option value="7">7 days</option><option value="30">30 days</option></select></div>
      <div class="field" style="align-self:flex-end"><button class="btn primary" type="submit">Update</button></div>
    </form>
    <div class="row" style="margin:.6rem 0"><span id="rmeta" class="small muted"></span><span class="right"></span>
      <button class="btn sm" id="rx">Download Excel</button><button class="btn sm" id="rc">Download CSV</button>
      <a class="btn sm" id="rjobs" href="#/dashboard">See these jobs →</a></div>
    <div id="rportals"></div>
    <div id="rout"><div class="empty"><span class="spinner"></span></div></div>`);

  const form = document.getElementById('rform');
  for (const el of form.elements) if (el.name && params[el.name]) el.value = params[el.name];
  const qs = () => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries(formData(form))) if (v) q.set(k, v);
    return q.toString();
  };

  async function load() {
    const out = document.getElementById('rout');
    out.innerHTML = '<div class="empty"><span class="spinner"></span> Crunching the numbers…</div>';
    const q = qs();
    history.replaceState(null, '', `#/reports?${q}`);
    document.getElementById('rjobs').href = `#/dashboard?profile=all&${q}`;
    const fd = formData(form);
    mount(document.getElementById('rportals'), portalLinks(fd.q, fd.state ? STATES[fd.state] : fd.workplace === 'remote' ? 'Remote' : 'United States', fd.posted_within ? Number(fd.posted_within) : null, { title: 'Compare on other job sites' }));
    let r;
    try { r = await api(`/reports/market?${q}`); } catch (e) { mount(out, html`<div class="alert error">${e.message}</div>`); return; }
    if (!isCurrent()) return;
    const t = r.totals;
    document.getElementById('rmeta').textContent = `Generated ${ago(r.generatedAt)} · ${q ? 'filtered' : 'all active US jobs'}`;
    const dmax = Math.max(1, ...r.daily.map((d) => d.n));
    const link = (k, v) => `#/reports?${new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(q)), [k]: v })}`;
    if (!t.total) { mount(out, html`<div class="card empty"><b>No jobs match</b>Try a broader search.</div>`); return; }
    mount(out, html`
      <div class="stats stats6">
        <div class="stat"><b>${fmt(t.total)}</b><span>Active jobs</span></div>
        <div class="stat"><b>${fmt(t.new24h)}</b><span>New in 24h (${fmt(t.new7d)} in 7d)</span></div>
        <div class="stat"><b>${fmt(t.companies)}</b><span>Companies hiring</span></div>
        <div class="stat"><b>${fmt(t.states)}</b><span>States</span></div>
        <div class="stat"><b>${pct(t.remote, t.total)}</b><span>Remote (${fmt(t.remote)})</span></div>
        <div class="stat"><b>${money(t.median_salary)}</b><span>Median pay (${pct(t.with_salary, t.total)} list pay)</span></div>
      </div>
      <div class="card" style="margin-bottom:.9rem"><h2>New postings per day (30 days)</h2>
        <div class="bars tall">${r.daily.map((d) => html`<div style="height:${Math.round((d.n / dmax) * 100)}%" data-t="${d.day}: ${d.n}"></div>`)}</div></div>
      <div class="rgrid">
        ${barTable('By niche', r.byCategory, t.total, { link: (x) => link('category', x.key), showSalary: true, limit: 30, id: 'sec-cat' })}
        ${barTable('By state', r.byState, t.total, { label: (x) => x.name, link: (x) => (STATES[x.key] ? link('state', x.key) : '#'), showSalary: true, limit: 20, id: 'sec-state' })}
        ${barTable('By company', r.byCompany, t.total, { link: (x) => `#/dashboard?profile=all&company=${encodeURIComponent(x.key)}`, showSalary: true, limit: 20, id: 'sec-company' })}
        ${barTable('By industry', r.byIndustry, t.total, { link: (x) => link('industry', x.key), showSalary: true, limit: 25, id: 'sec-ind' })}
        ${barTable('By city', r.byCity, t.total, { limit: 15, id: 'sec-city' })}
        ${barTable('Top skills mentioned', r.skills, t.total, { limit: 20, id: 'sec-skills' })}
        ${barTable('Top job titles', r.topTitles, t.total, { link: (x) => link('q', x.key), limit: 15, id: 'sec-titles' })}
        ${barTable('By seniority', r.byExperience, t.total, { showSalary: true, id: 'sec-exp' })}
        ${barTable('By salary band', r.bySalary, t.total, { limit: 10, id: 'sec-sal' })}
        ${barTable('By workplace', r.byWorkplace, t.total, { id: 'sec-wp' })}
        ${barTable('By employment type', r.byEmploymentType, t.total, { id: 'sec-type' })}
        ${barTable('By source', r.bySource, t.total, { limit: 20, id: 'sec-src' })}
      </div>`);
    out.querySelectorAll('[data-more]').forEach((b) => {
      b.onclick = () => {
        const map = { 'sec-cat': ['By niche', r.byCategory, { link: (x) => link('category', x.key), showSalary: true }], 'sec-state': ['By state', r.byState, { label: (x) => x.name, link: (x) => (STATES[x.key] ? link('state', x.key) : '#'), showSalary: true }],
          'sec-company': ['By company', r.byCompany, { link: (x) => `#/dashboard?profile=all&company=${encodeURIComponent(x.key)}`, showSalary: true }], 'sec-ind': ['By industry', r.byIndustry, { showSalary: true }],
          'sec-city': ['By city', r.byCity, {}], 'sec-skills': ['Top skills mentioned', r.skills, {}], 'sec-titles': ['Top job titles', r.topTitles, {}], 'sec-src': ['By source', r.bySource, {}] };
        const [title, rows, o] = map[b.dataset.more] || [];
        if (!title) return;
        const card = document.getElementById(b.dataset.more);
        const tmp = document.createElement('div');
        mount(tmp, barTable(title, rows, t.total, { ...o, limit: 1000, id: b.dataset.more }));
        card.replaceWith(tmp.firstElementChild);
      };
    });
  }

  form.addEventListener('submit', (e) => { e.preventDefault(); load(); });
  form.addEventListener('change', (e) => { if (e.target.tagName === 'SELECT') load(); });
  const exp = (f) => (e) => {
    const b = e.currentTarget; b.disabled = true;
    download(`/reports/market/export?format=${f}&${qs()}`, `us-job-market-report.${f}`).then(() => toast('Report downloaded', 'ok')).catch((x) => toast(x.message, 'error')).finally(() => { b.disabled = false; });
  };
  document.getElementById('rx').onclick = exp('xlsx');
  document.getElementById('rc').onclick = exp('csv');
  await load();
}

async function dailyTab(body, isCurrent) {
  const { reports } = await api('/reports/daily');
  if (!isCurrent()) return;
  if (!reports.length) {
    mount(body, html`<div class="card empty"><b>No daily reports yet</b>A snapshot is saved after each daily discovery run. Admins can create one now from Admin → Overview.</div>`);
    return;
  }
  mount(body, html`<div class="grid2" style="grid-template-columns:300px 1fr;align-items:start">
    <div class="card" style="padding:.5rem"><table class="rtable"><thead><tr><th>Day</th><th class="num">Jobs</th><th class="num">New</th></tr></thead>
      <tbody>${reports.map((r, i) => html`<tr class="clickable" data-day="${r.day}"><td>${r.day}${i === 0 ? html` <span class="badge blue">latest</span>` : ''}</td><td class="num">${fmt(r.total)}</td><td class="num">${fmt(r.new24h)}</td></tr>`)}</tbody></table></div>
    <div id="dsnap"></div></div>`);
  const showDay = async (day) => {
    const el = document.getElementById('dsnap');
    el.innerHTML = '<div class="empty"><span class="spinner"></span></div>';
    const s = await api(`/reports/daily/${day}`);
    const t = s.totals;
    const prevCat = Object.fromEntries(((s.previous && s.previous.byCategory) || []).map((c) => [c.key, c.n]));
    const prevTotal = s.previous ? s.previous.totals.total : null;
    const delta = (n, p) => (p == null ? '' : n - p >= 0 ? html`<span class="up">▲ ${fmt(n - p)}</span>` : html`<span class="down">▼ ${fmt(p - n)}</span>`);
    mount(el, html`<div class="card">
      <div class="row spread"><h2 style="margin:0">Report for ${s.day}</h2>
        <div class="row"><button class="btn sm" id="dx">Excel</button><button class="btn sm" id="dc">CSV</button></div></div>
      <p class="small muted">${s.previous ? `Compared with ${s.previous.day}` : 'First report — no comparison yet'}</p>
      <div class="stats"><div class="stat"><b>${fmt(t.total)}</b><span>Active jobs ${delta(t.total, prevTotal)}</span></div>
        <div class="stat"><b>${fmt(t.new24h)}</b><span>New in 24h</span></div><div class="stat"><b>${fmt(t.companies)}</b><span>Companies</span></div>
        <div class="stat"><b>${money(t.median_salary)}</b><span>Median pay</span></div></div>
      <table class="rtable"><thead><tr><th>Niche</th><th class="num">Jobs</th><th class="num">Change</th><th class="num">New 24h</th><th class="num">Avg pay</th></tr></thead>
      <tbody>${s.byCategory.map((c) => html`<tr><td>${c.key}</td><td class="num"><b>${fmt(c.n)}</b></td><td class="num">${delta(c.n, prevCat[c.key])}</td><td class="num">${fmt(c.new24h)}</td><td class="num">${money(c.avg_salary)}</td></tr>`)}</tbody></table>
      <h3 style="margin-top:1rem">Top states</h3><div>${s.byState.slice(0, 15).map((x) => html`<span class="chip">${x.name}: ${fmt(x.n)}</span>`)}</div>
      <h3 style="margin-top:.8rem">Top industries</h3><div>${s.byIndustry.slice(0, 12).map((x) => html`<span class="chip">${x.key}: ${fmt(x.n)}</span>`)}</div>
      <h3 style="margin-top:.8rem">Top companies</h3><div>${s.byCompany.slice(0, 20).map((x) => html`<span class="chip">${x.key}: ${fmt(x.n)}</span>`)}</div>
    </div>`);
    document.getElementById('dx').onclick = () => download(`/reports/daily/${day}/export?format=xlsx`, 'report.xlsx').catch((x) => toast(x.message, 'error'));
    document.getElementById('dc').onclick = () => download(`/reports/daily/${day}/export?format=csv`, 'report.csv').catch((x) => toast(x.message, 'error'));
  };
  body.querySelectorAll('[data-day]').forEach((tr) => { tr.onclick = () => showDay(tr.dataset.day); });
  await showDay(reports[0].day);
}
