'use strict';
const express = require('express');
const db = require('../db');
const v = require('../validate');
const { requireAuth, HttpError } = require('../auth');
const verify = require('../services/verify');
const exporter = require('../services/export');
const { STATES } = require('../services/normalize');

const router = express.Router();
router.use(requireAuth);

const SORTS = ['match', 'newest', 'salary', 'company', 'relevance'];

/** Build the WHERE clause for job listing / export from query params. */
async function buildQuery(req, { forExport = false } = {}) {
  const q = req.query;
  const params = [req.user.id];
  const where = [];
  const p = (val) => { params.push(val); return `$${params.length}`; };

  let profileId = null;
  if (q.profile) {
    profileId = v.id(q.profile);
    const owns = await db.one('SELECT 1 FROM profiles WHERE id=$1 AND user_id=$2', [profileId, req.user.id]);
    if (!owns) throw new HttpError(404, 'Profile not found');
  }

  const includeInactive = q.include_closed === 'true';
  if (!includeInactive) where.push('j.is_active');
  where.push(`j.link_status <> 'dead'`);

  const text = v.str(q.q, { max: 200, field: 'Search' });
  if (text) where.push(`j.search @@ websearch_to_tsquery('english', ${p(text)})`);
  if (q.state) {
    const states = String(q.state).split(',').map((s) => s.trim().toUpperCase()).filter((s) => STATES[s]);
    if (states.length) where.push(`j.state = ANY(${p(states)}::text[])`);
  }
  if (q.location) where.push(`j.location ILIKE ${p(`%${v.str(q.location, { max: 100 })}%`)}`);
  const workplace = v.oneOf(q.workplace, ['remote', 'hybrid', 'onsite', 'unknown'], 'workplace');
  if (workplace === 'remote') where.push('j.is_remote');
  else if (workplace) where.push(`j.workplace = ${p(workplace)}`);
  if (q.company) where.push(`j.company ILIKE ${p(`%${v.str(q.company, { max: 100 })}%`)}`);
  if (q.category) where.push(`j.category = ${p(v.str(q.category, { max: 100 }))}`);
  if (q.industry) where.push(`j.industry = ${p(v.str(q.industry, { max: 100 }))}`);
  if (q.source) where.push(`${p(String(q.source))} = ANY(j.sources)`);
  const exp = v.oneOf(q.experience, ['internship', 'entry', 'mid', 'senior', 'lead'], 'experience');
  if (exp) where.push(`j.experience_level = ${p(exp)}`);
  const minSalary = v.int(q.min_salary, { min: 0, max: 2000000, field: 'min_salary' });
  if (minSalary) where.push(`COALESCE(j.salary_max, j.salary_min) >= ${p(minSalary)}`);
  if (q.has_salary === 'true') where.push('j.salary_min IS NOT NULL');
  const days = v.int(q.posted_within, { min: 1, max: 365, field: 'posted_within' });
  if (days) where.push(`COALESCE(j.posted_at, j.first_seen_at) >= now() - (${p(String(days))} || ' days')::interval`);
  if (q.verified === 'true') where.push(`j.link_status = 'valid'`);
  if (q.new_since) {
    const d = new Date(String(q.new_since));
    if (Number.isNaN(d.getTime())) throw new HttpError(400, 'new_since must be a date');
    where.push(`j.first_seen_at >= ${p(d.toISOString())}`);
  }
  if (q.include_hidden !== 'true') where.push('h.job_id IS NULL');
  const appStatus = v.oneOf(q.app_status, ['any', 'none', 'saved', 'applied', 'interviewing', 'offer', 'rejected', 'withdrawn'], 'app_status');
  if (appStatus === 'any') where.push('a.id IS NOT NULL');
  else if (appStatus === 'none') where.push('a.id IS NULL');
  else if (appStatus) where.push(`a.status = ${p(appStatus)}`);

  let join = '';
  let scoreSel = 'NULL::int AS score, NULL::int AS ai_score, NULL::jsonb AS reasons, NULL::text AS ai_summary';
  if (profileId) {
    join = `JOIN matches m ON m.job_id=j.id AND m.profile_id=${p(profileId)}`;
    scoreSel = 'm.score, m.ai_score, m.reasons, m.ai_summary';
    const minScore = v.int(q.min_score, { min: 0, max: 100, field: 'min_score' });
    if (minScore) where.push(`COALESCE(m.ai_score, m.score) >= ${p(minScore)}`);
  }

  const sort = v.oneOf(q.sort, SORTS, 'sort') || (profileId ? 'match' : text ? 'relevance' : 'newest');
  let order;
  switch (sort) {
    case 'match': order = profileId ? 'COALESCE(m.ai_score, m.score) DESC, j.id DESC' : 'COALESCE(j.posted_at, j.first_seen_at) DESC'; break;
    case 'salary': order = 'COALESCE(j.salary_max, j.salary_min) DESC NULLS LAST, j.id DESC'; break;
    case 'company': order = 'j.company ASC, j.title ASC'; break;
    case 'relevance': order = text ? `ts_rank(j.search, websearch_to_tsquery('english', $${params.indexOf(text) + 1})) DESC, j.id DESC` : 'COALESCE(j.posted_at, j.first_seen_at) DESC'; break;
    default: order = 'COALESCE(j.posted_at, j.first_seen_at) DESC, j.id DESC';
  }

  const pageSize = forExport ? 5000 : v.int(q.page_size, { min: 1, max: 100, field: 'page_size' }) || 25;
  const page = forExport ? 1 : v.int(q.page, { min: 1, max: 10000, field: 'page' }) || 1;
  const base = `FROM jobs j ${join}
    LEFT JOIN hidden_jobs h ON h.job_id=j.id AND h.user_id=$1
    LEFT JOIN applications a ON a.job_id=j.id AND a.user_id=$1
    WHERE ${where.join(' AND ')}`;
  return { base, params, order, page, pageSize, scoreSel, profileId };
}

const LIST_COLS = `j.id, j.title, j.company, j.location, j.state, j.is_remote, j.workplace, j.employment_type,
  j.experience_level, j.salary_min, j.salary_max, j.url, j.apply_url, j.posted_at, j.first_seen_at, j.last_seen_at,
  j.sources, j.link_status, j.link_checked_at, j.is_active, j.category, j.industry, left(j.description, 280) AS snippet,
  a.status AS app_status, a.id AS application_id, (h.job_id IS NOT NULL) AS hidden`;

router.get('/', async (req, res) => {
  const b = await buildQuery(req);
  const [rows, total] = await Promise.all([
    db.many(`SELECT ${LIST_COLS}, ${b.scoreSel} ${b.base} ORDER BY ${b.order} LIMIT ${b.pageSize} OFFSET ${(b.page - 1) * b.pageSize}`, b.params),
    db.one(`SELECT count(*)::int AS n ${b.base}`, b.params),
  ]);
  res.json({ jobs: rows, total: total.n, page: b.page, pageSize: b.pageSize, pages: Math.ceil(total.n / b.pageSize) });
});

router.get('/export', async (req, res) => {
  const format = v.oneOf(req.query.format, ['csv', 'xlsx'], 'format') || 'csv';
  const b = await buildQuery(req, { forExport: true });
  const rows = await db.many(
    `SELECT j.*, ${b.scoreSel}, a.status AS app_status ${b.base} ORDER BY ${b.order} LIMIT 5000`, b.params
  );
  await exporter.sendJobs(res, rows, format, { withScore: Boolean(b.profileId) });
});

router.get('/facets', async (req, res) => {
  const [states, sources, companies, totals, categories, industries] = await Promise.all([
    db.many(`SELECT state, count(*)::int AS n FROM jobs WHERE is_active AND state IS NOT NULL GROUP BY state ORDER BY n DESC`),
    db.many(`SELECT s AS source, count(*)::int AS n FROM jobs, unnest(sources) s WHERE is_active GROUP BY s ORDER BY n DESC`),
    db.many(`SELECT company, count(*)::int AS n FROM jobs WHERE is_active GROUP BY company ORDER BY n DESC LIMIT 60`),
    db.one(`SELECT count(*)::int AS active,
              count(*) FILTER (WHERE is_remote)::int AS remote,
              count(*) FILTER (WHERE link_status='valid')::int AS verified,
              count(*) FILTER (WHERE first_seen_at > now() - interval '24 hours')::int AS new24h
            FROM jobs WHERE is_active`),
    db.many(`SELECT category AS key, count(*)::int AS n FROM jobs WHERE is_active AND category IS NOT NULL GROUP BY 1 ORDER BY n DESC`),
    db.many(`SELECT industry AS key, count(*)::int AS n FROM jobs WHERE is_active AND industry IS NOT NULL GROUP BY 1 ORDER BY n DESC`),
  ]);
  const last = await db.one(`SELECT value, updated_at FROM settings WHERE key='last_daily_run'`);
  res.json({ states, sources, companies, totals, categories, industries, lastRun: last ? { ...JSON.parse(last.value), at: last.updated_at } : null });
});

router.get('/:id', async (req, res) => {
  const id = v.id(req.params.id);
  const job = await db.one(
    `SELECT j.*, a.id AS application_id, a.status AS app_status, (h.job_id IS NOT NULL) AS hidden
       FROM jobs j LEFT JOIN applications a ON a.job_id=j.id AND a.user_id=$2
       LEFT JOIN hidden_jobs h ON h.job_id=j.id AND h.user_id=$2 WHERE j.id=$1`,
    [id, req.user.id]
  );
  if (!job) throw new HttpError(404, 'Job not found');
  const matches = await db.many(
    `SELECT p.id AS profile_id, p.name AS profile_name, m.score, m.ai_score, m.reasons, m.ai_summary
       FROM matches m JOIN profiles p ON p.id=m.profile_id WHERE m.job_id=$1 AND p.user_id=$2 ORDER BY m.score DESC`,
    [id, req.user.id]
  );
  res.json({ job, matches });
});

router.post('/:id/hide', async (req, res) => {
  const id = v.id(req.params.id);
  await db.query('INSERT INTO hidden_jobs(user_id, job_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [req.user.id, id]);
  res.json({ ok: true });
});

router.delete('/:id/hide', async (req, res) => {
  const id = v.id(req.params.id);
  await db.query('DELETE FROM hidden_jobs WHERE user_id=$1 AND job_id=$2', [req.user.id, id]);
  res.json({ ok: true });
});

router.post('/:id/verify', async (req, res) => {
  const id = v.id(req.params.id);
  const exists = await db.one('SELECT id FROM jobs WHERE id=$1', [id]);
  if (!exists) throw new HttpError(404, 'Job not found');
  await verify.verifyLinks({ jobIds: [id] });
  const job = await db.one('SELECT id, link_status, link_http_status, link_checked_at, is_active FROM jobs WHERE id=$1', [id]);
  res.json({ job });
});

module.exports = router;
