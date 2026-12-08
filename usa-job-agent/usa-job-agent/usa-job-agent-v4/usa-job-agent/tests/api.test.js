'use strict';
const H = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { createApp } = require('../src/app');
const { seedCompanies } = require('../src/bootstrap');
const ingest = require('../src/services/ingest');
const tasks = require('../src/services/tasks');
const { db } = H;

let server;
let base;

// Minimal cookie-aware client
function client() {
  let cookie = '';
  async function req(method, path, body, { csrf = true, headers = {} } = {}) {
    const h = { ...headers };
    if (cookie) h.cookie = cookie;
    if (csrf) h['x-requested-with'] = 'fetch';
    if (body !== undefined) h['content-type'] = 'application/json';
    const res = await fetch(base + path, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, data, headers: res.headers };
  }
  return { get: (p, o) => req('GET', p, undefined, o), post: (p, b, o) => req('POST', p, b ?? {}, o), put: (p, b) => req('PUT', p, b), patch: (p, b) => req('PATCH', p, b), del: (p, b) => req('DELETE', p, b) };
}

test.before(async () => {
  await H.resetDb();
  await ingest.ensureSourceRows();
  // Two test companies instead of the real seed list
  await db.query(`INSERT INTO companies(name, ats, ats_token, industry) VALUES ('Acme Corp','greenhouse','acme','Fintech & Financial Services'), ('Beta Inc','lever','beta',NULL)`);
  await db.query(`INSERT INTO settings(key, value) VALUES ('seed_version', '999')`);
  H.standardMocks();
  const app = createApp();
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => {
  server.close();
  await db.close();
});

const admin = client();
const user = client();
const other = client();
let profileId;
let jobs;

test('health check reports database up', async () => {
  const r = await admin.get('/healthz');
  assert.equal(r.status, 200);
  assert.equal(r.data.db, 'up');
});

test('seedCompanies does not duplicate when companies exist', async () => {
  assert.equal(await seedCompanies(), 0);
});

test('registration validates input; first user becomes admin', async () => {
  assert.equal((await admin.post('/api/auth/register', { email: 'bad', password: 'secret123' })).status, 400);
  assert.equal((await admin.post('/api/auth/register', { email: 'a@x.com', password: 'short' })).status, 400);
  assert.equal((await admin.post('/api/auth/register', { email: 'a@x.com', password: 'nodigitshere' })).status, 400);
  const r = await admin.post('/api/auth/register', { email: 'Admin@X.com', password: 'secret123', name: 'Ada' });
  assert.equal(r.status, 201);
  assert.equal(r.data.user.role, 'admin');
  assert.equal(r.data.user.email, 'admin@x.com');
  const dup = await client().post('/api/auth/register', { email: 'admin@x.com', password: 'secret123' });
  assert.equal(dup.status, 409);
  const u = await user.post('/api/auth/register', { email: 'user@x.com', password: 'secret123', name: 'Uma' });
  assert.equal(u.data.user.role, 'user');
  await other.post('/api/auth/register', { email: 'other@x.com', password: 'secret123' });
});

test('session cookie is httpOnly; login/logout and wrong password', async () => {
  const c = client();
  const bad = await c.post('/api/auth/login', { email: 'user@x.com', password: 'wrong123' });
  assert.equal(bad.status, 401);
  const ok = await c.post('/api/auth/login', { email: 'user@x.com', password: 'secret123' });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('set-cookie'), /HttpOnly/i);
  assert.equal((await c.get('/api/auth/me')).data.user.email, 'user@x.com');
  await c.post('/api/auth/logout');
  assert.equal((await c.get('/api/profiles')).status, 401);
});

test('CSRF header is required for state-changing requests', async () => {
  const r = await user.post('/api/profiles', { name: 'x', titles: ['y'] }, { csrf: false });
  assert.equal(r.status, 403);
});

test('ingestion pulls ATS boards + aggregators, keeps US jobs, dedupes', async () => {
  const stats = await ingest.runIngest();
  assert.equal(stats.companies.ok, 2);
  assert.equal(stats.sources.remotive.kept, 2, 'Europe-only remotive job dropped');
  jobs = await db.many('SELECT * FROM jobs ORDER BY id');
  const titles = jobs.map((j) => `${j.company}|${j.title}`);
  assert.ok(!titles.includes('Acme Corp|Software Engineer'), 'London job excluded');
  assert.ok(!titles.includes('Beta Inc|Account Executive'), 'Toronto job excluded');
  const ds = jobs.filter((j) => j.title === 'Data Scientist');
  assert.equal(ds.length, 1, 'Data Scientist deduplicated across greenhouse + remotive');
  assert.deepEqual([...ds[0].sources].sort(), ['greenhouse', 'remotive']);
  assert.equal(ds[0].url, 'https://boards.greenhouse.io/acme/jobs/2', 'official employer link preferred');
  assert.equal(ds[0].link_status, 'valid');
  assert.ok(ds[0].description.includes('Longer description'), 'longest description kept');
  const pay = jobs.find((j) => j.title.startsWith('Senior Software Engineer'));
  assert.equal(pay.state, 'CA');
  assert.equal(pay.salary_min, 180000);
  assert.equal(pay.experience_level, 'senior');
  const be = jobs.find((j) => j.title === 'Backend Engineer');
  assert.equal(be.salary_max, 190000);
  // Second run: no new inserts, everything updated
  const again = await ingest.runIngest();
  assert.equal(again.inserted, 0);
  assert.ok(again.updated >= 5);
});

test('jobs removed from an employer board are deactivated', async () => {
  const saved = H.fixtures.leverJobs.slice();
  H.fixtures.leverJobs.splice(0, 1); // Backend Engineer disappears
  await ingest.runIngest({ sources: ['companies'] });
  const be = await db.one(`SELECT is_active FROM jobs WHERE title='Backend Engineer'`);
  assert.equal(be.is_active, false);
  H.fixtures.leverJobs.splice(0, H.fixtures.leverJobs.length, ...saved);
  await ingest.runIngest({ sources: ['companies'] });
  assert.equal((await db.one(`SELECT is_active FROM jobs WHERE title='Backend Engineer'`)).is_active, true);
});

test('board returning 404 is marked invalid', async () => {
  await db.query(`INSERT INTO companies(name, ats, ats_token) VALUES ('Gone','ashby','gone-co')`);
  await ingest.runIngest({ sources: ['companies'] });
  const c = await db.one(`SELECT status FROM companies WHERE ats_token='gone-co'`);
  assert.equal(c.status, 'invalid');
});

test('profiles: validation, create triggers matching with scores', async () => {
  assert.equal((await user.post('/api/profiles', { name: 'Empty' })).status, 400);
  const r = await user.post('/api/profiles', {
    name: 'Engineering', titles: 'Software Engineer, Backend Engineer', skills: ['Python', 'Go', 'Node.js', 'PostgreSQL'],
    exclude_keywords: ['manager'], locations: ['California', 'Texas', 'Remote'], experience_level: 'senior', min_salary: 140000,
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  profileId = r.data.profile.id;
  assert.ok(r.data.match.matched >= 2);
  assert.deepEqual(r.data.profile.titles, ['Software Engineer', 'Backend Engineer']);
  const list = await user.get(`/api/jobs?profile=${profileId}`);
  assert.equal(list.status, 200);
  const titles = list.data.jobs.map((j) => j.title);
  assert.equal(titles[0], 'Senior Software Engineer, Payments', 'best match first');
  assert.ok(!titles.includes('Engineering Manager'), 'excluded keyword respected');
  assert.ok(list.data.jobs[0].score >= 70);
  assert.ok(Array.isArray(list.data.jobs[0].reasons));
});

test('profiles are private to their owner', async () => {
  assert.equal((await other.get(`/api/profiles/${profileId}`)).status, 404);
  assert.equal((await other.get(`/api/jobs?profile=${profileId}`)).status, 404);
  assert.equal((await other.put(`/api/profiles/${profileId}`, { name: 'hack' })).status, 404);
  assert.equal((await other.del(`/api/profiles/${profileId}`)).status, 404);
  assert.equal((await other.get('/api/profiles')).data.profiles.length, 0);
});

test('profile update re-matches', async () => {
  const r = await user.put(`/api/profiles/${profileId}`, { locations: ['California'], remote_pref: 'any' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.profile.locations, ['California']);
});

test('job listing filters, search, sort and pagination', async () => {
  const all = await user.get('/api/jobs');
  assert.ok(all.data.total >= 5);
  const remote = await user.get('/api/jobs?workplace=remote');
  assert.ok(remote.data.jobs.every((j) => j.is_remote));
  const ca = await user.get('/api/jobs?state=CA');
  assert.ok(ca.data.jobs.length >= 1 && ca.data.jobs.every((j) => j.state === 'CA'));
  const q = await user.get('/api/jobs?q=payments');
  assert.equal(q.data.jobs[0].title, 'Senior Software Engineer, Payments');
  const sal = await user.get('/api/jobs?min_salary=175000&sort=salary');
  assert.ok(sal.data.jobs.every((j) => (j.salary_max || j.salary_min) >= 175000));
  const paged = await user.get('/api/jobs?page_size=2&page=2');
  assert.equal(paged.data.jobs.length, 2);
  assert.equal((await user.get('/api/jobs?sort=bogus')).status, 400);
  assert.equal((await user.get('/api/jobs?new_since=garbage')).status, 400);
  const facets = await user.get('/api/jobs/facets');
  assert.ok(facets.data.totals.active >= 5);
  assert.ok(facets.data.sources.some((s) => s.source === 'greenhouse'));
});

test('job detail, hide/unhide', async () => {
  const id = jobs.find((j) => j.title === 'Data Scientist').id;
  const d = await user.get(`/api/jobs/${id}`);
  assert.equal(d.status, 200);
  assert.equal(d.data.job.company, 'Acme Corp');
  await user.post(`/api/jobs/${id}/hide`);
  assert.ok(!(await user.get('/api/jobs')).data.jobs.some((j) => j.id === id));
  assert.ok((await other.get('/api/jobs?page_size=100')).data.jobs.some((j) => j.id === id), 'hiding is per-user');
  await user.del(`/api/jobs/${id}/hide`);
  assert.ok((await user.get('/api/jobs?page_size=100')).data.jobs.some((j) => j.id === id));
  assert.equal((await user.get('/api/jobs/999999')).status, 404);
});

test('application tracking lifecycle + export', async () => {
  const jobId = jobs[0].id;
  const c = await user.post('/api/applications', { job_id: jobId, status: 'saved' });
  assert.equal(c.status, 201);
  const appId = c.data.application.id;
  const up = await user.patch(`/api/applications/${appId}`, { status: 'applied', notes: 'Referred by Sam', next_step_at: '2030-01-15' });
  assert.equal(up.data.application.status, 'applied');
  assert.ok(up.data.application.applied_at, 'applied date stamped');
  assert.equal((await user.patch(`/api/applications/${appId}`, { next_step_at: '15/01/2030' })).status, 400);
  assert.equal((await other.patch(`/api/applications/${appId}`, { status: 'offer' })).status, 404);
  const list = await user.get('/api/applications');
  assert.equal(list.data.applications.length, 1);
  assert.equal(list.data.counts.applied, 1);
  const tracked = await user.get('/api/jobs?app_status=applied');
  assert.equal(tracked.data.total, 1);
  const csv = await user.get('/api/applications/export?format=csv');
  assert.match(csv.headers.get('content-type'), /text\/csv/);
  assert.ok(csv.data.toString().includes('Referred by Sam'));
});

test('jobs export as CSV and real Excel workbook', async () => {
  const csv = await user.get(`/api/jobs/export?format=csv&profile=${profileId}`);
  assert.equal(csv.status, 200);
  const text = csv.data.toString();
  assert.ok(text.includes('Match score') && text.includes('Senior Software Engineer, Payments'));
  const x = await user.get(`/api/jobs/export?format=xlsx&profile=${profileId}`);
  assert.match(x.headers.get('content-type'), /spreadsheetml/);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(x.data);
  const ws = wb.getWorksheet('Jobs');
  assert.equal(ws.getRow(1).getCell(1).value, 'Match score');
  assert.ok(ws.rowCount >= 2);
});

test('link verification marks closed postings dead and hides them', async () => {
  const verify = require('../src/services/verify');
  await db.query(`UPDATE jobs SET link_checked_at=NULL`);
  const r = await verify.verifyLinks({ limit: 50 });
  assert.ok(r.checked >= 5);
  const py = await db.one(`SELECT link_status, is_active FROM jobs WHERE title='Python Developer'`);
  assert.equal(py.link_status, 'dead');
  assert.equal(py.is_active, false);
  const list = await user.get('/api/jobs?page_size=100');
  assert.ok(!list.data.jobs.some((j) => j.title === 'Python Developer'));
  const single = await user.post(`/api/jobs/${jobs[0].id}/verify`);
  assert.equal(single.data.job.link_status, 'valid');
});

test('alerts: new matches create notifications once', async () => {
  const alerts = require('../src/services/alerts');
  // Simulate a brand-new job arriving after profile creation
  H.fixtures.greenhouseJobs.jobs.push({ id: 5, title: 'Staff Software Engineer', absolute_url: 'https://boards.greenhouse.io/acme/jobs/5',
    location: { name: 'Los Angeles, CA' }, updated_at: new Date().toISOString(), content: 'Python Go distributed systems $200,000 - $260,000' });
  await ingest.runIngest({ sources: ['companies'] });
  await require('../src/services/matching').matchProfile(profileId, { useAI: false });
  await db.query('UPDATE profiles SET alert_min_score=40 WHERE id=$1', [profileId]);
  const out = await alerts.sendMatchAlerts();
  assert.equal(out.length, 1);
  const n = await user.get('/api/notifications');
  assert.equal(n.data.notifications.length, 1);
  assert.match(n.data.notifications[0].title, /new job match/);
  assert.equal((await user.get('/api/auth/me')).data.unread, 1);
  assert.equal((await alerts.sendMatchAlerts()).length, 0, 'not re-notified');
  await user.post('/api/notifications/read-all');
  assert.equal((await user.get('/api/auth/me')).data.unread, 0);
  assert.equal((await other.get('/api/notifications')).data.notifications.length, 0);
});

test('company discovery finds an ATS board from a careers page and adds it', async () => {
  H.standardMocks([
    ['https://zeta.io/careers', () => H.htmlRes('<html><iframe src="https://boards.greenhouse.io/embed/job_board?for=zetaco"></iframe></html>')],
    ['boards-api.greenhouse.io/v1/boards/zetaco/jobs', () => H.jsonRes({ jobs: [{ id: 77, title: 'Product Designer', absolute_url: 'https://boards.greenhouse.io/zetaco/jobs/77', location: { name: 'Denver, CO' }, updated_at: new Date().toISOString(), content: 'Figma' }] })],
    ['boards-api.greenhouse.io/v1/boards/zetaco', () => H.jsonRes({ name: 'Zeta' })],
  ]);
  const d = await user.post('/api/companies/discover', { name: 'Zeta', domain: 'zeta.io' });
  assert.equal(d.status, 200);
  const found = d.data.candidates.find((c) => c.verified);
  assert.deepEqual([found.ats, found.token], ['greenhouse', 'zetaco']);
  assert.equal((await user.post('/api/companies', { name: 'Zeta', ats: 'greenhouse', token: 'nonexistent' })).status, 400);
  const add = await user.post('/api/companies', { name: 'Zeta', ats: 'greenhouse', token: 'zetaco', domain: 'zeta.io' });
  assert.equal(add.status, 201);
  await tasks.drain();
  const z = await user.get('/api/jobs?company=Zeta');
  assert.equal(z.data.jobs[0].title, 'Product Designer');
  assert.equal((await user.post('/api/companies/discover', { careersUrl: 'http://169.254.169.254/latest' })).status, 400);
  H.standardMocks();
});

test('admin endpoints are admin-only', async () => {
  for (const p of ['/api/admin/stats', '/api/admin/users', '/api/admin/settings', '/api/admin/sources', '/api/admin/tasks']) {
    assert.equal((await user.get(p)).status, 403, p);
    assert.equal((await admin.get(p)).status, 200, p);
  }
});

test('admin API configuration stores secrets encrypted and masked', async () => {
  const r = await admin.put('/api/admin/settings', { values: { ADZUNA_APP_ID: 'myid', ADZUNA_APP_KEY: 'supersecretkey1234', NOT_ALLOWED: 'x' } });
  assert.equal(r.status, 200);
  const key = r.data.settings.find((s) => s.key === 'ADZUNA_APP_KEY');
  assert.equal(key.configured, true);
  assert.ok(key.value.startsWith('••') && key.value.endsWith('1234'));
  const row = await db.one(`SELECT value FROM settings WHERE key='ADZUNA_APP_KEY'`);
  assert.ok(row.value.startsWith('enc:') && !row.value.includes('supersecret'));
  assert.equal(await db.one(`SELECT 1 FROM settings WHERE key='NOT_ALLOWED'`), null);
  // Adzuna is now configured → appears as configured source
  const src = await admin.get('/api/admin/sources');
  assert.equal(src.data.sources.find((s) => s.source === 'adzuna').configured, true);
  await admin.put('/api/admin/settings', { values: { ADZUNA_APP_ID: '', ADZUNA_APP_KEY: '' } });
});

test('admin: toggle sources, manage users and companies, run tasks', async () => {
  assert.equal((await admin.patch('/api/admin/sources/remotive', { enabled: false })).status, 200);
  const st = await ingest.runIngest({ sources: ['remotive'] });
  assert.equal(st.sources.remotive.skipped, 'disabled');
  await admin.patch('/api/admin/sources/remotive', { enabled: true });

  const users = (await admin.get('/api/admin/users')).data.users;
  const o = users.find((u) => u.email === 'other@x.com');
  assert.equal((await admin.patch(`/api/admin/users/${o.id}`, { is_active: false })).status, 200);
  assert.equal((await other.get('/api/profiles')).status, 401, 'disabled user is signed out');
  await admin.patch(`/api/admin/users/${o.id}`, { is_active: true });
  const me = users.find((u) => u.email === 'admin@x.com');
  assert.equal((await admin.patch(`/api/admin/users/${me.id}`, { role: 'user' })).status, 400, 'cannot demote self');

  const comps = (await admin.get('/api/admin/companies')).data.companies;
  assert.equal((await admin.patch(`/api/admin/companies/${comps[0].id}`, { status: 'disabled' })).status, 200);

  const run = await admin.post('/api/admin/run', { type: 'match_all' });
  assert.equal(run.status, 202);
  await tasks.drain();
  const t = (await admin.get('/api/admin/tasks')).data.tasks.find((x) => x.id === run.data.task.id);
  assert.equal(t.status, 'done');
  const stats = await admin.get('/api/admin/stats');
  assert.ok(stats.data.jobs.active >= 5 && stats.data.users.total === 3);
  assert.ok((await admin.get('/api/admin/audit')).data.audit.length >= 3);
});

test('task queue retries failures then marks failed', async () => {
  const orig = tasks.handlers.alerts;
  tasks.handlers.alerts = async () => { throw new Error('boom'); };
  const t = await tasks.enqueue('alerts', {});
  await db.query('UPDATE tasks SET max_attempts=2 WHERE id=$1', [t.id]);
  await tasks.drain();
  let row = await db.one('SELECT * FROM tasks WHERE id=$1', [t.id]);
  assert.equal(row.status, 'queued');
  assert.equal(row.attempts, 1);
  await db.query('UPDATE tasks SET run_after=now() WHERE id=$1', [t.id]);
  await tasks.drain();
  row = await db.one('SELECT * FROM tasks WHERE id=$1', [t.id]);
  assert.equal(row.status, 'failed');
  assert.equal(row.error, 'boom');
  tasks.handlers.alerts = orig;
});

test('cron endpoint requires secret and runs the daily pipeline', async () => {
  const anon = client();
  assert.equal((await anon.post('/api/cron/daily', {}, { csrf: false })).status, 401);
  assert.equal((await anon.post('/api/cron/daily', {}, { csrf: false, headers: { authorization: 'Bearer nope' } })).status, 401);
  const r = await anon.post('/api/cron/daily?wait=1', {}, { csrf: false, headers: { authorization: 'Bearer cron-test-secret' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.ok, true);
  assert.ok(r.data.result.ingest && r.data.result.match && r.data.result.verify);
  const facets = await user.get('/api/jobs/facets');
  assert.ok(facets.data.lastRun && facets.data.lastRun.at);
  const q = await anon.get('/api/cron/verify_links?key=cron-test-secret');
  assert.equal(q.status, 202);
});

test('account: change password, delete account', async () => {
  const c = client();
  await c.post('/api/auth/register', { email: 'temp@x.com', password: 'secret123' });
  const c2 = client();
  await c2.post('/api/auth/login', { email: 'temp@x.com', password: 'secret123' });
  assert.equal((await c.post('/api/auth/change-password', { currentPassword: 'wrong', newPassword: 'newpass123' })).status, 400);
  assert.equal((await c.post('/api/auth/change-password', { currentPassword: 'secret123', newPassword: 'newpass123' })).status, 200);
  assert.equal((await c2.get('/api/profiles')).status, 401, 'other sessions revoked');
  assert.equal((await c.get('/api/profiles')).status, 200, 'current session kept');
  assert.equal((await c.del('/api/auth/me', { password: 'newpass123' })).status, 200);
  assert.equal((await client().post('/api/auth/login', { email: 'temp@x.com', password: 'newpass123' })).status, 401);
});

test('SPA and security headers are served', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(res.headers.get('x-powered-by'), null);
  const deep = await fetch(`${base}/some/deep/link`);
  assert.equal(deep.status, 200);
  const api404 = await fetch(`${base}/api/nope`);
  assert.equal(api404.status, 404);
  const js = await fetch(`${base}/js/main.js`);
  assert.equal(js.status, 200);
});
