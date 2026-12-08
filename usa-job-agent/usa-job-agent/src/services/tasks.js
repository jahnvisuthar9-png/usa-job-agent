'use strict';
// Durable background task queue backed by Postgres (FOR UPDATE SKIP LOCKED),
// so it works with one free instance or many paid workers.

const db = require('../db');
const ingest = require('./ingest');
const matching = require('./matching');
const alerts = require('./alerts');
const verify = require('./verify');

const handlers = {
  async ingest(p) {
    return ingest.runIngest(p || {});
  },
  async match_profile(p) {
    return matching.matchProfile(p.profileId, { useAI: p.useAI !== false });
  },
  async match_all() {
    return matching.matchAllProfiles();
  },
  async verify_links(p) {
    return verify.verifyLinks(p || {});
  },
  async alerts() {
    return alerts.sendMatchAlerts();
  },
  async daily(p) {
    return runDailyPipeline(p || {});
  },
};

/** Full daily automation: ingest -> match -> alert -> verify links -> cleanup. */
async function runDailyPipeline(opts = {}) {
  const out = { started: new Date().toISOString() };
  try { out.ingest = await ingest.runIngest(opts); } catch (e) { out.ingest = { error: e.message }; }
  try { out.verify = await verify.verifyLinks({ limit: opts.verifyLimit || 150 }); } catch (e) { out.verify = { error: e.message }; }
  try {
    const m = await matching.matchAllProfiles();
    out.match = { profiles: m.length, newMatches: m.reduce((a, b) => a + (b.newMatches || 0), 0) };
  } catch (e) { out.match = { error: e.message }; }
  try { out.alerts = await alerts.sendMatchAlerts(); } catch (e) { out.alerts = { error: e.message }; }
  try { out.cleanup = await ingest.cleanup(); } catch (e) { out.cleanup = { error: e.message }; }
  out.finished = new Date().toISOString();
  await db.query(`INSERT INTO settings(key, value, updated_at) VALUES ('last_daily_run', $1, now())
    ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`, [JSON.stringify({ at: out.finished, inserted: out.ingest && out.ingest.inserted })]);
  return out;
}

async function enqueue(type, payload = {}, { createdBy = null, dedupe = false, runAfter = null } = {}) {
  if (!handlers[type]) throw new Error(`Unknown task type ${type}`);
  if (dedupe) {
    const existing = await db.one(
      `SELECT * FROM tasks WHERE type=$1 AND status IN ('queued','running') AND payload=$2::jsonb LIMIT 1`,
      [type, JSON.stringify(payload)]
    );
    if (existing) return existing;
  }
  return db.one(
    `INSERT INTO tasks(type, payload, created_by, run_after) VALUES ($1,$2,$3,COALESCE($4, now())) RETURNING *`,
    [type, JSON.stringify(payload), createdBy, runAfter]
  );
}

async function claim() {
  return db.one(
    `UPDATE tasks SET status='running', started_at=now(), attempts=attempts+1
      WHERE id = (SELECT id FROM tasks WHERE status='queued' AND run_after <= now()
                  ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING *`
  );
}

async function runTask(task) {
  try {
    const result = await handlers[task.type](task.payload);
    await db.query(`UPDATE tasks SET status='done', finished_at=now(), result=$2, error=NULL WHERE id=$1`, [task.id, JSON.stringify(result ?? null)]);
    return { ok: true, result };
  } catch (e) {
    console.error(`[task ${task.id} ${task.type}]`, e);
    const retry = task.attempts < task.max_attempts;
    await db.query(
      `UPDATE tasks SET status=$2, error=$3, finished_at=CASE WHEN $2='failed' THEN now() ELSE NULL END,
         run_after = now() + ($4 || ' seconds')::interval WHERE id=$1`,
      [task.id, retry ? 'queued' : 'failed', String(e.message).slice(0, 1000), String(60 * task.attempts)]
    );
    return { ok: false, error: e.message };
  }
}

/** Process queued tasks until the queue is empty. */
async function drain(max = 50) {
  let n = 0;
  while (n < max) {
    const t = await claim();
    if (!t) break;
    await runTask(t);
    n++;
  }
  return n;
}

async function recoverStuck() {
  // A task left 'running' by a restarted instance is re-queued.
  await db.query(`UPDATE tasks SET status='queued', run_after=now() WHERE status='running' AND started_at < now() - interval '45 minutes'`);
}

let timer = null;
let busy = false;

function startWorker(intervalMs = 5000) {
  if (timer) return;
  recoverStuck().catch(() => {});
  timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await drain(); } catch (e) { console.error('[worker]', e.message); } finally { busy = false; }
  }, intervalMs);
  timer.unref();
  console.log('[worker] background worker started');
}

function stopWorker() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { enqueue, claim, runTask, drain, startWorker, stopWorker, runDailyPipeline, recoverStuck, handlers };
