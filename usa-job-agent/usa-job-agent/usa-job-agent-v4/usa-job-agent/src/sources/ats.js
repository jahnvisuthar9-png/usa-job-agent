'use strict';
// Applicant-tracking-system (ATS) adapters. These read the *official public job
// board APIs* that companies publish via their ATS, so every link points at the
// employer's own careers page. Each adapter takes an ATS token (board slug).

const { http } = require('../services/http');
const { stripHtml, decodeEntities, parseSalary } = require('../services/normalize');
const config = require('../config');

const enc = encodeURIComponent;

const greenhouse = {
  name: 'greenhouse',
  label: 'Greenhouse job boards',
  urlPattern: /(?:boards|job-boards)(?:\.eu)?\.greenhouse\.io\/(?:embed\/job_board\?for=)?([a-z0-9_-]+)/i,
  async probe(token) {
    const d = await http.json(`https://boards-api.greenhouse.io/v1/boards/${enc(token)}`, { retries: 0, timeoutMs: 10000 });
    return { name: d.name || token };
  },
  async fetchCompany(token, companyName) {
    const d = await http.json(`https://boards-api.greenhouse.io/v1/boards/${enc(token)}/jobs?content=true`);
    return (d.jobs || []).slice(0, config.maxJobsPerSource).map((j) => {
      const desc = stripHtml(decodeEntities(j.content));
      const sal = parseSalary(desc);
      return {
        source: 'greenhouse',
        source_id: `${token}:${j.id}`,
        title: j.title,
        company: companyName || token,
        location: (j.location && j.location.name) || '',
        description: desc,
        url: j.absolute_url,
        apply_url: j.absolute_url,
        posted_at: j.first_published || j.updated_at || null,
        salary_min: sal.min,
        salary_max: sal.max,
      };
    });
  },
};

const lever = {
  name: 'lever',
  label: 'Lever job boards',
  urlPattern: /jobs\.lever\.co\/([a-z0-9_.-]+)/i,
  async probe(token) {
    const d = await http.json(`https://api.lever.co/v0/postings/${enc(token)}?mode=json&limit=1`, { retries: 0, timeoutMs: 10000 });
    if (!Array.isArray(d)) throw new Error('Not a Lever board');
    return { name: null };
  },
  async fetchCompany(token, companyName) {
    const d = await http.json(`https://api.lever.co/v0/postings/${enc(token)}?mode=json`);
    return (Array.isArray(d) ? d : []).slice(0, config.maxJobsPerSource).map((j) => {
      const c = j.categories || {};
      const locs = c.allLocations && c.allLocations.length ? c.allLocations.join('; ') : c.location || '';
      const desc = j.descriptionPlain || stripHtml(j.description);
      const extra = (j.lists || []).map((l) => `${l.text}\n${stripHtml(l.content)}`).join('\n');
      const sr = j.salaryRange || {};
      const sal = sr.min ? { min: Math.round(sr.min), max: Math.round(sr.max || sr.min) } : parseSalary(desc + extra);
      return {
        source: 'lever',
        source_id: `${token}:${j.id}`,
        title: j.text,
        company: companyName || token,
        location: j.workplaceType === 'remote' && !/remote/i.test(locs) ? `Remote - ${locs}` : locs,
        description: `${desc}\n${extra}`.trim(),
        url: j.hostedUrl,
        apply_url: j.applyUrl || j.hostedUrl,
        posted_at: j.createdAt ? new Date(j.createdAt).toISOString() : null,
        employment_type: c.commitment || null,
        salary_min: sal.min,
        salary_max: sal.max,
      };
    });
  },
};

const ashby = {
  name: 'ashby',
  label: 'Ashby job boards',
  urlPattern: /jobs\.ashbyhq\.com\/([a-z0-9_.%-]+)/i,
  async probe(token) {
    const d = await http.json(`https://api.ashbyhq.com/posting-api/job-board/${enc(token)}`, { retries: 0, timeoutMs: 10000 });
    if (!d || !Array.isArray(d.jobs)) throw new Error('Not an Ashby board');
    return { name: null };
  },
  async fetchCompany(token, companyName) {
    const d = await http.json(`https://api.ashbyhq.com/posting-api/job-board/${enc(token)}?includeCompensation=true`);
    return (d.jobs || []).filter((j) => j.isListed !== false).slice(0, config.maxJobsPerSource).map((j) => {
      const locs = [j.location, ...(j.secondaryLocations || []).map((s) => s.location)].filter(Boolean);
      const region = j.address && j.address.postalAddress;
      let location = locs.join('; ');
      if (region && region.addressCountry && !location.includes(region.addressCountry)) location += ` (${region.addressCountry})`;
      if (j.isRemote && !/remote/i.test(location)) location = `Remote - ${location}`;
      let min = null; let max = null;
      const comp = j.compensation && (j.compensation.summaryComponents || []).find((s) => s.compensationType === 'Salary');
      if (comp && comp.minValue) { min = Math.round(comp.minValue); max = Math.round(comp.maxValue || comp.minValue); }
      const desc = j.descriptionPlain || stripHtml(j.descriptionHtml);
      if (!min) ({ min, max } = parseSalary(desc));
      return {
        source: 'ashby',
        source_id: `${token}:${j.id}`,
        title: j.title,
        company: companyName || token,
        location,
        description: desc,
        url: j.jobUrl,
        apply_url: j.applyUrl || j.jobUrl,
        posted_at: j.publishedAt || null,
        employment_type: j.employmentType || null,
        salary_min: min,
        salary_max: max,
      };
    });
  },
};

const smartrecruiters = {
  name: 'smartrecruiters',
  label: 'SmartRecruiters',
  urlPattern: /(?:jobs|careers)\.smartrecruiters\.com\/([a-z0-9_-]+)/i,
  async probe(token) {
    const d = await http.json(`https://api.smartrecruiters.com/v1/companies/${enc(token)}/postings?limit=1`, { retries: 0, timeoutMs: 10000 });
    if (!d || typeof d.totalFound !== 'number' || d.totalFound === 0) throw new Error('No SmartRecruiters postings');
    return { name: (d.content && d.content[0] && d.content[0].company && d.content[0].company.name) || null };
  },
  async fetchCompany(token, companyName) {
    const out = [];
    for (let offset = 0; offset < config.maxJobsPerSource; offset += 100) {
      const d = await http.json(`https://api.smartrecruiters.com/v1/companies/${enc(token)}/postings?limit=100&offset=${offset}&country=us`);
      for (const j of d.content || []) {
        const l = j.location || {};
        out.push({
          source: 'smartrecruiters',
          source_id: `${token}:${j.id}`,
          title: j.name,
          company: (j.company && j.company.name) || companyName || token,
          location: [l.remote ? 'Remote' : null, l.city, l.region, (l.country || '').toUpperCase() === 'US' ? 'United States' : l.country].filter(Boolean).join(', '),
          description: [j.department && j.department.label, j.function && j.function.label, j.experienceLevel && j.experienceLevel.label].filter(Boolean).join(' · '),
          url: `https://jobs.smartrecruiters.com/${token}/${j.id}`,
          apply_url: `https://jobs.smartrecruiters.com/${token}/${j.id}`,
          posted_at: j.releasedDate || null,
          employment_type: j.typeOfEmployment && j.typeOfEmployment.label,
        });
      }
      if (!d.content || d.content.length < 100) break;
    }
    return out;
  },
};

const workable = {
  name: 'workable',
  label: 'Workable',
  urlPattern: /apply\.workable\.com\/([a-z0-9_-]+)/i,
  async probe(token) {
    const d = await http.json(`https://apply.workable.com/api/v1/widget/accounts/${enc(token)}`, { retries: 0, timeoutMs: 10000 });
    if (!d || !Array.isArray(d.jobs)) throw new Error('Not a Workable account');
    return { name: d.name || null };
  },
  async fetchCompany(token, companyName) {
    const d = await http.json(`https://apply.workable.com/api/v1/widget/accounts/${enc(token)}?details=true`);
    return (d.jobs || []).slice(0, config.maxJobsPerSource).map((j) => {
      const desc = stripHtml(j.description);
      const sal = parseSalary(desc);
      return {
        source: 'workable',
        source_id: `${token}:${j.shortcode}`,
        title: j.title,
        company: d.name || companyName || token,
        location: [j.telecommuting ? 'Remote' : null, j.city, j.state, j.country].filter(Boolean).join(', '),
        description: desc,
        url: j.url || `https://apply.workable.com/${token}/j/${j.shortcode}/`,
        apply_url: j.application_url || j.url,
        posted_at: j.published_on || j.created_at || null,
        employment_type: j.employment_type || null,
        salary_min: sal.min,
        salary_max: sal.max,
      };
    });
  },
};


// ---- Workday (used by a large share of Fortune 500 employers) ----
// token format: "tenant|wdN|site", e.g. "nvidia|wd5|NVIDIAExternalCareerSite"
const WORKDAY_US = 'bc33aa3152ec42d4995f4791a106ed09'; // Workday's facet id for "United States of America"

function parseWorkdayToken(token) {
  const [tenant, wd, site] = String(token).split('|');
  if (!tenant || !/^wd\d+$/.test(wd || '') || !site) throw Object.assign(new Error('Invalid Workday token (expected tenant|wdN|site)'), { status: 404 });
  return { tenant, wd, site, host: `https://${tenant}.${wd}.myworkdayjobs.com` };
}

function workdayPosted(text) {
  const s = String(text || '').toLowerCase();
  const day = 86400000;
  if (s.includes('today')) return new Date().toISOString();
  if (s.includes('yesterday')) return new Date(Date.now() - day).toISOString();
  const m = s.match(/(\d+)\+?\s*days?/);
  return m ? new Date(Date.now() - Number(m[1]) * day).toISOString() : null;
}

async function workdayPage(t, offset, facets) {
  const res = await http.request(`${t.host}/wday/cxs/${enc(t.tenant)}/${enc(t.site)}/jobs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ appliedFacets: facets, limit: 20, offset, searchText: '' }),
  });
  if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status} from Workday ${t.tenant}`), { status: res.status === 422 ? 404 : res.status });
  return res.json();
}

const workday = {
  name: 'workday',
  label: 'Workday career sites',
  urlPattern: /([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com\/(?:[a-z]{2}-[A-Z]{2}\/)?([A-Za-z0-9_-]+)/,
  async probe(token) {
    const t = parseWorkdayToken(token);
    const d = await workdayPage(t, 0, {});
    if (typeof d.total !== 'number') throw new Error('Not a Workday board');
    return { name: null };
  },
  async fetchCompany(token, companyName) {
    const t = parseWorkdayToken(token);
    let facets = { locationCountry: [WORKDAY_US] };
    let usOnly = true;
    let first;
    try { first = await workdayPage(t, 0, facets); } catch { first = null; }
    if (!first || !first.total) { facets = {}; usOnly = false; first = await workdayPage(t, 0, facets); }
    const out = [];
    const total = Math.min(first.total || 0, config.maxJobsPerSource);
    let page = first;
    for (let offset = 0; offset < total; offset += 20) {
      if (offset > 0) page = await workdayPage(t, offset, facets);
      const posts = page.jobPostings || [];
      for (const j of posts) {
        if (!j.externalPath) continue;
        let location = j.locationsText || '';
        if (usOnly && (!location || /^\d+ locations?$/i.test(location))) location = 'United States';
        else if (usOnly && !/united states|\b[A-Z]{2}\b|remote/i.test(location)) location = `${location}, United States`;
        const url = `${t.host}/en-US/${t.site}${j.externalPath}`;
        out.push({
          source: 'workday', source_id: `${t.tenant}:${j.externalPath}`, title: j.title, company: companyName || t.tenant,
          location, description: (j.bulletFields || []).join(' · '), url, apply_url: url, posted_at: workdayPosted(j.postedOn),
        });
      }
      if (posts.length < 20) break;
    }
    return out;
  },
};

const recruitee = {
  name: 'recruitee',
  label: 'Recruitee',
  urlPattern: /([a-z0-9-]+)\.recruitee\.com/i,
  async probe(token) {
    const d = await http.json(`https://${enc(token)}.recruitee.com/api/offers/`, { retries: 0, timeoutMs: 10000 });
    if (!d || !Array.isArray(d.offers)) throw new Error('Not a Recruitee board');
    return { name: null };
  },
  async fetchCompany(token, companyName) {
    const d = await http.json(`https://${enc(token)}.recruitee.com/api/offers/`);
    return (d.offers || []).slice(0, config.maxJobsPerSource).map((j) => {
      const desc = stripHtml(`${j.description || ''}\n${j.requirements || ''}`);
      const sal = j.salary && j.salary.min ? { min: Number(j.salary.min), max: Number(j.salary.max || j.salary.min) } : parseSalary(desc);
      return {
        source: 'recruitee', source_id: `${token}:${j.id}`, title: j.title, company: companyName || token,
        location: [j.remote ? 'Remote' : null, j.city, j.state_name || j.state_code, j.country_code === 'US' ? 'United States' : j.country].filter(Boolean).join(', ') || j.location,
        description: desc, url: j.careers_url, apply_url: j.careers_apply_url || j.careers_url, posted_at: j.published_at || j.created_at,
        employment_type: j.employment_type_code || null, salary_min: sal.min, salary_max: sal.max,
      };
    });
  },
};

const breezy = {
  name: 'breezy',
  label: 'Breezy HR',
  urlPattern: /([a-z0-9-]+)\.breezy\.hr/i,
  async probe(token) {
    const d = await http.json(`https://${enc(token)}.breezy.hr/json`, { retries: 0, timeoutMs: 10000 });
    if (!Array.isArray(d)) throw new Error('Not a Breezy board');
    return { name: null };
  },
  async fetchCompany(token, companyName) {
    const d = await http.json(`https://${enc(token)}.breezy.hr/json`);
    return (Array.isArray(d) ? d : []).slice(0, config.maxJobsPerSource).map((j) => {
      const l = j.location || {};
      const country = l.country && (l.country.id === 'US' ? 'United States' : l.country.name);
      return {
        source: 'breezy', source_id: `${token}:${j.id}`, title: j.name, company: (j.company && j.company.name) || companyName || token,
        location: [l.is_remote ? 'Remote' : null, l.city, l.state && (l.state.id || l.state.name), country].filter(Boolean).join(', ') || l.name || '',
        description: [j.department, j.type && j.type.name].filter(Boolean).join(' · '),
        url: j.url, apply_url: j.url, posted_at: j.published_date, employment_type: j.type && j.type.name,
      };
    });
  },
};

const bamboohr = {
  name: 'bamboohr',
  label: 'BambooHR',
  urlPattern: /([a-z0-9-]+)\.bamboohr\.com\/(?:careers|jobs)/i,
  async probe(token) {
    const d = await http.json(`https://${enc(token)}.bamboohr.com/careers/list`, { retries: 0, timeoutMs: 10000 });
    if (!d || !Array.isArray(d.result)) throw new Error('Not a BambooHR board');
    return { name: null };
  },
  async fetchCompany(token, companyName) {
    const d = await http.json(`https://${enc(token)}.bamboohr.com/careers/list`);
    return (d.result || []).slice(0, config.maxJobsPerSource).map((j) => {
      const l = j.atsLocation || j.location || {};
      return {
        source: 'bamboohr', source_id: `${token}:${j.id}`, title: j.jobOpeningName, company: companyName || token,
        location: [j.isRemote ? 'Remote' : null, l.city, l.state, l.country].filter(Boolean).join(', '),
        description: [j.departmentLabel, j.employmentStatusLabel].filter(Boolean).join(' · '),
        url: `https://${token}.bamboohr.com/careers/${j.id}`, apply_url: `https://${token}.bamboohr.com/careers/${j.id}`,
        posted_at: null, employment_type: j.employmentStatusLabel || null,
      };
    });
  },
};

// ---- Generic career page reader (schema.org JobPosting, used by Google for Jobs) ----
// token = careers page URL. Reads JobPosting JSON-LD on the page and on linked job pages.
function extractJobPostings(html, pageUrl) {
  const out = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    let data;
    try { data = JSON.parse(m[1].trim()); } catch { continue; }
    const stack = [data];
    while (stack.length) {
      const n = stack.pop();
      if (!n || typeof n !== 'object') continue;
      if (Array.isArray(n)) { stack.push(...n); continue; }
      if (n['@graph']) stack.push(n['@graph']);
      if (n.itemListElement) stack.push(n.itemListElement);
      if (n.item) stack.push(n.item);
      const type = [].concat(n['@type'] || []);
      if (type.includes('JobPosting') && n.title) out.push({ ...n, _page: pageUrl });
    }
  }
  return out;
}

function jsonLdLocation(jp) {
  const locs = [].concat(jp.jobLocation || []);
  const parts = locs.map((l) => {
    const a = (l && l.address) || {};
    const country = typeof a.addressCountry === 'object' ? a.addressCountry.name : a.addressCountry;
    return [a.addressLocality, a.addressRegion, country].filter(Boolean).join(', ');
  }).filter(Boolean);
  if (String(jp.jobLocationType || '').toUpperCase() === 'TELECOMMUTE') parts.unshift('Remote');
  const req = [].concat(jp.applicantLocationRequirements || []).map((r) => r && r.name).filter(Boolean);
  if (req.length) parts.push(req.join(', '));
  return parts.join('; ');
}

const jsonld = {
  name: 'jsonld',
  label: 'Company career pages (schema.org)',
  async fetchPage(url) {
    const { isPublicHttpUrl } = require('../services/discovery');
    if (!isPublicHttpUrl(url)) throw Object.assign(new Error('Blocked URL'), { status: 404 });
    const r = await http.text(url, { retries: 0, timeoutMs: 12000, headers: { Accept: 'text/html' } });
    if (!r.ok) throw Object.assign(new Error(`HTTP ${r.status} from ${url}`), { status: r.status });
    return r;
  },
  async probe(token) {
    const r = await jsonld.fetchPage(token);
    const posts = extractJobPostings(r.body, r.url);
    if (posts.length) return { name: posts[0].hiringOrganization && posts[0].hiringOrganization.name };
    const links = jsonld.jobLinks(r.body, r.url).slice(0, 3);
    for (const l of links) {
      try { const p = await jsonld.fetchPage(l); if (extractJobPostings(p.body, p.url).length) return { name: null }; } catch { /* next */ }
    }
    throw new Error('No schema.org job postings found');
  },
  jobLinks(html, base) {
    const out = new Set();
    const host = new URL(base).hostname;
    const re = /href=["']([^"'#]+)["']/gi;
    let m;
    while ((m = re.exec(html))) {
      try {
        const u = new URL(m[1], base);
        if (u.hostname !== host) continue;
        if (/\/(jobs?|careers?|positions?|openings?|vacanc(y|ies)|requisitions?)\/[^/]+/i.test(u.pathname) && u.toString() !== base) out.add(u.toString());
      } catch { /* ignore */ }
    }
    return [...out];
  },
  async fetchCompany(token, companyName) {
    const r = await jsonld.fetchPage(token);
    let posts = extractJobPostings(r.body, r.url);
    if (posts.length < 3) {
      for (const l of jsonld.jobLinks(r.body, r.url).slice(0, 60)) {
        try { const p = await jsonld.fetchPage(l); posts.push(...extractJobPostings(p.body, p.url)); } catch { /* skip */ }
      }
    }
    return posts.slice(0, config.maxJobsPerSource).map((jp) => {
      const desc = stripHtml(decodeEntities(jp.description || ''));
      const bs = jp.baseSalary && jp.baseSalary.value;
      const unit = bs && String(bs.unitText || '').toUpperCase();
      const annual = !unit || unit === 'YEAR';
      const sal = bs && annual ? { min: Number(bs.minValue || bs.value) || null, max: Number(bs.maxValue || bs.value) || null } : parseSalary(desc);
      const url = jp.url || jp._page;
      return {
        source: 'careerpage', source_id: `${token}:${jp.identifier && (jp.identifier.value || jp.identifier) || url}`,
        title: jp.title, company: (jp.hiringOrganization && jp.hiringOrganization.name) || companyName,
        location: jsonLdLocation(jp), description: desc, url, apply_url: url, posted_at: jp.datePosted || null,
        employment_type: [].concat(jp.employmentType || []).join(', ') || null, salary_min: sal.min, salary_max: sal.max,
      };
    });
  },
};

const ATS = { greenhouse, lever, ashby, smartrecruiters, workable, workday, recruitee, breezy, bamboohr, jsonld };

module.exports = { ATS, extractJobPostings, parseWorkdayToken, workdayPosted };
