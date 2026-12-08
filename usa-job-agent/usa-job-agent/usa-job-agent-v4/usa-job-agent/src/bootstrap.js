'use strict';
// Startup helpers shared by the web process, the standalone worker and CLIs.
const db = require('./db');
const seed = require('./seed-companies');
const ingest = require('./services/ingest');
const tasks = require('./services/tasks');

async function seedCompanies() {
  // Seed once per seed-list version so admin deletions are respected afterwards.
  const v = await db.one(`SELECT value FROM settings WHERE key='seed_version'`);
  if (v && Number(v.value) >= seed.SEED_VERSION) return 0;
  let n = 0;
  for (const [name, ats, token, industry] of seed) {
    const status = ats === 'discover' ? 'pending' : 'active';
    const r = await db.query(
      `INSERT INTO companies(name, ats, ats_token, industry, status, domain) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (ats, ats_token) DO UPDATE SET industry=COALESCE(companies.industry, EXCLUDED.industry)`,
      [name, ats, token, industry || null, status, ats === 'discover' ? token : null]
    );
    n += r.rowCount;
  }
  await db.query(`INSERT INTO settings(key, value) VALUES ('seed_version', $1)
    ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`, [String(seed.SEED_VERSION)]);
  console.log(`[bootstrap] seeded/updated ${n} companies (seed v${seed.SEED_VERSION})`);
  return n;
}

/** Fill category/industry for jobs stored before classification existed. */
async function backfillClassification() {
  const { classifyCategory, classifyIndustry } = require('./services/classify');
  let total = 0;
  for (;;) {
    const rows = await db.many(
      `SELECT j.id, j.title, left(j.description, 4000) AS description, j.sources, c.industry AS company_industry
         FROM jobs j LEFT JOIN companies c ON c.id=j.company_id WHERE j.category IS NULL LIMIT 1000`
    );
    if (!rows.length) break;
    const data = rows.map((r) => ({
      id: r.id,
      category: classifyCategory(r.title, r.description),
      industry: classifyIndustry({ companyIndustry: r.company_industry, source: (r.sources || [])[0], description: r.description }),
    }));
    await db.query(
      `UPDATE jobs j SET category=x.category, industry=x.industry
         FROM jsonb_to_recordset($1::jsonb) AS x(id bigint, category text, industry text) WHERE j.id=x.id`,
      [JSON.stringify(data)]
    );
    total += rows.length;
  }
  if (total) console.log(`[bootstrap] classified ${total} existing jobs`);
  return total;
}

async function bootstrap({ initialRun = true } = {}) {
  await db.migrate();
  await ingest.ensureSourceRows();
  await seedCompanies();
  await backfillClassification();
  if (initialRun) {
    const jobs = await db.one('SELECT count(*)::int AS n FROM jobs');
    const pending = await db.one(`SELECT count(*)::int AS n FROM tasks WHERE type='daily' AND status IN ('queued','running')`);
    if (jobs.n === 0 && pending.n === 0) {
      await tasks.enqueue('daily', {});
      console.log('[bootstrap] empty database – queued initial job discovery run');
    }
  }
}

module.exports = { bootstrap, seedCompanies, backfillClassification };
