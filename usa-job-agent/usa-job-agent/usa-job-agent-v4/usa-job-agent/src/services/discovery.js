'use strict';
// Company career-page discovery.
// Given a company name, domain or careers URL, find which ATS the company uses
// and its board token, so the company's jobs can be pulled straight from the
// employer's official job board.

const { http } = require('./http');
const { ATS } = require('../sources/ats');
const db = require('../db');

const EMBED_PATTERNS = [
  { ats: 'greenhouse', re: /greenhouse\.io\/embed\/job_board(?:\/js)?\?for=([a-z0-9_-]+)/i },
  { ats: 'greenhouse', re: /(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/([a-z0-9_-]+)/i },
  { ats: 'lever', re: /jobs\.lever\.co\/([a-z0-9_.-]+)/i },
  { ats: 'ashby', re: /jobs\.ashbyhq\.com\/([a-z0-9_.%-]+)/i },
  { ats: 'smartrecruiters', re: /(?:jobs|careers)\.smartrecruiters\.com\/([a-z0-9_-]+)/i },
  { ats: 'workable', re: /apply\.workable\.com\/([a-z0-9_-]+)/i },
  { ats: 'workday', re: /([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([A-Za-z0-9_-]+)/ },
  { ats: 'recruitee', re: /([a-z0-9-]+)\.recruitee\.com/i },
  { ats: 'breezy', re: /([a-z0-9-]+)\.breezy\.hr/i },
  { ats: 'bamboohr', re: /([a-z0-9-]+)\.bamboohr\.com\/(?:careers|jobs)/i },
];
const BAD_TOKENS = new Set(['embed', 'js', 'api', 'v1', 'jobs', 'job_board', 'www', 'static', 'assets', 'app', 'cdn', 'help', 'support', 'wday', 'en-us']);

function extractAtsRefs(text) {
  const found = [];
  const seen = new Set();
  for (const { ats, re } of EMBED_PATTERNS) {
    const g = new RegExp(re.source, 'gi');
    let m;
    while ((m = g.exec(text))) {
      let token;
      try { token = decodeURIComponent(m[1]).replace(/[.]+$/, ''); } catch { continue; }
      if (ats === 'workday') {
        if (['wday', 'job', 'details'].includes(m[3].toLowerCase())) continue;
        token = `${m[1].toLowerCase()}|${m[2]}|${m[3]}`;
      }
      if (!token || BAD_TOKENS.has(token.toLowerCase())) continue;
      const k = `${ats}:${token.toLowerCase()}`;
      if (!seen.has(k)) { seen.add(k); found.push({ ats, token }); }
    }
  }
  return found;
}

function normalizeDomain(input) {
  if (!input) return null;
  let s = String(input).trim();
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (!/\./.test(u.hostname)) return null;
    return u.hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return null;
  }
}

function slugCandidates(name, domain) {
  const out = new Set();
  const base = String(name || '').toLowerCase().replace(/[,.]|\b(inc|llc|ltd|corp|corporation|co)\b/g, '').trim();
  if (base) {
    out.add(base.replace(/[^a-z0-9]+/g, ''));
    out.add(base.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''));
  }
  if (domain) out.add(domain.split('.')[0].replace(/[^a-z0-9-]/g, ''));
  return [...out].filter((s) => s && s.length >= 2).slice(0, 4);
}

function isPublicHttpUrl(u) {
  try {
    const url = new URL(u);
    if (!['http:', 'https:'].includes(url.protocol)) return false;
    const h = url.hostname;
    // Basic SSRF guard: no localhost / private ranges / bare hosts.
    if (!h.includes('.') || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|\[)/.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return false;
    if (/\.(internal|local|localhost)$/.test(h)) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Discover ATS boards for a company.
 * @returns {Promise<{ candidates: Array<{ats, token, name, verified, via}>, checked: string[] }>}
 */
async function discover({ name, domain, careersUrl }) {
  const checked = [];
  const refs = [];
  const dom = normalizeDomain(domain || careersUrl);

  // 1) A direct ATS URL.
  if (careersUrl) refs.push(...extractAtsRefs(careersUrl).map((r) => ({ ...r, via: 'url' })));

  // 2) Crawl likely career pages and look for ATS links/embeds.
  if (!refs.length) {
    const pages = [];
    if (careersUrl && isPublicHttpUrl(careersUrl)) pages.push(careersUrl);
    if (dom) pages.push(`https://${dom}/careers`, `https://${dom}/jobs`, `https://careers.${dom}`, `https://${dom}/company/careers`, `https://${dom}`);
    for (const p of pages) {
      if (!isPublicHttpUrl(p)) continue;
      checked.push(p);
      try {
        const r = await http.text(p, { retries: 0, timeoutMs: 8000, headers: { Accept: 'text/html' } });
        const hits = extractAtsRefs(`${r.url}\n${r.body.slice(0, 600000)}`);
        if (hits.length) { refs.push(...hits.map((h) => ({ ...h, via: p }))); break; }
      } catch { /* try next */ }
    }
  }

  // 3) No ATS link: the careers page may publish schema.org JobPosting data itself.
  if (!refs.length) {
    const pages = [careersUrl, dom && `https://${dom}/careers`, dom && `https://${dom}/jobs`].filter((u) => u && isPublicHttpUrl(u));
    for (const p of pages) {
      try {
        await ATS.jsonld.probe(p);
        refs.push({ ats: 'jsonld', token: p, via: p });
        break;
      } catch { /* try next */ }
    }
  }

  // 4) Guess slugs on each ATS API.
  if (!refs.length) {
    for (const slug of slugCandidates(name, dom)) {
      for (const ats of ['greenhouse', 'lever', 'ashby', 'workable', 'smartrecruiters']) {
        refs.push({ ats, token: slug, via: 'guess' });
      }
    }
  }

  const candidates = [];
  const seen = new Set();
  for (const r of refs) {
    const k = `${r.ats}:${r.token.toLowerCase()}`;
    if (seen.has(k)) continue;
    seen.add(k);
    try {
      const p = await ATS[r.ats].probe(r.token);
      candidates.push({ ats: r.ats, token: r.token, name: p.name || name || r.token, verified: true, via: r.via });
    } catch (e) {
      if (r.via !== 'guess') candidates.push({ ats: r.ats, token: r.token, name: name || r.token, verified: false, via: r.via, error: e.message });
    }
    if (candidates.filter((c) => c.verified).length >= 2) break;
  }
  return { candidates, checked, domain: dom };
}

async function saveCompany({ name, domain, careersUrl, ats, token, userId, industry }) {
  if (!ATS[ats]) throw Object.assign(new Error('Unsupported ATS'), { status: 400 });
  return db.one(
    `INSERT INTO companies(name, domain, careers_url, ats, ats_token, status, added_by, industry)
     VALUES ($1,$2,$3,$4,$5,'active',$6,$7)
     ON CONFLICT (ats, ats_token) DO UPDATE SET name=EXCLUDED.name,
       domain=COALESCE(EXCLUDED.domain, companies.domain),
       careers_url=COALESCE(EXCLUDED.careers_url, companies.careers_url),
       industry=COALESCE(EXCLUDED.industry, companies.industry),
       status=CASE WHEN companies.status='disabled' THEN 'disabled' ELSE 'active' END, fail_count=0
     RETURNING *`,
    [name, domain || null, careersUrl || null, ats, token, userId || null, industry || null]
  );
}

/**
 * Bulk auto-discovery: companies queued with ats='discover' (token = domain)
 * get their career page located automatically, a batch per run.
 */
async function discoverPending({ limit = 25 } = {}) {
  const rows = await db.many(
    `SELECT * FROM companies WHERE ats='discover' AND status='pending' ORDER BY last_checked_at NULLS FIRST, id LIMIT $1`, [limit]
  );
  const out = { checked: rows.length, found: 0, notFound: 0 };
  for (const c of rows) {
    let found = null;
    try {
      const r = await discover({ name: c.name, domain: c.ats_token, careersUrl: c.careers_url });
      found = r.candidates.find((x) => x.verified);
    } catch { /* not found */ }
    if (found) {
      await db.tx(async (t) => {
        await t.query('DELETE FROM companies WHERE id=$1', [c.id]);
        await t.query(
          `INSERT INTO companies(name, domain, careers_url, ats, ats_token, status, industry)
           VALUES ($1,$2,$3,$4,$5,'active',$6)
           ON CONFLICT (ats, ats_token) DO UPDATE SET industry=COALESCE(companies.industry, EXCLUDED.industry), domain=COALESCE(companies.domain, EXCLUDED.domain)`,
          [c.name, c.ats_token, c.careers_url, found.ats, found.token, c.industry]
        );
      });
      out.found++;
    } else {
      await db.query(`UPDATE companies SET status='invalid', last_checked_at=now(), last_error='No supported job board or schema.org postings found' WHERE id=$1`, [c.id]);
      out.notFound++;
    }
  }
  return out;
}

module.exports = { discover, saveCompany, discoverPending, extractAtsRefs, slugCandidates, normalizeDomain, isPublicHttpUrl };
