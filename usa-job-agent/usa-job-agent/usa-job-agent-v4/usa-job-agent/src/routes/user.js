'use strict';
// Per-user resources: search profiles, applications, notifications, companies.
const express = require('express');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const v = require('../validate');
const config = require('../config');
const { requireAuth, HttpError } = require('../auth');
const matching = require('../services/matching');
const tasks = require('../services/tasks');
const discovery = require('../services/discovery');
const exporter = require('../services/export');

const router = express.Router();
router.use(['/profiles', '/applications', '/notifications', '/companies', '/tasks'], requireAuth);

const MAX_PROFILES = 10;

// ---------- Profiles ----------
function profileInput(b, partial = false) {
  const out = {
    name: v.str(b.name, { field: 'Profile name', max: 80, required: !partial }),
    titles: v.list(b.titles, { field: 'Job titles', maxItems: 15 }),
    keywords: v.list(b.keywords, { field: 'Keywords', maxItems: 30 }),
    skills: v.list(b.skills, { field: 'Skills', maxItems: 50 }),
    exclude_keywords: v.list(b.exclude_keywords, { field: 'Excluded keywords', maxItems: 30 }),
    locations: v.list(b.locations, { field: 'Locations', maxItems: 20 }),
    remote_pref: v.oneOf(b.remote_pref, ['any', 'remote', 'onsite', 'hybrid'], 'Remote preference'),
    experience_level: v.oneOf(b.experience_level, ['any', 'internship', 'entry', 'mid', 'senior', 'lead'], 'Experience level'),
    min_salary: b.min_salary === '' || b.min_salary === null ? null : v.int(b.min_salary, { min: 0, max: 2000000, field: 'Minimum salary' }),
    employment_types: v.list(b.employment_types, { field: 'Employment types', maxItems: 6 }),
    resume_text: v.str(b.resume_text, { field: 'Résumé', max: 30000 }),
    alert_enabled: v.bool(b.alert_enabled),
    alert_email: v.bool(b.alert_email),
    alert_min_score: v.int(b.alert_min_score, { min: 0, max: 100, field: 'Alert threshold' }),
  };
  if (!partial && !(out.titles && out.titles.length) && !(out.keywords && out.keywords.length) && !(out.skills && out.skills.length)) {
    throw new HttpError(400, 'Add at least one job title, keyword or skill');
  }
  return out;
}

async function ownedProfile(req) {
  const p = await db.one('SELECT * FROM profiles WHERE id=$1 AND user_id=$2', [v.id(req.params.id), req.user.id]);
  if (!p) throw new HttpError(404, 'Profile not found');
  return p;
}

router.get('/profiles', async (req, res) => {
  const rows = await db.many(
    `SELECT p.*, (SELECT count(*)::int FROM matches m JOIN jobs j ON j.id=m.job_id WHERE m.profile_id=p.id AND j.is_active) AS match_count,
            (SELECT count(*)::int FROM matches m JOIN jobs j ON j.id=m.job_id WHERE m.profile_id=p.id AND j.is_active AND COALESCE(m.ai_score,m.score) >= 70) AS strong_count
       FROM profiles p WHERE p.user_id=$1 ORDER BY p.created_at`,
    [req.user.id]
  );
  res.json({ profiles: rows });
});

router.get('/profiles/:id', async (req, res) => {
  res.json({ profile: await ownedProfile(req) });
});

router.post('/profiles', async (req, res) => {
  const n = await db.one('SELECT count(*)::int AS n FROM profiles WHERE user_id=$1', [req.user.id]);
  if (n.n >= MAX_PROFILES) throw new HttpError(400, `You can have up to ${MAX_PROFILES} profiles`);
  const p = profileInput(req.body);
  const row = await db.one(
    `INSERT INTO profiles(user_id, name, titles, keywords, skills, exclude_keywords, locations, remote_pref,
       experience_level, min_salary, employment_types, resume_text, alert_enabled, alert_email, alert_min_score)
     VALUES ($1,$2,$3,$4,$5,$6,$7,COALESCE($8,'any'),COALESCE($9,'any'),$10,$11,COALESCE($12,''),COALESCE($13,TRUE),COALESCE($14,FALSE),COALESCE($15,60))
     RETURNING *`,
    [req.user.id, p.name, p.titles || [], p.keywords || [], p.skills || [], p.exclude_keywords || [], p.locations || [],
      p.remote_pref, p.experience_level, p.min_salary ?? null, p.employment_types || [], p.resume_text, p.alert_enabled, p.alert_email, p.alert_min_score]
  );
  const result = await matching.matchProfile(row.id, { useAI: false });
  await tasks.enqueue('match_profile', { profileId: Number(row.id), useAI: true }, { createdBy: req.user.id, dedupe: true });
  // Mark matches from the very first run as already-notified so users are not
  // alerted about jobs they can already see on screen.
  await db.query('UPDATE matches SET notified=TRUE WHERE profile_id=$1', [row.id]);
  res.status(201).json({ profile: row, match: result });
});

router.put('/profiles/:id', async (req, res) => {
  const existing = await ownedProfile(req);
  const p = profileInput(req.body, true);
  const fields = Object.entries(p).filter(([, val]) => val !== undefined);
  if (fields.length) {
    const sets = fields.map(([k], i) => `${k}=$${i + 2}`).join(', ');
    await db.query(`UPDATE profiles SET ${sets}, updated_at=now() WHERE id=$1`, [existing.id, ...fields.map(([, val]) => val)]);
  }
  const profile = await db.one('SELECT * FROM profiles WHERE id=$1', [existing.id]);
  const match = await matching.matchProfile(existing.id, { useAI: false });
  await tasks.enqueue('match_profile', { profileId: Number(existing.id), useAI: true }, { createdBy: req.user.id, dedupe: true });
  res.json({ profile, match });
});

router.post('/profiles/:id/match', async (req, res) => {
  const p = await ownedProfile(req);
  const match = await matching.matchProfile(p.id, { useAI: false });
  await tasks.enqueue('match_profile', { profileId: Number(p.id), useAI: true }, { createdBy: req.user.id, dedupe: true });
  res.json({ match });
});

router.delete('/profiles/:id', async (req, res) => {
  const p = await ownedProfile(req);
  await db.query('DELETE FROM profiles WHERE id=$1', [p.id]);
  res.json({ ok: true });
});

// ---------- Applications ----------
const APP_STATUSES = ['saved', 'applied', 'interviewing', 'offer', 'rejected', 'withdrawn'];

async function listApplications(userId, status) {
  return db.many(
    `SELECT a.*, j.title, j.company, j.location, j.url, j.apply_url, j.salary_min, j.salary_max, j.is_active, j.link_status, j.posted_at
       FROM applications a JOIN jobs j ON j.id=a.job_id
      WHERE a.user_id=$1 AND ($2::text IS NULL OR a.status=$2) ORDER BY a.updated_at DESC`,
    [userId, status || null]
  );
}

router.get('/applications', async (req, res) => {
  const status = v.oneOf(req.query.status, APP_STATUSES, 'status');
  const rows = await listApplications(req.user.id, status);
  const counts = await db.many('SELECT status, count(*)::int AS n FROM applications WHERE user_id=$1 GROUP BY status', [req.user.id]);
  res.json({ applications: rows, counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) });
});

router.get('/applications/export', async (req, res) => {
  const format = v.oneOf(req.query.format, ['csv', 'xlsx'], 'format') || 'csv';
  await exporter.sendApplications(res, await listApplications(req.user.id, null), format);
});

router.post('/applications', async (req, res) => {
  const jobId = v.id(req.body.job_id);
  const status = v.oneOf(req.body.status, APP_STATUSES, 'status') || 'saved';
  const job = await db.one('SELECT id FROM jobs WHERE id=$1', [jobId]);
  if (!job) throw new HttpError(404, 'Job not found');
  const row = await db.one(
    `INSERT INTO applications(user_id, job_id, status, applied_at)
     VALUES ($1,$2,$3, CASE WHEN $3='applied' THEN CURRENT_DATE END)
     ON CONFLICT (user_id, job_id) DO UPDATE SET status=EXCLUDED.status, updated_at=now(),
       applied_at=COALESCE(applications.applied_at, EXCLUDED.applied_at)
     RETURNING *`,
    [req.user.id, jobId, status]
  );
  res.status(201).json({ application: row });
});

router.patch('/applications/:id', async (req, res) => {
  const id = v.id(req.params.id);
  const b = req.body;
  const upd = {
    status: v.oneOf(b.status, APP_STATUSES, 'status'),
    notes: v.str(b.notes, { max: 10000, field: 'Notes' }),
    contact: v.str(b.contact, { max: 300, field: 'Contact' }),
    applied_at: v.date(b.applied_at, 'Applied date'),
    next_step_at: v.date(b.next_step_at, 'Next step date'),
  };
  const fields = Object.entries(upd).filter(([, val]) => val !== undefined);
  if (!fields.length) throw new HttpError(400, 'Nothing to update');
  let sets = fields.map(([k], i) => `${k}=$${i + 3}`).join(', ');
  // Moving to "applied" stamps today's date unless one is already recorded.
  if (upd.status === 'applied' && upd.applied_at === undefined) sets += ', applied_at=COALESCE(applied_at, CURRENT_DATE)';
  const row = await db.one(
    `UPDATE applications SET ${sets}, updated_at=now() WHERE id=$1 AND user_id=$2 RETURNING *`,
    [id, req.user.id, ...fields.map(([, val]) => val)]
  );
  if (!row) throw new HttpError(404, 'Application not found');
  res.json({ application: row });
});

router.delete('/applications/:id', async (req, res) => {
  const r = await db.query('DELETE FROM applications WHERE id=$1 AND user_id=$2', [v.id(req.params.id), req.user.id]);
  if (!r.rowCount) throw new HttpError(404, 'Application not found');
  res.json({ ok: true });
});

// ---------- Notifications ----------
router.get('/notifications', async (req, res) => {
  const rows = await db.many('SELECT * FROM notifications WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100', [req.user.id]);
  res.json({ notifications: rows });
});

router.post('/notifications/read-all', async (req, res) => {
  await db.query('UPDATE notifications SET read_at=now() WHERE user_id=$1 AND read_at IS NULL', [req.user.id]);
  res.json({ ok: true });
});

router.post('/notifications/:id/read', async (req, res) => {
  await db.query('UPDATE notifications SET read_at=now() WHERE id=$1 AND user_id=$2', [v.id(req.params.id), req.user.id]);
  res.json({ ok: true });
});

// ---------- Companies & career-page discovery ----------
const discoverLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: config.isTest ? 1000 : 30,
  keyGenerator: (req) => `u${req.user.id}`,
  message: { error: 'Discovery limit reached (30/hour). Please try again later.' },
});

router.get('/companies', async (req, res) => {
  const q = v.str(req.query.q, { max: 100 });
  const rows = await db.many(
    `SELECT c.id, c.name, c.domain, c.careers_url, c.ats, c.ats_token, c.status, c.last_checked_at, c.jobs_found, c.last_error,
            (SELECT count(*)::int FROM jobs j WHERE j.company_id=c.id AND j.is_active) AS active_jobs
       FROM companies c WHERE ($1::text IS NULL OR c.name ILIKE '%' || $1 || '%' OR c.domain ILIKE '%' || $1 || '%')
      ORDER BY c.name LIMIT 500`,
    [q || null]
  );
  res.json({ companies: rows });
});

router.post('/companies/discover', discoverLimiter, async (req, res) => {
  const name = v.str(req.body.name, { max: 120, field: 'Company name' });
  const domain = v.str(req.body.domain, { max: 200, field: 'Website' });
  const careersUrl = v.str(req.body.careersUrl, { max: 500, field: 'Careers URL' });
  if (!name && !domain && !careersUrl) throw new HttpError(400, 'Enter a company name, website or careers page URL');
  if (careersUrl && !discovery.isPublicHttpUrl(careersUrl.startsWith('http') ? careersUrl : `https://${careersUrl}`)) {
    throw new HttpError(400, 'Careers URL must be a public http(s) address');
  }
  const result = await discovery.discover({ name, domain, careersUrl: careersUrl && !careersUrl.startsWith('http') ? `https://${careersUrl}` : careersUrl });
  res.json(result);
});

router.post('/companies', discoverLimiter, async (req, res) => {
  const name = v.str(req.body.name, { max: 120, field: 'Company name', required: true });
  const ats = v.oneOf(req.body.ats, ['greenhouse', 'lever', 'ashby', 'smartrecruiters', 'workable', 'workday', 'recruitee', 'breezy', 'bamboohr', 'jsonld'], 'ATS');
  const token = v.str(req.body.token, { max: 500, field: 'Board token', required: true });
  if (!ats) throw new HttpError(400, 'ATS is required');
  const tokenOk = ats === 'jsonld' ? discovery.isPublicHttpUrl(token)
    : ats === 'workday' ? /^[a-z0-9-]+\|wd\d+\|[A-Za-z0-9_-]+$/.test(token) : /^[A-Za-z0-9_.%-]+$/.test(token);
  if (!tokenOk) throw new HttpError(400, 'Invalid board token');
  // Probe before saving so only real boards enter the shared company list.
  const { ATS } = require('../sources/ats');
  try { await ATS[ats].probe(token); } catch (e) { throw new HttpError(400, `Could not reach that ${ats} board (${e.message})`); }
  const company = await discovery.saveCompany({
    name, ats, token, domain: v.str(req.body.domain, { max: 200 }), careersUrl: v.str(req.body.careersUrl, { max: 500 }), userId: req.user.id,
  });
  const task = await tasks.enqueue('ingest', { sources: ['companies'], companyIds: [Number(company.id)], force: true }, { createdBy: req.user.id });
  await db.query('INSERT INTO audit_log(user_id, action, details) VALUES ($1,$2,$3)', [req.user.id, 'company_added', { id: company.id, ats, token }]);
  res.status(201).json({ company, taskId: task.id });
});

router.get('/tasks/:id', async (req, res) => {
  const t = await db.one('SELECT id, type, status, error, result, created_at, finished_at FROM tasks WHERE id=$1 AND (created_by=$2 OR $3)',
    [v.id(req.params.id), req.user.id, req.user.role === 'admin']);
  if (!t) throw new HttpError(404, 'Task not found');
  res.json({ task: t });
});

module.exports = router;
