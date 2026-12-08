'use strict';
// Endpoint for external schedulers (GitHub Actions, cron-job.org, Render Cron).
// Free hosting tiers sleep when idle, so an external daily ping both wakes the
// app and runs the pipeline. Protected by CRON_SECRET.

const express = require('express');
const crypto = require('crypto');
const db = require('../db');
const config = require('../config');
const tasks = require('../services/tasks');
const { HttpError } = require('../auth');

const router = express.Router();

function authorized(req) {
  if (!config.cronSecret) return false;
  const header = req.get('authorization') || '';
  const given = header.startsWith('Bearer ') ? header.slice(7) : String(req.query.key || '');
  const a = Buffer.from(given);
  const b = Buffer.from(config.cronSecret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function handle(req, res) {
  if (!config.cronSecret) throw new HttpError(503, 'CRON_SECRET is not configured');
  if (!authorized(req)) throw new HttpError(401, 'Invalid cron secret');
  const type = req.params.type;
  if (!['daily', 'verify_links', 'alerts', 'ingest'].includes(type)) throw new HttpError(404, 'Unknown job');
  const task = await tasks.enqueue(type, {}, { dedupe: true });
  if (req.query.wait !== '1') return res.status(202).json({ task: { id: task.id, status: task.status } });
  // Run inline so the HTTP request keeps a sleeping free instance awake until done.
  const claimed = await db.one(`UPDATE tasks SET status='running', started_at=now(), attempts=attempts+1
    WHERE id=$1 AND status='queued' RETURNING *`, [task.id]);
  if (!claimed) return res.status(409).json({ error: 'This job is already running', task: { id: task.id } });
  const out = await tasks.runTask(claimed);
  res.status(out.ok ? 200 : 500).json({ task: { id: task.id }, ...out });
}

router.post('/:type', handle);
router.get('/:type', handle);

module.exports = router;
