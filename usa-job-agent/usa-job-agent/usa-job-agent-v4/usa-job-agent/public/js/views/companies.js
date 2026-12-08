import { api, html, mount, formData, withBusy, toast, ago, safeUrl } from '../core.js';

const ATS_URL = {
  greenhouse: (t) => `https://boards.greenhouse.io/${t}`,
  lever: (t) => `https://jobs.lever.co/${t}`,
  ashby: (t) => `https://jobs.ashbyhq.com/${t}`,
  smartrecruiters: (t) => `https://jobs.smartrecruiters.com/${t}`,
  workable: (t) => `https://apply.workable.com/${t}`,
  workday: (t) => { const [a, wd, site] = t.split('|'); return `https://${a}.${wd}.myworkdayjobs.com/${site}`; },
  recruitee: (t) => `https://${t}.recruitee.com`,
  breezy: (t) => `https://${t}.breezy.hr`,
  bamboohr: (t) => `https://${t}.bamboohr.com/careers`,
  jsonld: (t) => t,
  discover: (t) => `https://${t}`,
};

export async function companiesView(main, { isCurrent }) {
  const { companies } = await api('/companies');
  if (!isCurrent()) return;
  mount(main, html`
    <h1>Company career pages</h1>
    <p class="muted">Every company below is scanned daily straight from its official job board. Add any company — we’ll find its career page and ATS automatically.</p>
    <div class="card" style="margin-bottom:1rem">
      <h2>Discover a company’s career page</h2>
      <form id="dform" class="grid3" novalidate>
        <div class="field"><label for="d-name">Company name</label><input id="d-name" name="name" type="text" placeholder="e.g. Snowflake"></div>
        <div class="field"><label for="d-domain">Website <span class="hint">(optional)</span></label><input id="d-domain" name="domain" type="text" placeholder="snowflake.com"></div>
        <div class="field"><label for="d-url">Careers page URL <span class="hint">(optional)</span></label><input id="d-url" name="careersUrl" type="text" placeholder="https://careers.example.com"></div>
        <div><button class="btn primary" type="submit">Find career page</button></div>
      </form>
      <div id="dres"></div>
    </div>
    <div class="card">
      <div class="row spread"><h2 style="margin:0">Tracked companies (${companies.length})</h2>
        <input type="search" id="csearch" placeholder="Filter…" style="max-width:240px"></div>
      <div class="table-wrap" style="margin-top:.6rem"><table>
        <thead><tr><th>Company</th><th>Job board</th><th>Status</th><th>Active US jobs</th><th>Last scanned</th><th></th></tr></thead>
        <tbody id="ctable">${companies.map((c) => html`<tr data-name="${c.name.toLowerCase()}">
          <td><b>${c.name}</b>${c.domain ? html`<div class="tiny muted">${c.domain}</div>` : ''}</td>
          <td><a href="${safeUrl(ATS_URL[c.ats] ? ATS_URL[c.ats](c.ats_token) : c.careers_url)}" target="_blank" rel="noopener noreferrer">${c.ats} ↗</a></td>
          <td>${c.status === 'pending' ? html`<span class="badge amber" title="Career page will be auto-discovered in an upcoming daily run">finding career page</span>` : c.status === 'active' ? html`<span class="badge green">active</span>` : html`<span class="badge ${c.status === 'invalid' ? 'red' : ''}" title="${c.last_error || ''}">${c.status}</span>`}</td>
          <td>${c.active_jobs}</td><td class="small">${c.last_checked_at ? ago(c.last_checked_at) : 'pending'}</td>
          <td><a class="btn sm" href="#/dashboard?profile=all&company=${encodeURIComponent(c.name)}">Jobs</a></td></tr>`)}</tbody>
      </table></div>
    </div>`);

  document.getElementById('csearch').addEventListener('input', (e) => {
    const q = e.target.value.toLowerCase();
    for (const tr of document.querySelectorAll('#ctable tr')) tr.classList.toggle('hidden', !tr.dataset.name.includes(q));
  });

  const form = document.getElementById('dform');
  const res = document.getElementById('dres');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = formData(form);
    res.innerHTML = '';
    let r;
    try {
      r = await withBusy(form.querySelector('[type=submit]'), () => api('/companies/discover', { method: 'POST', body }));
    } catch (ex) { mount(res, html`<div class="alert error">${ex.message}</div>`); return; }
    const ok = r.candidates.filter((c) => c.verified);
    if (!ok.length) {
      mount(res, html`<div class="alert warn">We couldn’t find a supported job board (Workday, Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Recruitee, Breezy, BambooHR) or schema.org job data for this company.
        ${r.checked.length ? html`<div class="tiny">Checked: ${r.checked.join(', ')}</div>` : ''}
        Try entering the exact careers page URL — or the company may use a system without a public feed (e.g. iCIMS, Taleo); its jobs can still arrive via the job-board sources.</div>`);
      return;
    }
    mount(res, html`<div class="alert info">Found ${ok.length} job board${ok.length > 1 ? 's' : ''}:</div>
      ${ok.map((c, i) => html`<div class="row" style="margin-bottom:.5rem"><span class="badge green">✓ ${c.ats}</span>
        <b>${c.name}</b> <span class="muted small">board “${c.token}” · found via ${c.via === 'guess' ? 'board lookup' : c.via}</span>
        <button class="btn sm primary" data-add="${i}">Add & scan now</button></div>`)}`);
    res.querySelectorAll('[data-add]').forEach((b) => {
      b.onclick = () => withBusy(b, async () => {
        const c = ok[Number(b.dataset.add)];
        try {
          await api('/companies', { method: 'POST', body: { name: body.name || c.name, ats: c.ats, token: c.token, domain: r.domain || undefined, careersUrl: body.careersUrl || undefined } });
          toast(`${c.name} added — its jobs will appear within a minute`, 'ok');
          setTimeout(() => companiesView(main, { isCurrent }), 1500);
        } catch (ex) { toast(ex.message, 'error'); }
      });
    });
  });
}
