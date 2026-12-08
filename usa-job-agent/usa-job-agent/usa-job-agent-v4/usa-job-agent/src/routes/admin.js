'use strict';
const express = require('express');
const db = require('../db');
const v = require('../validate');
const { requireAdmin, HttpError } = require('../auth');
const settings = require('../services/settings');
const tasks = require('../services/tasks');
const alerts = require('../services/alerts');
const ingest = require('../services/ingest');
const { AGGREGATORS, isConfigured } = require('../sources/aggregators');

const router = express.Router();
router.use(requireAdmin);

async function audit(req, action, details = {}) {
  await db.query('INSERT INTO audit_log(user_id, action, details) VALUES ($1,$2,$3)', [req.user.id, action, details]);
}

router.get('/stats', async (_req, res) => {
  const [users, jobs, profiles, apps, companies, taskStats, bySource, daily] = await Promise.all([
    db.one(`SELECT count(*)::int AS total, count(*) FILTER (WHERE created_at > now() - interval '7 days')::int AS new7d,
              count(*) FILTER (WHERE last_login_at > now() - interval '7 days')::int AS active7d FROM users`),
    db.one(`SELECT count(*)::int AS total, count(*) FILTER (WHERE is_active)::int AS active,
              count(*) FILTER (WHERE link_status='valid')::int AS verified, count(*) FILTER (WHERE link_status='dead')::int AS dead,
              count(*) FILTER (WHERE first_seen_at > now() - interval '24 hours')::int AS new24h,
              count(*) FILTER (WHERE array_length(sources,1) > 1)::int AS multi_source FROM jobs`),
    db.one('SELECT count(*)::int AS total FROM profiles'),
    db.one('SELECT count(*)::int AS total FROM applications'),
    db.one(`SELECT count(*)::int AS total, count(*) FILTER (WHERE status='active')::int AS active,
              count(*) FILTER (WHERE status='invalid')::int AS invalid FROM companies`),
    db.many(`SELECT status, count(*)::int AS n FROM tasks WHERE created_at > now() - interval '7 days' GROUP BY status`),
    db.many(`SELECT s AS source, count(*)::int AS n FROM jobs, unnest(sources) s WHERE is_active GROUP BY s ORDER BY n DESC`),
    db.many(`SELECT date_trunc('day', first_seen_at)::date AS day, count(*)::int AS n FROM jobs
              WHERE first_seen_at > now() - interval '14 days' GROUP BY 1 ORDER BY 1`),
  ]);
  res.json({ users, jobs, profiles, applications: apps, companies, tasks: taskStats, bySource, daily });
});

router.get('/users', async (_req, res) => {
  const rows = await db.many(
    `SELECT u.id, u.email, u.name, u.role, u.is_active, u.created_at, u.last_login_at,
            (SELECT count(*)::int FROM profiles p WHERE p.user_id=u.id) AS profiles,
            (SELECT count(*)::int FROM applications a WHERE a.user_id=u.id) AS applications
       FROM users u ORDER BY u.created_at DESC LIMIT 1000`
  );
  res.json({ users: rows });
});

router.patch('/users/:id', async (req, res) => {
  const id = v.id(req.params.id);
  const role = v.oneOf(req.body.role, ['user', 'admin'], 'role');
  const isActive = v.bool(req.body.is_active);
  if (id === Number(req.user.id) && (role === 'user' || isActive === false)) {
    throw new HttpError(400, 'You cannot demote or disable your own account');
  }
  const u = await db.one(
    `UPDATE users SET role=COALESCE($2, role), is_active=COALESCE($3, is_active),
       token_version = token_version + CASE WHEN $3 = FALSE THEN 1 ELSE 0 END
     WHERE id=$1 RETURNING id, email, name, role, is_active`,
    [id, role ?? null, isActive ?? null]
  );
  if (!u) throw new HttpError(404, 'User not found');
  await audit(req, 'user_updated', { id, role, isActive });
  res.json({ user: u });
});

router.get('/settings', async (_req, res) => {
  res.json({ settings: await settings.publicView() });
});

router.put('/settings', async (req, res) => {
  if (!req.body || typeof req.body.values !== 'object') throw new HttpError(400, 'values object required');
  await settings.setMany(req.body.values);
  await audit(req, 'settings_updated', { keys: Object.keys(req.body.values) });
  res.json({ settings: await settings.publicView() });
});

router.post('/test-email', async (req, res) => {
  const to = v.email(req.body.to || req.user.email);
  const r = await alerts.sendEmail(to, 'USA Job Discovery Agent – test email', 'Email alerts are configured correctly.', '<p>Email alerts are configured correctly.</p>');
  if (!r.sent) throw new HttpError(400, r.reason || 'Email not sent');
  res.json({ ok: true });
});

router.get('/sources', async (_req, res) => {
  await ingest.ensureSourceRows();
  const rows = await db.many('SELECT * FROM source_status ORDER BY source');
  const out = [];
  for (const r of rows) {
    const src = AGGREGATORS[r.source];
    out.push({
      ...r,
      label: src ? src.label : 'Company career pages (ATS boards)',
      tier: src ? src.tier : 'free',
      requires: src ? [...(src.keys || []), ...(src.keysAny ? [src.keysAny.join(' or ')] : [])] : [],
      configured: src ? await isConfigured(src) : true,
    });
  }
  res.json({ sources: out });
});

router.patch('/sources/:name', async (req, res) => {
  const enabled = v.bool(req.body.enabled);
  if (enabled === undefined) throw new HttpError(400, 'enabled is required');
  const r = await db.one('UPDATE source_status SET enabled=$2 WHERE source=$1 RETURNING *', [req.params.name, enabled]);
  if (!r) throw new HttpError(404, 'Unknown source');
  await audit(req, 'source_toggled', { source: req.params.name, enabled });
  res.json({ source: r });
});

router.post('/run', async (req, res) => {
  const type = v.oneOf(req.body.type, ['daily', 'ingest', 'verify_links', 'match_all', 'alerts', 'discover_companies', 'market_report'], 'type');
  if (!type) throw new HttpError(400, 'type is required');
  const payload = {};
  if (Array.isArray(req.body.sources)) payload.sources = req.body.sources.map(String).slice(0, 20);
  const t = await tasks.enqueue(type, payload, { createdBy: req.user.id, dedupe: true });
  await audit(req, 'task_started', { type, id: t.id });
  res.status(202).json({ task: t });
});

router.get('/tasks', async (_req, res) => {
  const rows = await db.many(
    `SELECT id, type, payload, status, attempts, error, result, created_at, started_at, finished_at
       FROM tasks ORDER BY id DESC LIMIT 50`
  );
  res.json({ tasks: rows });
});

router.get('/companies', async (_req, res) => {
  const rows = await db.many(`SELECT c.*, u.email AS added_by_email FROM companies c LEFT JOIN users u ON u.id=c.added_by ORDER BY c.status, c.name`);
  res.json({ companies: rows });
});

router.patch('/companies/:id', async (req, res) => {
  const status = v.oneOf(req.body.status, ['active', 'disabled', 'invalid', 'pending'], 'status');
  const c = await db.one('UPDATE companies SET status=COALESCE($2,status) WHERE id=$1 RETURNING *', [v.id(req.params.id), status ?? null]);
  if (!c) throw new HttpError(404, 'Company not found');
  await audit(req, 'company_updated', { id: c.id, status });
  res.json({ company: c });
});

router.delete('/companies/:id', async (req, res) => {
  const r = await db.query('DELETE FROM companies WHERE id=$1', [v.id(req.params.id)]);
  if (!r.rowCount) throw new HttpError(404, 'Company not found');
  await audit(req, 'company_deleted', { id: req.params.id });
  res.json({ ok: true });
});

router.get('/audit', async (_req, res) => {
  const rows = await db.many(
    `SELECT a.*, u.email FROM audit_log a LEFT JOIN users u ON u.id=a.user_id ORDER BY a.id DESC LIMIT 200`
  );
  res.json({ audit: rows });
});

module.exports = router;
