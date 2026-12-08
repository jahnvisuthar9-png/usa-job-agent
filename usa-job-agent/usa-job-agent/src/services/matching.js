'use strict';
// AI job matching.
// Tier 1 (free, always on): a transparent weighted scorer – title similarity,
// skill/keyword coverage, résumé term similarity, location/remote fit,
// seniority, salary and recency – that explains every score.
// Tier 2 (optional): if an OpenAI or Anthropic key is configured, the best
// matches are re-ranked by an LLM which adds a 0-100 score and a short summary.

const db = require('../db');
const N = require('./normalize');
const llm = require('./llm');

const STOP = new Set(('a an and are as at be by for from has have in is it its of on or that the to was were will with you your we our ' +
  'this they their who what which when where how all any can may must should would about into over under than then there these those ' +
  'job role team work working experience years year strong ability skills including include such also more other new using use well').split(' '));

function tokens(s) {
  return N.normText(s).split(' ').filter((t) => t.length > 1 && !STOP.has(t));
}

function phraseIn(text, phrase) {
  const p = N.normText(phrase);
  if (!p) return false;
  return new RegExp(`(^| )${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`).test(text);
}

function titleSimilarity(jobTitle, wanted) {
  const jt = N.normText(jobTitle);
  let best = 0;
  let bestTitle = null;
  for (const w of wanted) {
    if (!w) continue;
    if (phraseIn(jt, w)) return { sim: 1, title: w };
    const a = new Set(tokens(w));
    const b = new Set(tokens(jobTitle));
    if (!a.size) continue;
    let inter = 0;
    for (const t of a) if (b.has(t)) inter++;
    const sim = inter / a.size;
    if (sim > best) { best = sim; bestTitle = w; }
  }
  return { sim: best, title: bestTitle };
}

function cosine(aTokens, bTokens) {
  const fa = new Map(); const fb = new Map();
  for (const t of aTokens) fa.set(t, (fa.get(t) || 0) + 1);
  for (const t of bTokens) fb.set(t, (fb.get(t) || 0) + 1);
  let dot = 0; let na = 0; let nb = 0;
  for (const [t, v] of fa) { na += v * v; if (fb.has(t)) dot += v * fb.get(t); }
  for (const v of fb.values()) nb += v * v;
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

const LEVELS = ['internship', 'entry', 'mid', 'senior', 'lead'];

/**
 * Score one job for one profile. Pure function (unit-tested).
 * @returns {{score:number, reasons:string[], excluded?:string}}
 */
function scoreJob(profile, job) {
  const reasons = [];
  const titleText = N.normText(job.title);
  const fullText = N.normText(`${job.title} ${job.company} ${job.description || ''}`);

  for (const ex of profile.exclude_keywords || []) {
    if (ex && phraseIn(titleText, ex)) return { score: 0, reasons: [`Excluded keyword “${ex}” in title`], excluded: ex };
  }

  // Location / remote hard filters
  const pref = profile.remote_pref || 'any';
  if (pref === 'remote' && !job.is_remote) return { score: 0, reasons: ['Not remote'], excluded: 'remote' };
  if (pref === 'onsite' && job.workplace === 'remote') return { score: 0, reasons: ['Remote-only role'], excluded: 'onsite' };

  let score = 0;

  // Title (35)
  const titles = (profile.titles || []).filter(Boolean);
  if (titles.length) {
    const { sim, title } = titleSimilarity(job.title, titles);
    score += Math.round(35 * sim);
    if (sim >= 1) reasons.push(`Title matches “${title}”`);
    else if (sim >= 0.5) reasons.push(`Title similar to “${title}”`);
  } else {
    score += 18;
  }

  // Skills + keywords (25)
  const terms = [...new Set([...(profile.skills || []), ...(profile.keywords || [])].filter(Boolean))];
  if (terms.length) {
    const hit = terms.filter((t) => phraseIn(fullText, t));
    const titleHit = terms.filter((t) => phraseIn(titleText, t));
    const cov = Math.min(1, hit.length / Math.min(terms.length, 8));
    score += Math.round(22 * cov) + (titleHit.length ? 3 : 0);
    if (hit.length) reasons.push(`Mentions ${hit.slice(0, 6).join(', ')}${hit.length > 6 ? ` +${hit.length - 6}` : ''}`);
  } else {
    score += 12;
  }

  // Résumé similarity (10)
  if (profile.resume_text && profile.resume_text.length > 50) {
    const sim = cosine(tokens(profile.resume_text).slice(0, 3000), tokens(`${job.title} ${job.title} ${job.description || ''}`).slice(0, 3000));
    const pts = Math.round(Math.min(1, sim / 0.35) * 10);
    score += pts;
    if (pts >= 6) reasons.push('Strong résumé overlap');
  } else {
    score += 5;
  }

  // Location (15)
  const locs = (profile.locations || []).filter(Boolean);
  if (!locs.length) {
    score += 15;
  } else {
    const jobLoc = N.normText(job.location);
    let locOk = false;
    for (const l of locs) {
      const nl = N.normText(l);
      if (/^(remote|anywhere)$/.test(nl) && job.is_remote) { locOk = true; break; }
      const c = N.classifyLocation(l);
      if (c.state && job.state === c.state) { locOk = true; break; }
      if (nl && jobLoc.includes(nl)) { locOk = true; break; }
    }
    if (!locOk && job.is_remote && pref !== 'onsite') locOk = true;
    if (locOk) { score += 15; reasons.push(job.is_remote ? 'Remote' : `Location: ${job.location}`); }
    else return { score: Math.min(score, 25), reasons: [...reasons, 'Outside preferred locations'], excluded: 'location' };
  }
  if (pref === 'hybrid' && job.workplace === 'hybrid') reasons.push('Hybrid');

  // Experience (5)
  const lvl = profile.experience_level || 'any';
  if (lvl === 'any' || !job.experience_level) score += 4;
  else {
    const d = Math.abs(LEVELS.indexOf(lvl) - LEVELS.indexOf(job.experience_level));
    score += d === 0 ? 5 : d === 1 ? 2 : 0;
    if (d >= 2) reasons.push(`Seniority differs (${job.experience_level})`);
  }

  // Salary (5)
  if (profile.min_salary) {
    if (job.salary_max && job.salary_max < profile.min_salary) {
      reasons.push('Salary below your minimum');
    } else if (job.salary_max || job.salary_min) {
      score += 5;
      reasons.push(`Pay $${Math.round((job.salary_min || job.salary_max) / 1000)}k${job.salary_max ? `–$${Math.round(job.salary_max / 1000)}k` : ''}`);
    } else score += 2;
  } else score += 3;

  // Recency (5)
  const posted = job.posted_at ? new Date(job.posted_at) : new Date(job.first_seen_at || Date.now());
  const ageDays = (Date.now() - posted.getTime()) / 86400000;
  score += ageDays <= 3 ? 5 : ageDays <= 7 ? 4 : ageDays <= 14 ? 3 : ageDays <= 30 ? 1 : 0;

  // Employment type preference
  const types = (profile.employment_types || []).filter(Boolean);
  if (types.length && job.employment_type) {
    const et = N.normText(job.employment_type);
    if (!types.some((t) => et.includes(N.normText(t)))) score -= 10;
  }

  return { score: Math.max(0, Math.min(100, score)), reasons };
}

function searchQuery(profile) {
  const terms = [...(profile.titles || []), ...(profile.keywords || []), ...(profile.skills || [])]
    .map((t) => String(t).replace(/["']/g, '').trim()).filter(Boolean).slice(0, 25);
  if (!terms.length) return null;
  return terms.map((t) => (t.includes(' ') ? `"${t}"` : t)).join(' OR ');
}

/** Recompute matches for one profile. Returns { candidates, matched, newMatches }. */
async function matchProfile(profileId, { useAI = true } = {}) {
  const profile = await db.one('SELECT * FROM profiles WHERE id=$1', [profileId]);
  if (!profile) return { candidates: 0, matched: 0, newMatches: 0 };
  const q = searchQuery(profile);
  const candidates = await db.many(
    `SELECT id, title, company, location, state, is_remote, workplace, employment_type, experience_level,
            salary_min, salary_max, left(description, 8000) AS description, posted_at, first_seen_at
       FROM jobs
      WHERE is_active AND link_status <> 'dead'
        AND ($1::text IS NULL OR search @@ websearch_to_tsquery('english', $1))
      ORDER BY COALESCE(posted_at, first_seen_at) DESC
      LIMIT 4000`,
    [q]
  );
  const rows = [];
  for (const job of candidates) {
    const r = scoreJob(profile, job);
    if (!r.excluded && r.score >= 35) rows.push({ job_id: job.id, score: r.score, reasons: r.reasons });
  }
  let newMatches = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const res = await db.query(
      `INSERT INTO matches(profile_id, job_id, score, reasons)
       SELECT $1, x.job_id, x.score, x.reasons FROM jsonb_to_recordset($2::jsonb) AS x(job_id bigint, score int, reasons jsonb)
       ON CONFLICT (profile_id, job_id) DO UPDATE SET score=EXCLUDED.score, reasons=EXCLUDED.reasons, updated_at=now()
       RETURNING (xmax = 0) AS inserted`,
      [profileId, JSON.stringify(rows.slice(i, i + 500))]
    );
    newMatches += res.rows.filter((r) => r.inserted).length;
  }
  // Remove matches that no longer qualify.
  const keep = rows.map((r) => r.job_id);
  await db.query(
    `DELETE FROM matches m WHERE m.profile_id=$1 AND NOT (m.job_id = ANY($2::bigint[]))
       AND m.created_at < now() - interval '1 minute'`,
    [profileId, keep]
  );
  await db.query('UPDATE profiles SET last_matched_at=now() WHERE id=$1', [profileId]);

  let ai = { scored: 0 };
  if (useAI) {
    try { ai = await aiRerank(profile); } catch (e) { ai = { error: e.message }; }
  }
  return { candidates: candidates.length, matched: rows.length, newMatches, ai };
}

async function aiRerank(profile, limit = 15) {
  const provider = await llm.provider();
  if (!provider) return { scored: 0, provider: null };
  const top = await db.many(
    `SELECT j.id, j.title, j.company, j.location, j.salary_min, j.salary_max, left(j.description, 3500) AS description
       FROM matches m JOIN jobs j ON j.id=m.job_id
      WHERE m.profile_id=$1 AND m.ai_score IS NULL AND j.is_active
      ORDER BY m.score DESC LIMIT $2`,
    [profile.id, limit]
  );
  let scored = 0;
  for (const job of top) {
    const out = await llm.scoreFit(profile, job);
    if (!out) continue;
    await db.query('UPDATE matches SET ai_score=$3, ai_summary=$4, updated_at=now() WHERE profile_id=$1 AND job_id=$2',
      [profile.id, job.id, out.score, out.summary]);
    scored++;
  }
  return { scored, provider };
}

async function matchAllProfiles(opts) {
  const profiles = await db.many('SELECT p.id FROM profiles p JOIN users u ON u.id=p.user_id WHERE u.is_active');
  const out = [];
  for (const p of profiles) out.push({ profileId: p.id, ...(await matchProfile(p.id, opts)) });
  return out;
}

module.exports = { scoreJob, matchProfile, matchAllProfiles, searchQuery, titleSimilarity, cosine };
