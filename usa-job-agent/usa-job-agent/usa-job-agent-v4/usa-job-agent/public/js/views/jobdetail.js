import { portalLinks } from '../portals.js';
import { api, html, openModal, mount, salary, ago, dateStr, safeUrl, toast, withBusy, scoreColor } from '../core.js';

export const APP_STATUSES = ['saved', 'applied', 'interviewing', 'offer', 'rejected', 'withdrawn'];
const LABEL = { saved: 'Saved', applied: 'Applied', interviewing: 'Interviewing', offer: 'Offer', rejected: 'Rejected', withdrawn: 'Withdrawn' };
export const statusLabel = (s) => LABEL[s] || s;

export function linkBadge(j) {
  if (j.link_status === 'valid') return html`<span class="badge green" title="Link checked ${dateStr(j.link_checked_at)}">✓ Verified link</span>`;
  if (j.link_status === 'dead') return html`<span class="badge red">Closed</span>`;
  if (j.link_status === 'error') return html`<span class="badge amber" title="The site blocked or timed out our check">Unconfirmed</span>`;
  return html`<span class="badge">Not yet checked</span>`;
}

export function scoreRing(score, label = 'match') {
  if (score === null || score === undefined) return '';
  return html`<div class="score" style="--p:${score};--c:${scoreColor(score)}" title="${label} score"><span>${score}<small>${label}</small></span></div>`;
}

export async function setStatus(jobId, status) {
  const r = await api('/applications', { method: 'POST', body: { job_id: jobId, status } });
  toast(`Marked as ${statusLabel(status).toLowerCase()}`, 'ok');
  return r.application;
}

export async function showJob(id, { onChange } = {}) {
  const m = openModal(html`<div class="muted">Loading…</div>`);
  let data;
  try { data = await api(`/jobs/${id}`); } catch (e) { mount(m.el, html`<div class="alert error">${e.message}</div>`); return; }
  const draw = () => {
    const j = data.job;
    mount(m.el, html`
      <h2 style="margin-bottom:.2rem">${j.title}</h2>
      <div class="muted">${j.company} · ${j.location || 'Location not listed'} ${j.is_remote ? html`<span class="badge blue">Remote</span>` : ''}</div>
      <div class="row" style="margin:.7rem 0">
        ${linkBadge(j)}
        ${salary(j) ? html`<span class="badge green">${salary(j)}</span>` : ''}
        ${j.employment_type ? html`<span class="badge">${j.employment_type}</span>` : ''}
        ${j.experience_level ? html`<span class="badge">${j.experience_level}</span>` : ''}
        <span class="badge">Posted ${ago(j.posted_at || j.first_seen_at)}</span>
        ${!j.is_active ? html`<span class="badge red">No longer active</span>` : ''}
      </div>
      <div class="row" style="margin-bottom:1rem">
        <a class="btn primary" href="${safeUrl(j.apply_url || j.url)}" target="_blank" rel="noopener noreferrer">Apply on employer site ↗</a>
        <select id="appStatus" aria-label="Tracking status" style="width:auto">
          <option value="">${j.app_status ? 'Change status…' : 'Track this job…'}</option>
          ${APP_STATUSES.map((s) => html`<option value="${s}" ${j.app_status === s ? 'selected' : ''}>${statusLabel(s)}</option>`)}
        </select>
        <button class="btn" id="reverify">Re-check link</button>
        <button class="btn ghost" id="hideBtn">${j.hidden ? 'Unhide' : 'Hide'}</button>
      </div>
      ${data.matches.length ? html`<div class="card" style="margin-bottom:1rem"><h3>How it matches your profiles</h3>
        ${data.matches.map((mm) => html`<div class="row" style="align-items:flex-start;margin-top:.6rem;flex-wrap:nowrap">${scoreRing(mm.ai_score ?? mm.score, mm.ai_score != null ? 'AI' : 'match')}
          <div style="flex:1;min-width:0"><b>${mm.profile_name}</b> <span class="muted small">rule score ${mm.score}${mm.ai_score != null ? ` · AI score ${mm.ai_score}` : ''}</span>
          <div>${(mm.reasons || []).map((r) => html`<span class="chip">${r}</span>`)}</div>
          ${mm.ai_summary ? html`<div class="small" style="margin-top:.2rem">🤖 ${mm.ai_summary}</div>` : ''}</div></div>`)}
      </div>` : ''}
      ${portalLinks(`${j.title} ${j.company}`, j.state ? j.location : 'United States', null, { title: 'Find this job on' })}
      <h3 style="margin-top:1rem">Description</h3>
      <div class="desc">${j.description || 'No description provided by the source. Open the employer page for full details.'}</div>
      <p class="tiny muted" style="margin-top:.8rem">Found via ${(j.sources || []).join(', ')} · first seen ${dateStr(j.first_seen_at)} · last seen ${dateStr(j.last_seen_at)}
        · link checked ${dateStr(j.link_checked_at)}${j.link_http_status ? ` (HTTP ${j.link_http_status})` : ''}</p>`);

    m.el.querySelector('#appStatus').onchange = async (e) => {
      if (!e.target.value) return;
      try { const a = await setStatus(j.id, e.target.value); data.job.app_status = a.status; onChange && onChange(); draw(); } catch (ex) { toast(ex.message, 'error'); }
    };
    m.el.querySelector('#reverify').onclick = (e) => withBusy(e.currentTarget, async () => {
      try {
        const r = await api(`/jobs/${j.id}/verify`, { method: 'POST' });
        Object.assign(data.job, r.job);
        toast(r.job.link_status === 'valid' ? 'Link is live' : r.job.link_status === 'dead' ? 'This posting appears closed' : 'Could not confirm (site blocked the check)', r.job.link_status === 'dead' ? 'error' : 'ok');
        draw(); onChange && onChange();
      } catch (ex) { toast(ex.message, 'error'); }
    });
    m.el.querySelector('#hideBtn').onclick = async () => {
      await api(`/jobs/${j.id}/hide`, { method: j.hidden ? 'DELETE' : 'POST' });
      data.job.hidden = !j.hidden;
      toast(data.job.hidden ? 'Hidden from your results' : 'Restored');
      onChange && onChange();
      draw();
    };
  };
  draw();
}
