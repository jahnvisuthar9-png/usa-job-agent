import { api, html, mount, toast, download, openModal, formData, withBusy, safeUrl, confirmDialog, salary } from '../core.js';
import { APP_STATUSES, statusLabel, showJob } from './jobdetail.js';

export async function trackerView(main, { isCurrent }) {
  const data = await api('/applications');
  if (!isCurrent()) return;
  const by = Object.fromEntries(APP_STATUSES.map((s) => [s, []]));
  for (const a of data.applications) by[a.status].push(a);
  const total = data.applications.length;
  const applied = data.applications.filter((a) => a.status !== 'saved').length;
  const interviews = (data.counts.interviewing || 0) + (data.counts.offer || 0);

  mount(main, html`
    <div class="row spread" style="margin-bottom:1rem">
      <div><h1 style="margin:0">Application tracker</h1>
        <p class="muted small" style="margin:0">${total} tracked · ${applied} applied · ${interviews} interviewing/offers${applied ? ` · ${Math.round((interviews / applied) * 100)}% response rate` : ''}</p></div>
      <div class="row"><button class="btn sm" id="xcsv">Export CSV</button><button class="btn sm" id="xxlsx">Export Excel</button></div>
    </div>
    ${!total ? html`<div class="card empty"><b>Nothing tracked yet</b>Use “Save” or “Mark applied” on any job in the <a href="#/dashboard">jobs list</a>.</div>` : ''}
    <div class="kanban" id="kanban">
      ${APP_STATUSES.map((s) => html`<div class="col"><h3><span>${statusLabel(s)}</span><span>${by[s].length}</span></h3>
        ${by[s].map((a) => html`<div class="appcard" data-id="${a.id}" data-job="${a.job_id}">
          <b><a href="#" data-act="job">${a.title}</a></b>
          <span class="muted">${a.company}</span><br>
          <span class="tiny muted">${a.location}${salary(a) ? ` · ${salary(a)}` : ''}</span>
          ${!a.is_active ? html`<div><span class="badge red">Posting closed</span></div>` : ''}
          ${a.applied_at ? html`<div class="tiny">Applied ${String(a.applied_at).slice(0, 10)}</div>` : ''}
          ${a.next_step_at ? html`<div class="tiny"><b>Next:</b> ${String(a.next_step_at).slice(0, 10)}</div>` : ''}
          ${a.notes ? html`<div class="tiny muted" style="margin-top:.2rem">${a.notes.slice(0, 120)}${a.notes.length > 120 ? '…' : ''}</div>` : ''}
          <div class="row" style="margin-top:.45rem;gap:.3rem">
            <select data-act="status" aria-label="Status" style="padding:.2rem .3rem;font-size:.8rem;width:auto">
              ${APP_STATUSES.map((x) => html`<option value="${x}" ${x === a.status ? 'selected' : ''}>${statusLabel(x)}</option>`)}</select>
            <button class="btn sm" data-act="edit">Notes</button>
            <a class="btn sm" href="${safeUrl(a.apply_url || a.url)}" target="_blank" rel="noopener noreferrer" title="Open posting">↗</a>
          </div></div>`)}
      </div>`)}
    </div>`);

  const rerender = () => trackerView(main, { isCurrent });
  const kb = document.getElementById('kanban');
  kb.addEventListener('change', async (e) => {
    if (e.target.dataset.act !== 'status') return;
    const id = e.target.closest('[data-id]').dataset.id;
    try { await api(`/applications/${id}`, { method: 'PATCH', body: { status: e.target.value } }); toast('Status updated', 'ok'); rerender(); } catch (ex) { toast(ex.message, 'error'); }
  });
  kb.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.dataset.act === 'status') return;
    const card = b.closest('[data-id]');
    if (b.dataset.act === 'job') { e.preventDefault(); showJob(card.dataset.job, { onChange: rerender }); return; }
    if (b.dataset.act === 'edit') {
      const a = data.applications.find((x) => String(x.id) === card.dataset.id);
      const m = openModal(html`<h2>${a.title}</h2><p class="muted">${a.company}</p>
        <form id="aform">
          <div class="grid2">
            <div class="field"><label for="a-applied">Applied on</label><input id="a-applied" type="date" name="applied_at" value="${a.applied_at ? String(a.applied_at).slice(0, 10) : ''}"></div>
            <div class="field"><label for="a-next">Next step date</label><input id="a-next" type="date" name="next_step_at" value="${a.next_step_at ? String(a.next_step_at).slice(0, 10) : ''}"></div>
          </div>
          <div class="field"><label for="a-contact">Contact / recruiter</label><input id="a-contact" type="text" name="contact" maxlength="300" value="${a.contact}"></div>
          <div class="field"><label for="a-notes">Notes</label><textarea id="a-notes" name="notes" rows="8" maxlength="10000">${a.notes}</textarea></div>
          <div class="row spread"><button type="button" class="btn danger" id="aDel">Remove from tracker</button><button class="btn primary" type="submit">Save</button></div>
        </form>`, { center: true });
      const f = m.el.querySelector('#aform');
      f.onsubmit = async (ev) => {
        ev.preventDefault();
        try { await withBusy(f.querySelector('[type=submit]'), () => api(`/applications/${a.id}`, { method: 'PATCH', body: formData(f) })); toast('Saved', 'ok'); m.close(); rerender(); } catch (ex) { toast(ex.message, 'error'); }
      };
      m.el.querySelector('#aDel').onclick = async () => {
        m.close();
        if (await confirmDialog('Remove this job from your tracker? Notes will be deleted.', { okText: 'Remove', danger: true })) {
          await api(`/applications/${a.id}`, { method: 'DELETE' }); toast('Removed'); rerender();
        }
      };
    }
  });
  const ex = (fmt) => () => download(`/applications/export?format=${fmt}`, `applications.${fmt}`).catch((er) => toast(er.message, 'error'));
  document.getElementById('xcsv').onclick = ex('csv');
  document.getElementById('xxlsx').onclick = ex('xlsx');
}
