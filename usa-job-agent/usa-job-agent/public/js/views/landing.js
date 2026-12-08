import { api, html, mount, formData, withBusy, toast } from '../core.js';
import { refreshMe } from '../main.js';

export async function landingView(main, { name }) {
  const isRegister = name === 'register';
  mount(main, html`
  <section class="hero">
    <div>
      <span class="badge blue">Free • No install • Works on any device</span>
      <h1 style="margin-top:.6rem">Find US jobs straight from employers' career pages — matched to you by AI.</h1>
      <p class="lead">JobScout USA scans company career sites (Greenhouse, Lever, Ashby, SmartRecruiters, Workable) and job boards every day,
        removes duplicates, checks every link still works, and ranks each opening against your profile.</p>
      <div class="features">
        <div class="feature"><b>Multi-source discovery</b><span class="small muted">Company ATS boards, remote boards, USAJOBS, Adzuna and more.</span></div>
        <div class="feature"><b>Career-page finder</b><span class="small muted">Type any company — we locate its official job board.</span></div>
        <div class="feature"><b>AI match scores</b><span class="small muted">Explained scores from your titles, skills and résumé.</span></div>
        <div class="feature"><b>Verified links</b><span class="small muted">Closed or broken postings are detected and hidden.</span></div>
        <div class="feature"><b>Daily alerts</b><span class="small muted">New strong matches in-app and by email.</span></div>
        <div class="feature"><b>Tracker & exports</b><span class="small muted">Track applications; export to Excel or CSV.</span></div>
      </div>
    </div>
    <div class="card authcard">
      <div class="tabs">
        <button class="${!isRegister ? 'active' : ''}" id="tabLogin">Sign in</button>
        <button class="${isRegister ? 'active' : ''}" id="tabReg">Create account</button>
      </div>
      <div id="authErr"></div>
      <form id="authForm" novalidate>
        ${isRegister ? html`<div class="field"><label for="name">Your name</label><input id="name" name="name" type="text" autocomplete="name" maxlength="100"></div>` : ''}
        <div class="field"><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" required></div>
        <div class="field"><label for="password">Password ${isRegister ? html`<span class="hint">(8+ characters, letters and numbers)</span>` : ''}</label>
          <input id="password" name="password" type="password" autocomplete="${isRegister ? 'new-password' : 'current-password'}" required minlength="${isRegister ? 8 : 1}"></div>
        <button class="btn primary" style="width:100%" type="submit">${isRegister ? 'Create free account' : 'Sign in'}</button>
      </form>
      <p class="tiny muted" style="margin-top:.8rem">Your profiles, matches and application notes are private to your account.</p>
    </div>
  </section>
  <footer class="foot">Job data comes from employers' public job-board APIs and listed job boards. Always apply via the employer's link.</footer>`);

  document.getElementById('tabLogin').onclick = () => { location.hash = '#/login'; };
  document.getElementById('tabReg').onclick = () => { location.hash = '#/register'; };
  const form = document.getElementById('authForm');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = document.getElementById('authErr');
    err.innerHTML = '';
    const body = formData(form);
    try {
      await withBusy(form.querySelector('button[type=submit]'), () => api(isRegister ? '/auth/register' : '/auth/login', { method: 'POST', body }));
      await refreshMe();
      toast(isRegister ? 'Welcome! Let’s set up your first search profile.' : 'Signed in', 'ok');
      location.hash = '#/';
    } catch (ex) {
      mount(err, html`<div class="alert error">${ex.message}</div>`);
    }
  });
}
