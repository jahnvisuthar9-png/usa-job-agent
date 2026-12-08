'use strict';
// Verified job links: checks that each job's link still resolves and the
// posting has not been closed. Dead links are hidden from results.

const db = require('../db');
const { http } = require('./http');

const CLOSED_PATTERNS = [
  /job (?:is )?no longer (?:available|open|accepting)/i,
  /position (?:has been )?(?:filled|closed)/i,
  /this job has expired/i,
  /no longer accepting applications/i,
  /posting (?:has )?(?:closed|expired)/i,
  /the page you are looking for (?:doesn't|does not) exist/i,
  /job not found/i,
];

async function checkUrl(url) {
  // Never request private/internal addresses (job URLs come from third parties).
  const { isPublicHttpUrl } = require('./discovery');
  if (!isPublicHttpUrl(url)) return { status: 'error', http: null, error: 'blocked url' };
  try {
    const r = await http.request(url, { retries: 0, timeoutMs: 10000, headers: { Accept: 'text/html,*/*' } });
    const status = r.status;
    if (status === 404 || status === 410) return { status: 'dead', http: status };
    if (status >= 400) {
      // Many sites block bots with 403/429 — treat as unknown, not dead.
      return { status: 'error', http: status };
    }
    const body = (await r.text()).slice(0, 200000);
    if (CLOSED_PATTERNS.some((p) => p.test(body))) return { status: 'dead', http: status };
    return { status: 'valid', http: status };
  } catch (e) {
    return { status: 'error', http: null, error: e.message };
  }
}

async function verifyLinks({ limit = 120, concurrency = 8, jobIds } = {}) {
  const jobs = jobIds && jobIds.length
    ? await db.many('SELECT id, url FROM jobs WHERE id = ANY($1::bigint[])', [jobIds])
    : await db.many(
      `SELECT id, url FROM jobs
        WHERE is_active AND (link_checked_at IS NULL OR link_checked_at < now() - interval '3 days')
          AND url !~* '(linkedin|indeed|glassdoor|ziprecruiter)\.com'
        ORDER BY link_checked_at NULLS FIRST, first_seen_at DESC LIMIT $1`,
      [limit]
    );
  const counts = { valid: 0, dead: 0, error: 0 };
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, async () => {
    while (i < jobs.length) {
      const j = jobs[i++];
      const r = await checkUrl(j.url);
      counts[r.status]++;
      await db.query(
        `UPDATE jobs SET link_status=$2, link_http_status=$3, link_checked_at=now(),
           is_active = CASE WHEN $2='dead' THEN FALSE ELSE is_active END WHERE id=$1`,
        [j.id, r.status, r.http]
      );
    }
  }));
  return { checked: jobs.length, ...counts };
}

module.exports = { verifyLinks, checkUrl, CLOSED_PATTERNS };
