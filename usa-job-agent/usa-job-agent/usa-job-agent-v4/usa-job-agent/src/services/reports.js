'use strict';
// Job market report: segments active US jobs by niche, state, company,
// industry, workplace, seniority, salary band, source and posting date —
// for everything, or filtered by a search such as "AI engineer".

const db = require('../db');
const { SKILLS } = require('./classify');
const { STATES } = require('./normalize');
const { HttpError } = require('../auth');

function buildWhere(f = {}) {
  const params = [];
  const where = ['j.is_active', "j.link_status <> 'dead'"];
  const p = (v) => { params.push(v); return `$${params.length}`; };
  if (f.q) where.push(`j.search @@ websearch_to_tsquery('english', ${p(String(f.q).slice(0, 200))})`);
  if (f.title) where.push(`j.title ILIKE ${p(`%${String(f.title).slice(0, 100)}%`)}`);
  if (f.state) {
    const states = String(f.state).split(',').map((s) => s.trim().toUpperCase()).filter((s) => STATES[s]);
    if (states.length) where.push(`j.state = ANY(${p(states)}::text[])`);
  }
  if (f.category) where.push(`j.category = ${p(String(f.category))}`);
  if (f.industry) where.push(`j.industry = ${p(String(f.industry))}`);
  if (f.company) where.push(`j.company ILIKE ${p(`%${String(f.company).slice(0, 100)}%`)}`);
  if (f.source) where.push(`${p(String(f.source))} = ANY(j.sources)`);
  if (f.workplace === 'remote') where.push('j.is_remote');
  else if (['hybrid', 'onsite'].includes(f.workplace)) where.push(`j.workplace = ${p(f.workplace)}`);
  if (f.experience) where.push(`j.experience_level = ${p(String(f.experience))}`);
  if (f.posted_within) {
    const d = Number(f.posted_within);
    if (!Number.isInteger(d) || d < 1 || d > 365) throw new HttpError(400, 'posted_within must be 1-365 days');
    where.push(`COALESCE(j.posted_at, j.first_seen_at) >= now() - (${p(String(d))} || ' days')::interval`);
  }
  return { where: where.join(' AND '), params };
}

const SALARY_BANDS = `CASE
  WHEN COALESCE(j.salary_max, j.salary_min) IS NULL THEN 'Not listed'
  WHEN (COALESCE(j.salary_min, j.salary_max) + COALESCE(j.salary_max, j.salary_min)) / 2 < 50000 THEN '< $50k'
  WHEN (COALESCE(j.salary_min, j.salary_max) + COALESCE(j.salary_max, j.salary_min)) / 2 < 75000 THEN '$50k–75k'
  WHEN (COALESCE(j.salary_min, j.salary_max) + COALESCE(j.salary_max, j.salary_min)) / 2 < 100000 THEN '$75k–100k'
  WHEN (COALESCE(j.salary_min, j.salary_max) + COALESCE(j.salary_max, j.salary_min)) / 2 < 150000 THEN '$100k–150k'
  WHEN (COALESCE(j.salary_min, j.salary_max) + COALESCE(j.salary_max, j.salary_min)) / 2 < 200000 THEN '$150k–200k'
  WHEN (COALESCE(j.salary_min, j.salary_max) + COALESCE(j.salary_max, j.salary_min)) / 2 < 300000 THEN '$200k–300k'
  ELSE '$300k+' END`;
const BAND_ORDER = ['< $50k', '$50k–75k', '$75k–100k', '$100k–150k', '$150k–200k', '$200k–300k', '$300k+', 'Not listed'];
const MID = '(COALESCE(j.salary_min, j.salary_max) + COALESCE(j.salary_max, j.salary_min)) / 2';

// Skill match condition. Plain words use the stemmed full-text index; names
// with symbols (C++, C#, .NET, Node.js) use a substring match.
function skillCond(skill) {
  if (/[^A-Za-z0-9 ]/.test(skill)) {
    const lit = skill.toLowerCase().replace(/'/g, "''");
    return `lower(j.title || ' ' || left(j.description, 8000)) LIKE '%${lit}%'`;
  }
  const term = skill.toLowerCase().trim().split(/\s+/).join(' <-> ');
  return `j.search @@ to_tsquery('english', '${term}')`;
}

/** Build the full market report for the given filters. */
async function marketReport(filters = {}) {
  const { where, params } = buildWhere(filters);
  const base = `FROM jobs j WHERE ${where}`;
  const groupBy = (expr, { limit = 60, withSalary = false } = {}) => db.many(
    `SELECT ${expr} AS key, count(*)::int AS n,
            count(*) FILTER (WHERE j.first_seen_at > now() - interval '24 hours')::int AS new24h,
            count(*) FILTER (WHERE j.is_remote)::int AS remote
            ${withSalary ? `, round(avg(${MID}) FILTER (WHERE COALESCE(j.salary_min, j.salary_max) BETWEEN 20000 AND 1000000))::int AS avg_salary` : ''}
       ${base} GROUP BY 1 ORDER BY n DESC NULLS LAST LIMIT ${limit}`,
    params
  );

  const skillSel = SKILLS.map((s, i) => `count(*) FILTER (WHERE ${skillCond(s)})::int AS s${i}`).join(',\n');

  const [totals, byCategory, byState, byCompany, byIndustry, byWorkplace, byExperience, bySalary, bySource, byType, daily, topTitles, skillsRow, byCity] = await Promise.all([
    db.one(`SELECT count(*)::int AS total,
              count(*) FILTER (WHERE j.first_seen_at > now() - interval '24 hours')::int AS new24h,
              count(*) FILTER (WHERE j.first_seen_at > now() - interval '7 days')::int AS new7d,
              count(*) FILTER (WHERE j.is_remote)::int AS remote,
              count(*) FILTER (WHERE j.link_status='valid')::int AS verified,
              count(*) FILTER (WHERE COALESCE(j.salary_min, j.salary_max) IS NOT NULL)::int AS with_salary,
              count(DISTINCT j.company)::int AS companies,
              count(DISTINCT j.state)::int AS states,
              round(avg(${MID}) FILTER (WHERE COALESCE(j.salary_min, j.salary_max) BETWEEN 20000 AND 1000000))::int AS avg_salary,
              percentile_cont(0.5) WITHIN GROUP (ORDER BY ${MID}) FILTER (WHERE COALESCE(j.salary_min, j.salary_max) BETWEEN 20000 AND 1000000) AS median_salary
            ${base}`, params),
    groupBy(`COALESCE(j.category, 'Other')`, { withSalary: true }),
    groupBy(`COALESCE(j.state, CASE WHEN j.is_remote THEN 'REMOTE' ELSE 'UNKNOWN' END)`, { withSalary: true }),
    groupBy('j.company', { limit: 100, withSalary: true }),
    groupBy(`COALESCE(j.industry, 'Other / Unknown')`, { withSalary: true }),
    groupBy(`CASE WHEN j.is_remote THEN 'remote' ELSE COALESCE(j.workplace, 'unknown') END`),
    groupBy(`COALESCE(j.experience_level, 'unknown')`, { withSalary: true }),
    groupBy(SALARY_BANDS),
    db.many(`SELECT s AS key, count(*)::int AS n ${base.replace('FROM jobs j', 'FROM jobs j, unnest(j.sources) s')} GROUP BY 1 ORDER BY n DESC`, params),
    groupBy(`COALESCE(NULLIF(initcap(regexp_replace(lower(j.employment_type), '[-_]+', ' ', 'g')), ''), 'Not specified')`, { limit: 15 }),
    db.many(`SELECT to_char(date_trunc('day', j.first_seen_at), 'YYYY-MM-DD') AS day, count(*)::int AS n
               ${base} AND j.first_seen_at > now() - interval '30 days' GROUP BY 1 ORDER BY 1`, params),
    db.many(`SELECT min(trim(regexp_replace(j.title, '\\s*[(,\\-–|].*$', ''))) AS key, count(*)::int AS n
               ${base} GROUP BY lower(trim(regexp_replace(j.title, '\\s*[(,\\-–|].*$', ''))) ORDER BY n DESC LIMIT 30`, params),
    db.one(`SELECT ${skillSel} ${base}`, params),
    db.many(`SELECT trim(split_part(j.location, ',', 1)) || ', ' || j.state AS key, count(*)::int AS n
               ${base} AND j.state IS NOT NULL AND NOT j.is_remote GROUP BY 1 ORDER BY n DESC LIMIT 40`, params),
  ]);

  const skills = SKILLS.map((name, i) => ({ key: name, n: skillsRow[`s${i}`] })).filter((s) => s.n > 0).sort((a, b) => b.n - a.n);
  bySalary.sort((a, b) => BAND_ORDER.indexOf(a.key) - BAND_ORDER.indexOf(b.key));
  const stateNames = byState.map((s) => ({ ...s, name: STATES[s.key] || (s.key === 'REMOTE' ? 'Remote (no state)' : 'Unspecified') }));
  return {
    generatedAt: new Date().toISOString(),
    filters,
    totals: { ...totals, median_salary: totals.median_salary ? Math.round(totals.median_salary) : null },
    byCategory, byState: stateNames, byCity, byCompany, byIndustry, byWorkplace, byExperience, bySalary, bySource,
    byEmploymentType: byType, daily, topTitles, skills,
  };
}

/** Save today's all-jobs snapshot (called by the daily pipeline). */
async function saveDailySnapshot() {
  const r = await marketReport({});
  const slim = {
    generatedAt: r.generatedAt, totals: r.totals, byCategory: r.byCategory, byState: r.byState, byIndustry: r.byIndustry,
    byCompany: r.byCompany.slice(0, 50), byWorkplace: r.byWorkplace, byExperience: r.byExperience, bySalary: r.bySalary,
    bySource: r.bySource, skills: r.skills.slice(0, 30), topTitles: r.topTitles.slice(0, 20),
  };
  await db.query(
    `INSERT INTO daily_reports(day, data) VALUES (CURRENT_DATE, $1)
     ON CONFLICT (day) DO UPDATE SET data=EXCLUDED.data, created_at=now()`, [JSON.stringify(slim)]
  );
  return { day: new Date().toISOString().slice(0, 10), total: r.totals.total, new24h: r.totals.new24h };
}

async function listSnapshots(limit = 60) {
  return db.many(
    `SELECT to_char(day, 'YYYY-MM-DD') AS day, (data->'totals'->>'total')::int AS total, (data->'totals'->>'new24h')::int AS new24h,
            (data->'totals'->>'remote')::int AS remote, (data->'totals'->>'companies')::int AS companies, created_at
       FROM daily_reports ORDER BY day DESC LIMIT $1`, [limit]
  );
}

async function getSnapshot(day) {
  const row = await db.one(`SELECT to_char(day, 'YYYY-MM-DD') AS day, data FROM daily_reports WHERE day=$1::date`, [day]);
  if (!row) return null;
  const prev = await db.one(`SELECT to_char(day, 'YYYY-MM-DD') AS day, data FROM daily_reports WHERE day < $1::date ORDER BY day DESC LIMIT 1`, [day]);
  return { day: row.day, ...row.data, previous: prev ? { day: prev.day, totals: prev.data.totals, byCategory: prev.data.byCategory, byState: prev.data.byState } : null };
}

module.exports = { marketReport, saveDailySnapshot, listSnapshots, getSnapshot, buildWhere, BAND_ORDER };
