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

const ATS = { greenhouse, lever, ashby, smartrecruiters, workable };

module.exports = { ATS };
