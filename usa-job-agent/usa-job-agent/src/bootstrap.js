'use strict';
// Startup helpers shared by the web process, the standalone worker and CLIs.
const db = require('./db');
const seed = require('./seed-companies');
const ingest = require('./services/ingest');
const tasks = require('./services/tasks');

async function seedCompanies() {
  const n = await db.one('SELECT count(*)::int AS n FROM companies');
  if (n.n > 0) return 0;
  for (const [name, ats, token] of seed) {
    await db.query(
      `INSERT INTO companies(name, ats, ats_token) VALUES ($1,$2,$3) ON CONFLICT (ats, ats_token) DO NOTHING`,
      [name, ats, token]
    );
  }
  console.log(`[bootstrap] seeded ${seed.length} companies`);
  return seed.length;
}

async function bootstrap({ initialRun = true } = {}) {
  await db.migrate();
  await ingest.ensureSourceRows();
  await seedCompanies();
  if (initialRun) {
    const jobs = await db.one('SELECT count(*)::int AS n FROM jobs');
    const pending = await db.one(`SELECT count(*)::int AS n FROM tasks WHERE type='daily' AND status IN ('queued','running')`);
    if (jobs.n === 0 && pending.n === 0) {
      await tasks.enqueue('daily', {});
      console.log('[bootstrap] empty database – queued initial job discovery run');
    }
  }
}

module.exports = { bootstrap, seedCompanies };
