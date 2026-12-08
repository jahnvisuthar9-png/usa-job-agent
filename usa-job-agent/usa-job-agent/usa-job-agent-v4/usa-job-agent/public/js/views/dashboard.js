import { api, html, mount, salary, ago, safeUrl, toast, download, STATES, formData } from '../core.js';
import { showJob, linkBadge, scoreRing, setStatus, statusLabel } from './jobdetail.js';
import { portalLinks } from '../portals.js';

const DEFAULTS = { sort: '', page: '1' };

export async function dashboardView(main, { params, isCurrent }) {
  const [{ profiles }, facets] = await Promise.all([api('/profiles'), api('/jobs/facets')]);
  if (!isCurrent()) return;
  const filters = { ...DEFAULTS, ...params };
  if (filters.profile === undefined && profiles.length) filters.profile = String(profiles[0].id);
  if (filters.profile === 'all') delete filters.profile;

  const t = facets.totals;
  const last = facets.lastRun;
  mount(main, html`
  ${!profiles.length ? html`<div class="alert info">Create a <a href="#/profiles?new=1">search profile</a> to get AI match scores, ranking and daily alerts. Until then you’re browsing all jobs.</div>` : ''}
  ${t.active === 0 ? html`<div class="alert warn">The job database is still filling up — the first discovery run takes a few minutes after launch. Refresh shortly.</div>` : ''}
  <div class="stats">
    <div class="stat"><b>${t.active.toLocaleString()}</b><span>Active US jobs</span></div>
    <div class="stat"><b>${t.new24h.toLocaleString()}</b><span>New in last 24h</span></div>
    <div class="stat"><b>${t.verified.toLocaleString()}</b><span>Verified links</span></div>
    <div class="stat"><b>${t.remote.toLocaleString()}</b><span>Remote roles</span></div>
  </div>
  <div class="dash">
    <aside class="card filters ${window.innerWidth <= 1000 ? 'collapsed' : ''}" id="filters">
      <div class="row spread"><h2 style="margin:0">Filters</h2><div class="row" style="gap:.3rem"><button class="btn sm filter-toggle" id="toggleF">Show / hide</button><button class="btn ghost sm" id="resetF">Reset</button></div></div>
      <form id="fform" class="filter-body" style="margin-top:.7rem">
        <div class="field"><label for="f-profile">Match against profile</label>
          <select id="f-profile" name="profile"><option value="all">— All jobs (no matching) —</option>
          ${profiles.map((p) => html`<option value="${p.id}">${p.name} (${p.match_count})</option>`)}</select></div>
        <div class="field"><label for="f-q">Keywords</label><input id="f-q" name="q" type="search" placeholder="e.g. data engineer python"></div>
        <div class="field"><label for="f-cat">Niche</label><select id="f-cat" name="category"><option value="">All niches</option>
          ${(facets.categories || []).map((c) => html`<option value="${c.key}">${c.key} (${c.n})</option>`)}</select></div>
        <div class="field"><label for="f-ind">Industry</label><select id="f-ind" name="industry"><option value="">All industries</option>
          ${(facets.industries || []).map((c) => html`<option value="${c.key}">${c.key} (${c.n})</option>`)}</select></div>
        <div class="field"><label for="f-state">State</label><select id="f-state" name="state"><option value="">Any state</option>
          ${facets.states.map((s) => html`<option value="${s.state}">${STATES[s.state] || s.state} (${s.n})</option>`)}</select></div>
        <div class="field"><label for="f-workplace">Workplace</label><select id="f-workplace" name="workplace">
          <option value="">Any</option><option value="remote">Remote</option><option value="hybrid">Hybrid</option><option value="onsite">On-site</option></select></div>
        <div class="field"><label for="f-posted">Posted within</label><select id="f-posted" name="posted_within">
          <option value="">Any time</option><option value="1">24 hours</option><option value="3">3 days</option><option value="7">7 days</option><option value="14">14 days</option><option value="30">30 days</option></select></div>
        <div class="field"><label for="f-exp">Experience</label><select id="f-exp" name="experience">
          <option value="">Any</option><option value="internship">Internship</option><option value="entry">Entry</option><option value="mid">Mid</option><option value="senior">Senior</option><option value="lead">Lead / Principal</option></select></div>
        <div class="field"><label for="f-sal">Minimum salary</label><select id="f-sal" name="min_salary">
          <option value="">Any</option>${[50, 75, 100, 125, 150, 175, 200, 250].map((k) => html`<option value="${k * 1000}">$${k}k+</option>`)}</select></div>
        <div class="field"><label for="f-score">Minimum match score</label><select id="f-score" name="min_score">
          <option value="">Any</option><option value="50">50+</option><option value="60">60+</option><option value="70">70+</option><option value="80">80+</option></select></div>
        <div class="field"><label for="f-company">Company</label><input id="f-company" name="company" type="text" list="companyList" placeholder="Any company">
          <datalist id="companyList">${facets.companies.map((c) => html`<option value="${c.company}">`)}</datalist></div>
        <div class="field"><label for="f-source">Source</label><select id="f-source" name="source"><option value="">Any source</option>
          ${facets.sources.map((s) => html`<option value="${s.source}">${s.source} (${s.n})</option>`)}</select></div>
        <div class="field"><label for="f-app">My status</label><select id="f-app" name="app_status">
          <option value="">Show all</option><option value="none">Not tracked yet</option><option value="any">Tracked</option><option value="saved">Saved</option><option value="applied">Applied</option></select></div>
        <label class="check"><input type="checkbox" name="verified"> Verified links only</label>
        <label class="check"><input type="checkbox" name="has_salary"> Salary listed</label>
        <label class="check"><input type="checkbox" name="include_hidden"> Include hidden jobs</label>
      </form>
      <p class="tiny muted filter-foot" style="margin-top:1rem">${last ? `Last discovery run ${ago(last.at)}${last.inserted != null ? ` · ${last.inserted} new jobs` : ''}.` : 'Discovery runs daily.'}</p>
    </aside>
    <section>
      <div class="toolbar">
        <b id="count" aria-live="polite"></b>
        <select id="sort" aria-label="Sort" style="width:auto" class="right">
          <option value="">Best order</option><option value="match">Best match</option><option value="newest">Newest</option>
          <option value="salary">Highest salary</option><option value="company">Company A–Z</option><option value="relevance">Keyword relevance</option></select>
        <button class="btn sm" id="expCsv">Export CSV</button>
        <button class="btn sm" id="expXlsx">Export Excel</button>
      </div>
      <div id="portals"></div>
      <div id="jobs" class="jobs"></div>
      <div id="pager" class="pager"></div>
    </section>
  </div>`);

  const form = document.getElementById('fform');
  // Restore filter values from URL
  for (const el of form.elements) {
    if (!el.name) continue;
    if (el.type === 'checkbox') el.checked = filters[el.name] === 'true';
    else if (filters[el.name] !== undefined) el.value = filters[el.name];
  }
  if (!filters.profile) form.elements.profile.value = 'all';
  document.getElementById('sort').value = filters.sort || '';

  function queryString(extra = {}) {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...filters, ...extra })) if (v !== '' && v !== undefined && v !== 'false') q.set(k, v);
    return q.toString();
  }

  async function load() {
    const box = document.getElementById('jobs');
    box.innerHTML = '<div class="empty"><span class="spinner"></span></div>';
    history.replaceState(null, '', `#/dashboard?${queryString({ profile: filters.profile || 'all' })}`);
    let data;
    try { data = await api(`/jobs?${queryString()}`); } catch (e) { mount(box, html`<div class="alert error">${e.message}</div>`); return; }
    if (!isCurrent()) return;
    document.getElementById('count').textContent = `${data.total.toLocaleString()} job${data.total === 1 ? '' : 's'}`;
    if (!data.jobs.length) {
      mount(box, html`<div class="card empty"><b>No jobs match these filters</b>${filters.profile ? 'Try lowering the minimum score, widening locations in your profile, or switch to “All jobs”.' : 'Try removing a filter.'}</div>`);
    } else {
      mount(box, html`${data.jobs.map(jobCard)}`);
    }
    renderPager(data);
    renderPortals();
  }

  function renderPortals() {
    const prof = profiles.find((p) => String(p.id) === String(filters.profile));
    const q = filters.q || (prof && (prof.titles || [])[0]) || '';
    const loc = filters.state ? (STATES[filters.state] || filters.state) : filters.workplace === 'remote' ? 'Remote' : 'United States';
    mount(document.getElementById('portals'), portalLinks(q, loc, filters.posted_within ? Number(filters.posted_within) : null));
  }

  function jobCard(j) {
    const s = j.ai_score ?? j.score;
    return html`<article class="job" data-id="${j.id}">
      ${s != null ? scoreRing(s, j.ai_score != null ? 'AI' : 'match') : ''}
      <div class="main">
        <h3><a href="#" data-act="open">${j.title}</a></h3>
        <div class="meta"><b style="color:var(--ink-2)">${j.company}</b><span>📍 ${j.location || 'United States'}</span>
          ${salary(j) ? html`<span>💵 ${salary(j)}</span>` : ''}<span>🕒 ${ago(j.posted_at || j.first_seen_at)}</span></div>
        <div class="row" style="gap:.35rem">${linkBadge(j)}
          ${j.workplace && j.workplace !== 'unknown' ? html`<span class="badge blue">${j.workplace}</span>` : ''}
          ${j.category && j.category !== 'Other' ? html`<span class="badge">${j.category}</span>` : ''}
          ${(j.sources || []).filter((s) => s.endsWith('-link')).map((s) => html`<span class="badge amber">${s.replace('-link', '').replace(/^./, (c) => c.toUpperCase())} link</span>`)}
          ${j.app_status ? html`<span class="badge amber">${statusLabel(j.app_status)}</span>` : ''}
          ${(j.sources || []).length > 1 ? html`<span class="badge" title="${j.sources.join(', ')}">${j.sources.length} sources</span>` : ''}</div>
        ${j.reasons && j.reasons.length ? html`<div style="margin-top:.4rem">${j.reasons.slice(0, 4).map((r) => html`<span class="chip">${r}</span>`)}</div>` : ''}
        ${j.ai_summary ? html`<div class="small" style="margin-top:.2rem">🤖 ${j.ai_summary}</div>` : html`<p class="snippet">${j.snippet}</p>`}
        <div class="actions">
          <a class="btn sm primary" href="${safeUrl(j.apply_url || j.url)}" target="_blank" rel="noopener noreferrer">Apply ↗</a>
          ${j.app_status ? '' : html`<button class="btn sm" data-act="save">☆ Save</button>`}
          ${j.app_status === 'applied' ? '' : html`<button class="btn sm" data-act="applied">✓ Mark applied</button>`}
          <button class="btn sm" data-act="open">Details</button>
          <button class="btn sm ghost" data-act="hide">${j.hidden ? 'Unhide' : 'Hide'}</button>
        </div>
      </div></article>`;
  }

  function renderPager(d) {
    const p = document.getElementById('pager');
    if (d.pages <= 1) { p.innerHTML = ''; return; }
    mount(p, html`<button class="btn sm" data-page="${d.page - 1}" ${d.page <= 1 ? 'disabled' : ''}>← Prev</button>
      <span class="small muted">Page ${d.page} of ${d.pages}</span>
      <button class="btn sm" data-page="${d.page + 1}" ${d.page >= d.pages ? 'disabled' : ''}>Next →</button>`);
  }

  let debounce;
  form.addEventListener('input', (e) => {
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      const fd = formData(form);
      for (const [k, v] of Object.entries(fd)) filters[k] = v === true ? 'true' : v === false ? '' : v;
      if (filters.profile === 'all') delete filters.profile;
      filters.page = '1';
      load();
    }, e.target.type === 'search' || e.target.type === 'text' ? 400 : 0);
  });
  form.addEventListener('submit', (e) => e.preventDefault());
  document.getElementById('toggleF').onclick = () => document.getElementById('filters').classList.toggle('collapsed');
  document.getElementById('resetF').onclick = () => { location.hash = `#/dashboard?profile=${filters.profile || 'all'}&r=${Date.now()}`; };
  document.getElementById('sort').onchange = (e) => { filters.sort = e.target.value; filters.page = '1'; load(); };
  document.getElementById('pager').addEventListener('click', (e) => {
    const b = e.target.closest('[data-page]');
    if (!b) return;
    filters.page = b.dataset.page;
    load();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
  document.getElementById('jobs').addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]');
    if (!act) return;
    const id = Number(act.closest('[data-id]').dataset.id);
    const a = act.dataset.act;
    if (a === 'open') { e.preventDefault(); showJob(id, { onChange: load }); return; }
    try {
      if (a === 'save') await setStatus(id, 'saved');
      if (a === 'applied') await setStatus(id, 'applied');
      if (a === 'hide') {
        const hidden = act.textContent.trim() === 'Unhide';
        await api(`/jobs/${id}/hide`, { method: hidden ? 'DELETE' : 'POST' });
        toast(hidden ? 'Restored' : 'Hidden from your results');
      }
      load();
    } catch (ex) { toast(ex.message, 'error'); }
  });
  const exp = (fmt) => (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    download(`/jobs/export?format=${fmt}&${queryString({ page: '' })}`, `usa-jobs.${fmt}`)
      .then(() => toast('Export downloaded', 'ok'))
      .catch((ex) => toast(ex.message, 'error'))
      .finally(() => { b.disabled = false; });
  };
  document.getElementById('expCsv').onclick = exp('csv');
  document.getElementById('expXlsx').onclick = exp('xlsx');
  await load();
}
