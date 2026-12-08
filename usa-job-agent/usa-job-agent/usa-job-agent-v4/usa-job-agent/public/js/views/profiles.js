import { api, html, mount, formData, withBusy, toast, confirmDialog, ago } from '../core.js';
import { refreshMe } from '../main.js';

const listToText = (a) => (a || []).join(', ');

function profileForm(p = {}) {
  const sel = (v, opt) => (v === opt ? 'selected' : '');
  return html`
  <form id="pform" class="card" novalidate>
    <h2>${p.id ? `Edit “${p.name}”` : 'New search profile'}</h2>
    <p class="muted small">A profile describes the jobs you want. Each profile gets its own ranked matches and alerts. Separate entries with commas.</p>
    <div id="perr"></div>
    <div class="grid2">
      <div class="field"><label for="p-name">Profile name *</label><input id="p-name" name="name" type="text" required maxlength="80" value="${p.name || ''}" placeholder="e.g. Senior Backend Roles"></div>
      <div class="field"><label for="p-titles">Target job titles *</label><input id="p-titles" name="titles" type="text" value="${listToText(p.titles)}" placeholder="Software Engineer, Backend Engineer"></div>
      <div class="field"><label for="p-skills">Skills</label><input id="p-skills" name="skills" type="text" value="${listToText(p.skills)}" placeholder="Python, Go, AWS, PostgreSQL"></div>
      <div class="field"><label for="p-keywords">Other keywords <span class="hint">(industry, domain)</span></label><input id="p-keywords" name="keywords" type="text" value="${listToText(p.keywords)}" placeholder="fintech, payments"></div>
      <div class="field"><label for="p-locations">Preferred locations <span class="hint">(states, cities, or “Remote”; blank = anywhere in US)</span></label><input id="p-locations" name="locations" type="text" value="${listToText(p.locations)}" placeholder="California, New York, Remote"></div>
      <div class="field"><label for="p-exclude">Exclude titles containing</label><input id="p-exclude" name="exclude_keywords" type="text" value="${listToText(p.exclude_keywords)}" placeholder="intern, manager, clearance"></div>
      <div class="field"><label for="p-remote">Remote preference</label><select id="p-remote" name="remote_pref">
        <option value="any" ${sel(p.remote_pref, 'any')}>Any</option><option value="remote" ${sel(p.remote_pref, 'remote')}>Remote only</option>
        <option value="hybrid" ${sel(p.remote_pref, 'hybrid')}>Prefer hybrid</option><option value="onsite" ${sel(p.remote_pref, 'onsite')}>On-site only</option></select></div>
      <div class="field"><label for="p-exp">Experience level</label><select id="p-exp" name="experience_level">
        ${['any', 'internship', 'entry', 'mid', 'senior', 'lead'].map((l) => html`<option value="${l}" ${sel(p.experience_level || 'any', l)}>${l === 'any' ? 'Any' : l[0].toUpperCase() + l.slice(1)}</option>`)}</select></div>
      <div class="field"><label for="p-sal">Minimum salary (USD/year)</label><input id="p-sal" name="min_salary" type="number" min="0" step="5000" value="${p.min_salary || ''}" placeholder="120000"></div>
      <div class="field"><label for="p-types">Employment types <span class="hint">(blank = any)</span></label><input id="p-types" name="employment_types" type="text" value="${listToText(p.employment_types)}" placeholder="Full-time, Contract"></div>
    </div>
    <div class="field"><label for="p-resume">Résumé text <span class="hint">(optional — paste plain text to improve AI matching; stays private)</span></label>
      <textarea id="p-resume" name="resume_text" rows="6" maxlength="30000">${p.resume_text || ''}</textarea></div>
    <hr>
    <h3>Alerts</h3>
    <div class="row">
      <label class="check"><input type="checkbox" name="alert_enabled" ${p.alert_enabled !== false ? 'checked' : ''}> Daily in-app alerts for new matches</label>
      <label class="check"><input type="checkbox" name="alert_email" ${p.alert_email ? 'checked' : ''}> Also email me</label>
      <label class="check">Minimum score <input type="number" name="alert_min_score" min="0" max="100" value="${p.alert_min_score ?? 60}" style="width:80px"></label>
    </div>
    <div class="row" style="margin-top:1rem;justify-content:flex-end">
      <a class="btn" href="#/profiles">Cancel</a>
      <button class="btn primary" type="submit">${p.id ? 'Save & re-match' : 'Create profile & find matches'}</button>
    </div>
  </form>`;
}

export async function profilesView(main, { params, isCurrent }) {
  const { profiles } = await api('/profiles');
  if (!isCurrent()) return;
  const editing = params.edit ? profiles.find((p) => String(p.id) === params.edit) : null;
  if (params.new || editing || !profiles.length) {
    mount(main, html`${!profiles.length ? html`<div class="alert info"><b>Welcome!</b> Create your first search profile — we’ll instantly score every job in the database against it.</div>` : ''}${profileForm(editing || {})}`);
    const form = document.getElementById('pform');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const body = formData(form);
      body.min_salary = body.min_salary === '' ? null : Number(body.min_salary);
      body.alert_min_score = Number(body.alert_min_score || 60);
      try {
        const r = await withBusy(form.querySelector('[type=submit]'), () => api(editing ? `/profiles/${editing.id}` : '/profiles', { method: editing ? 'PUT' : 'POST', body }));
        toast(`Saved — ${r.match.matched} matching jobs found`, 'ok');
        await refreshMe();
        location.hash = `#/dashboard?profile=${r.profile.id}`;
      } catch (ex) {
        mount(document.getElementById('perr'), html`<div class="alert error">${ex.message}</div>`);
        document.getElementById('perr').scrollIntoView({ behavior: 'smooth' });
      }
    });
    return;
  }

  mount(main, html`
    <div class="row spread" style="margin-bottom:1rem"><h1 style="margin:0">Search profiles</h1>
      <a class="btn primary" href="#/profiles?new=1">+ New profile</a></div>
    <div class="grid2" id="plist">${profiles.map((p) => html`
      <div class="card" data-id="${p.id}">
        <div class="row spread"><h2 style="margin:0">${p.name}</h2>
          ${p.alert_enabled ? html`<span class="badge green">Alerts on${p.alert_email ? ' + email' : ''}</span>` : html`<span class="badge">Alerts off</span>`}</div>
        <p class="small muted" style="margin:.3rem 0 .6rem">${p.match_count} matches · ${p.strong_count} strong (70+) · matched ${ago(p.last_matched_at) || 'never'}</p>
        <div>${(p.titles || []).map((t) => html`<span class="chip">${t}</span>`)}</div>
        <div>${(p.skills || []).slice(0, 12).map((t) => html`<span class="chip" style="background:#f1f5f9;color:#334155">${t}</span>`)}</div>
        <p class="small" style="margin-top:.4rem">📍 ${(p.locations || []).join(', ') || 'Anywhere in the US'} · ${p.remote_pref === 'any' ? 'any workplace' : p.remote_pref}
          ${p.min_salary ? ` · $${Math.round(p.min_salary / 1000)}k+` : ''} · ${p.experience_level}</p>
        <div class="row">
          <a class="btn sm primary" href="#/dashboard?profile=${p.id}">View matches</a>
          <a class="btn sm" href="#/profiles?edit=${p.id}">Edit</a>
          <button class="btn sm" data-act="rematch">Re-run matching</button>
          <button class="btn sm danger right" data-act="delete">Delete</button>
        </div>
      </div>`)}</div>`);

  document.getElementById('plist').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const id = b.closest('[data-id]').dataset.id;
    if (b.dataset.act === 'rematch') {
      await withBusy(b, async () => {
        try { const r = await api(`/profiles/${id}/match`, { method: 'POST' }); toast(`${r.match.matched} matches (${r.match.newMatches} new)`, 'ok'); profilesView(main, { params: {}, isCurrent }); } catch (ex) { toast(ex.message, 'error'); }
      });
    }
    if (b.dataset.act === 'delete' && await confirmDialog('Delete this profile and its matches? Your tracked applications are kept.', { okText: 'Delete', danger: true })) {
      await api(`/profiles/${id}`, { method: 'DELETE' });
      toast('Profile deleted');
      await refreshMe();
      profilesView(main, { params: {}, isCurrent });
    }
  });
}
