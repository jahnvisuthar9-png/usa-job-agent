import { api, html, mount, formData, withBusy, toast, state, confirmDialog, dateStr } from '../core.js';
import { refreshMe } from '../main.js';

export async function accountView(main) {
  const u = state.user;
  mount(main, html`
    <h1>Account</h1>
    <div class="grid2">
      <form class="card" id="nameForm"><h2>Profile</h2>
        <div class="field"><label>Email</label><input type="email" value="${u.email}" disabled></div>
        <div class="field"><label for="acc-name">Name</label><input id="acc-name" name="name" type="text" maxlength="100" value="${u.name}"></div>
        <p class="tiny muted">Member since ${dateStr(u.created_at)} · role: ${u.role}</p>
        <button class="btn primary" type="submit">Save</button></form>
      <form class="card" id="pwForm"><h2>Change password</h2>
        <div class="field"><label for="pw-cur">Current password</label><input id="pw-cur" name="currentPassword" type="password" autocomplete="current-password" required></div>
        <div class="field"><label for="pw-new">New password <span class="hint">(8+ chars, letters & numbers)</span></label><input id="pw-new" name="newPassword" type="password" autocomplete="new-password" required></div>
        <p class="tiny muted">Changing your password signs out your other devices.</p>
        <button class="btn primary" type="submit">Update password</button></form>
    </div>
    <form class="card" id="delForm" style="margin-top:1rem"><h2 style="color:var(--red)">Delete account</h2>
      <p class="small muted">Permanently deletes your account, profiles, matches, tracker and alerts. This cannot be undone.</p>
      <div class="row"><input name="password" type="password" placeholder="Confirm with your password" autocomplete="current-password" style="max-width:280px" aria-label="Password">
      <button class="btn danger" type="submit">Delete my account</button></div></form>`);

  const bind = (id, fn) => {
    const f = document.getElementById(id);
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await withBusy(f.querySelector('[type=submit]'), () => fn(formData(f), f)); } catch (ex) { toast(ex.message, 'error'); }
    });
  };
  bind('nameForm', async (b) => { await api('/auth/me', { method: 'PATCH', body: b }); await refreshMe(); toast('Saved', 'ok'); });
  bind('pwForm', async (b, f) => { await api('/auth/change-password', { method: 'POST', body: b }); f.reset(); toast('Password updated', 'ok'); });
  bind('delForm', async (b) => {
    if (!(await confirmDialog('Permanently delete your account and all your data?', { okText: 'Delete forever', danger: true }))) return;
    await api('/auth/me', { method: 'DELETE', body: b });
    state.user = null;
    toast('Account deleted');
    location.hash = '#/register';
  });
}
