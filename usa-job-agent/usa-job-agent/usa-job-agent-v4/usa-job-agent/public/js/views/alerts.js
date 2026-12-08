import { api, html, mount, ago, toast } from '../core.js';
import { refreshMe } from '../main.js';

export async function alertsView(main, { isCurrent }) {
  const { notifications } = await api('/notifications');
  if (!isCurrent()) return;
  mount(main, html`
    <div class="row spread" style="margin-bottom:1rem"><h1 style="margin:0">Alerts</h1>
      ${notifications.some((n) => !n.read_at) ? html`<button class="btn sm" id="readAll">Mark all as read</button>` : ''}</div>
    <p class="muted small">After each daily discovery run you get an alert for every profile with new matches above its threshold. Turn on email per profile in <a href="#/profiles">Profiles</a>.</p>
    <div class="card" style="padding:0" id="nlist">
      ${notifications.length ? notifications.map((n) => html`
        <div class="notif ${n.read_at ? '' : 'unread'}" data-id="${n.id}">
          <div style="font-size:1.3rem">🔔</div>
          <div style="flex:1;min-width:0"><b>${n.title}</b>
            <div class="small muted" style="white-space:pre-line">${n.body}</div>
            <div class="row" style="margin-top:.4rem">
              ${n.data && n.data.reportDay ? html`<a class="btn sm primary" href="#/reports?tab=daily">Open report</a>` : ''}
              ${n.data && n.data.profileId ? html`<a class="btn sm primary" data-act="open" href="#/dashboard?profile=${n.data.profileId}&new_since=${encodeURIComponent(new Date(new Date(n.created_at).getTime() - 26 * 3600e3).toISOString())}">View these jobs</a>` : ''}
              <span class="tiny muted">${ago(n.created_at)}</span></div></div></div>`)
    : html`<div class="empty"><b>No alerts yet</b>They’ll appear here after the next daily run finds new matches.</div>`}
    </div>`);
  const ra = document.getElementById('readAll');
  if (ra) ra.onclick = async () => { await api('/notifications/read-all', { method: 'POST' }); await refreshMe(); toast('All caught up'); alertsView(main, { isCurrent }); };
  document.getElementById('nlist').addEventListener('click', (e) => {
    const n = e.target.closest('[data-id]');
    if (n && n.classList.contains('unread')) api(`/notifications/${n.dataset.id}/read`, { method: 'POST' }).then(refreshMe).catch(() => {});
  });
}
