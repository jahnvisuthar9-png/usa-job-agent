'use strict';
// Multi-source ingestion: pulls jobs from aggregators and company ATS boards,
// keeps US (and US-eligible remote) jobs, deduplicates across sources and
// upserts into Postgres.

const db = require('../db');
const config = require('../config');
const { ATS } = require('../sources/ats');
const { AGGREGATORS, isConfigured } = require('../sources/aggregators');
const N = require('./normalize');
const { classifyCategory, classifyIndustry } = require('./classify');

const US_ONLY_SOURCES = new Set(['usajobs', 'adzuna', 'jooble', 'jobicy', 'jsearch', 'careerjet', 'googlejobs']);
const ALL_SOURCES = ['companies', ...Object.keys(AGGREGATORS)];

function safeDate(v) {
  if (v === null || v === undefined || v === '') return null;
  let d;
  if (typeof v === 'number' || /^\d+$/.test(String(v))) {
    const n = Number(v);
    d = new Date(n < 1e12 ? n * 1000 : n);
  } else d = new Date(v);
  if (Number.isNaN(d.getTime())) return null;
  if (d.getTime() > Date.now() + 86400000) return null;
  return d.toISOString();
}

function cleanInt(v) {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n > 0 && n < 5000000 ? n : null;
}

/** Normalize one raw job; returns null if it is not a US / US-eligible job. */
function normalizeJob(raw, companyId = null, companyIndustry = null) {
  if (!raw || !raw.title || !raw.url || !raw.company) return null;
  let url;
  try { url = new URL(raw.url).toString(); } catch { return null; }
  const location = String(raw.location || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const loc = N.classifyLocation(location);
  if (loc.isUS === false) return null;
  if (loc.isUS === null && !loc.isRemote && !US_ONLY_SOURCES.has(raw.source)) return null;
  const description = String(raw.description || '').slice(0, config.maxDescriptionChars);
  const isRemote = loc.isRemote;
  const workplace = N.inferWorkplace(location, description);
  const job = {
    title: String(raw.title).trim().slice(0, 300),
    company: String(raw.company).trim().slice(0, 200),
    company_id: companyId,
    location: location || (US_ONLY_SOURCES.has(raw.source) ? 'United States' : ''),
    state: loc.state,
    is_remote: isRemote || workplace === 'remote',
    workplace: isRemote && workplace === 'onsite' ? 'remote' : workplace,
    employment_type: raw.employment_type ? String(raw.employment_type).slice(0, 60) : null,
    experience_level: N.inferExperience(raw.title),
    salary_min: cleanInt(raw.salary_min),
    salary_max: cleanInt(raw.salary_max),
    description,
    url: N.canonicalUrl(url),
    apply_url: raw.apply_url ? N.canonicalUrl(raw.apply_url) : N.canonicalUrl(url),
    posted_at: safeDate(raw.posted_at),
    sources: [raw.source],
    source_refs: { [raw.source]: raw.source_id || url },
    // Jobs read from an employer's own ATS API are live by definition at fetch time.
    link_status: companyId ? 'valid' : 'unverified',
    link_checked_at: companyId ? new Date().toISOString() : null,
    category: classifyCategory(raw.title, description),
    industry: classifyIndustry({ companyIndustry, source: raw.source, description }),
  };
  if (job.salary_min && job.salary_max && job.salary_max < job.salary_min) [job.salary_min, job.salary_max] = [job.salary_max, job.salary_min];
  job.dedupe_key = N.dedupeKey(job);
  return job;
}

/** Merge duplicates in memory (same dedupe key from several sources). */
function mergeJobs(jobs) {
  const map = new Map();
  for (const j of jobs) {
    const prev = map.get(j.dedupe_key);
    if (!prev) { map.set(j.dedupe_key, j); continue; }
    const official = prev.company_id ? prev : j.company_id ? j : prev;
    const other = official === prev ? j : prev;
    map.set(j.dedupe_key, {
      ...official,
      description: official.description.length >= other.description.length ? official.description : other.description,
      salary_min: official.salary_min || other.salary_min,
      salary_max: official.salary_max || other.salary_max,
      posted_at: [official.posted_at, other.posted_at].filter(Boolean).sort()[0] || null,
      sources: [...new Set([...official.sources, ...other.sources])],
      source_refs: { ...other.source_refs, ...official.source_refs },
    });
  }
  return [...map.values()];
}

const UPSERT_SQL = `
INSERT INTO jobs (dedupe_key, title, company, company_id, location, state, is_remote, workplace,
  employment_type, experience_level, salary_min, salary_max, description, url, apply_url, posted_at,
  sources, source_refs, link_status, link_checked_at, category, industry)
SELECT x.dedupe_key, x.title, x.company, x.company_id, x.location, x.state, x.is_remote, x.workplace,
  x.employment_type, x.experience_level, x.salary_min, x.salary_max, x.description, x.url, x.apply_url, x.posted_at,
  x.sources, x.source_refs, x.link_status, x.link_checked_at, x.category, x.industry
FROM jsonb_to_recordset($1::jsonb) AS x(
  dedupe_key text, title text, company text, company_id bigint, location text, state text, is_remote boolean,
  workplace text, employment_type text, experience_level text, salary_min int, salary_max int, description text,
  url text, apply_url text, posted_at timestamptz, sources text[], source_refs jsonb, link_status text,
  link_checked_at timestamptz, category text, industry text)
ON CONFLICT (dedupe_key) DO UPDATE SET
  last_seen_at = now(),
  is_active = TRUE,
  title = CASE WHEN EXCLUDED.company_id IS NOT NULL THEN EXCLUDED.title ELSE jobs.title END,
  company_id = COALESCE(jobs.company_id, EXCLUDED.company_id),
  sources = (SELECT array_agg(DISTINCT s ORDER BY s) FROM unnest(jobs.sources || EXCLUDED.sources) s),
  source_refs = jobs.source_refs || EXCLUDED.source_refs,
  salary_min = COALESCE(jobs.salary_min, EXCLUDED.salary_min),
  salary_max = COALESCE(jobs.salary_max, EXCLUDED.salary_max),
  description = CASE WHEN length(EXCLUDED.description) > length(jobs.description) THEN EXCLUDED.description ELSE jobs.description END,
  url = CASE WHEN EXCLUDED.link_status = 'valid' THEN EXCLUDED.url ELSE jobs.url END,
  apply_url = CASE WHEN EXCLUDED.link_status = 'valid' THEN EXCLUDED.apply_url ELSE jobs.apply_url END,
  link_status = CASE WHEN EXCLUDED.link_status = 'valid' THEN 'valid' ELSE jobs.link_status END,
  link_checked_at = CASE WHEN EXCLUDED.link_status = 'valid' THEN EXCLUDED.link_checked_at ELSE jobs.link_checked_at END,
  posted_at = COALESCE(LEAST(jobs.posted_at, EXCLUDED.posted_at), jobs.posted_at, EXCLUDED.posted_at),
  category = EXCLUDED.category,
  industry = CASE WHEN EXCLUDED.company_id IS NOT NULL OR jobs.industry IS NULL OR jobs.industry = 'Other / Unknown'
                  THEN EXCLUDED.industry ELSE jobs.industry END
RETURNING (xmax = 0) AS inserted`;

async function upsertJobs(jobs) {
  let inserted = 0;
  let updated = 0;
  for (let i = 0; i < jobs.length; i += 250) {
    const batch = jobs.slice(i, i + 250);
    const r = await db.query(UPSERT_SQL, [JSON.stringify(batch)]);
    for (const row of r.rows) row.inserted ? inserted++ : updated++;
  }
  return { inserted, updated };
}

async function ensureSourceRows() {
  for (const s of ALL_SOURCES) {
    await db.query('INSERT INTO source_status(source) VALUES ($1) ON CONFLICT DO NOTHING', [s]);
  }
}

async function recordSource(source, ok, count, error) {
  await db.query(
    `UPDATE source_status SET last_run_at=now(), last_ok=$2, last_count=$3, last_error=$4,
       total_runs=total_runs+1, total_errors=total_errors + CASE WHEN $2 THEN 0 ELSE 1 END
     WHERE source=$1`,
    [source, ok, count, error ? String(error).slice(0, 500) : null]
  );
}

async function profileKeywords() {
  const rows = await db.many(`SELECT DISTINCT lower(t) AS t FROM profiles, unnest(titles) t WHERE t <> '' LIMIT 15`);
  return rows.map((r) => r.t);
}

async function mapLimit(items, limit, fn) {
  const results = [];
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      results[idx] = await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
  return results;
}

/**
 * Run ingestion.
 * @param {object} opts { sources?: string[] (aggregator names and/or 'companies'), companyIds?: number[] }
 */
async function runIngest(opts = {}) {
  await ensureSourceRows();
  const started = new Date();
  const enabledRows = await db.many('SELECT source, enabled FROM source_status');
  const enabled = Object.fromEntries(enabledRows.map((r) => [r.source, r.enabled]));
  const wanted = opts.sources && opts.sources.length ? opts.sources : ALL_SOURCES;
  const stats = { started: started.toISOString(), sources: {}, companies: { ok: 0, failed: 0 }, fetched: 0, kept: 0, inserted: 0, updated: 0, deactivated: 0 };
  const keywords = await profileKeywords();
  // Upsert each source's jobs right away (bounded memory on small instances).
  // Cross-source duplicates are merged by the dedupe_key upsert.
  const flush = async (list) => {
    if (!list.length) return;
    const up = await upsertJobs(mergeJobs(list));
    stats.inserted += up.inserted;
    stats.updated += up.updated;
    stats.kept += list.length;
  };

  // Aggregators
  for (const name of wanted.filter((s) => AGGREGATORS[s])) {
    const src = AGGREGATORS[name];
    if (enabled[name] === false && !opts.force) { stats.sources[name] = { skipped: 'disabled' }; continue; }
    if (!(await isConfigured(src))) { stats.sources[name] = { skipped: 'not configured' }; continue; }
    try {
      const raw = (await src.fetch({ keywords })).slice(0, config.maxJobsPerSource * 2);
      const kept = raw.map((r) => normalizeJob(r)).filter(Boolean);
      await flush(kept);
      stats.fetched += raw.length;
      stats.sources[name] = { fetched: raw.length, kept: kept.length };
      await recordSource(name, true, kept.length, null);
    } catch (e) {
      stats.sources[name] = { error: e.message };
      await recordSource(name, false, 0, e.message);
      console.warn(`[ingest] ${name} failed: ${e.message}`);
    }
  }

  // Company ATS boards
  const companyRuns = [];
  if (wanted.includes('companies') && (enabled.companies !== false || opts.force)) {
    const companies = opts.companyIds && opts.companyIds.length
      ? await db.many(`SELECT * FROM companies WHERE id = ANY($1::bigint[]) AND status <> 'disabled'`, [opts.companyIds])
      : await db.many(`SELECT * FROM companies WHERE status='active' AND ats <> 'discover' ORDER BY last_checked_at NULLS FIRST`);
    let totalKept = 0;
    await mapLimit(companies, 4, async (c) => {
      const adapter = ATS[c.ats];
      if (!adapter) return;
      try {
        const raw = await adapter.fetchCompany(c.ats_token, c.name);
        const kept = raw.map((r) => normalizeJob({ ...r, company: c.name }, c.id, c.industry)).filter(Boolean);
        await flush(kept);
        stats.fetched += raw.length;
        totalKept += kept.length;
        stats.companies.ok++;
        companyRuns.push(c.id);
        await db.query(`UPDATE companies SET last_checked_at=now(), last_error=NULL, jobs_found=$2, status='active', fail_count=0 WHERE id=$1`, [c.id, kept.length]);
      } catch (e) {
        stats.companies.failed++;
        // 404 = board gone; 3 failures in a row = stop polling it.
        const failCount = (c.fail_count || 0) + 1;
        const status = e.status === 404 || failCount >= 3 ? 'invalid' : c.status;
        await db.query(`UPDATE companies SET last_checked_at=now(), last_error=$2, status=$3, fail_count=$4 WHERE id=$1`, [c.id, e.message.slice(0, 300), status, failCount]);
      }
    });
    stats.sources.companies = { boards: companies.length, ok: stats.companies.ok, failed: stats.companies.failed, kept: totalKept };
    await recordSource('companies', stats.companies.failed < Math.max(1, companies.length), totalKept, stats.companies.failed ? `${stats.companies.failed} boards failed` : null);
  }


  // Jobs that disappeared from an employer's board are closed.
  if (companyRuns.length) {
    const r = await db.query(
      `UPDATE jobs SET is_active=FALSE WHERE company_id = ANY($1::bigint[]) AND last_seen_at < $2 AND is_active`,
      [companyRuns, started]
    );
    stats.deactivated = r.rowCount;
  }
  stats.finished = new Date().toISOString();
  return stats;
}

async function cleanup() {
  const days = config.jobRetentionDays;
  // Aggregator jobs not seen for a while are considered expired.
  const a = await db.query(
    `UPDATE jobs SET is_active=FALSE WHERE is_active AND company_id IS NULL AND last_seen_at < now() - interval '10 days'`
  );
  const d = await db.query(
    `DELETE FROM jobs j WHERE last_seen_at < now() - ($1 || ' days')::interval
       AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.job_id=j.id)`,
    [String(days)]
  );
  await db.query(`DELETE FROM tasks WHERE finished_at < now() - interval '30 days'`);
  await db.query(`DELETE FROM notifications WHERE created_at < now() - interval '90 days'`);
  return { expired: a.rowCount, deleted: d.rowCount };
}

module.exports = { runIngest, normalizeJob, mergeJobs, upsertJobs, cleanup, safeDate, ALL_SOURCES, ensureSourceRows };
