'use strict';
// Job-board / aggregator adapters. "free" ones need no key; "keyed" ones use a
// free API key configured in Admin > API configuration (or env vars).

const { http } = require('../services/http');
const { stripHtml, parseSalary } = require('../services/normalize');
const settings = require('../services/settings');
const config = require('../config');

const remotive = {
  name: 'remotive', label: 'Remotive (remote jobs)', tier: 'free', keys: [],
  async fetch() {
    const d = await http.json('https://remotive.com/api/remote-jobs?limit=1000');
    return (d.jobs || []).map((j) => {
      const desc = stripHtml(j.description);
      const sal = parseSalary(j.salary || desc);
      return {
        source: 'remotive', source_id: String(j.id), title: j.title, company: j.company_name,
        location: `Remote - ${j.candidate_required_location || 'Anywhere'}`,
        description: desc, url: j.url, apply_url: j.url, posted_at: j.publication_date,
        employment_type: j.job_type ? j.job_type.replace(/_/g, ' ') : null,
        salary_min: sal.min, salary_max: sal.max,
      };
    });
  },
};

const remoteok = {
  name: 'remoteok', label: 'Remote OK', tier: 'free', keys: [],
  async fetch() {
    const d = await http.json('https://remoteok.com/api');
    return (Array.isArray(d) ? d : []).filter((j) => j && j.id && j.position).map((j) => ({
      source: 'remoteok', source_id: String(j.id), title: j.position, company: j.company,
      location: `Remote - ${j.location || 'Worldwide'}`,
      description: stripHtml(j.description), url: j.url, apply_url: j.apply_url || j.url,
      posted_at: j.date || (j.epoch ? new Date(j.epoch * 1000).toISOString() : null),
      salary_min: j.salary_min || null, salary_max: j.salary_max || null,
    }));
  },
};

const jobicy = {
  name: 'jobicy', label: 'Jobicy (US remote)', tier: 'free', keys: [],
  async fetch() {
    const d = await http.json('https://jobicy.com/api/v2/remote-jobs?count=100&geo=usa');
    return (d.jobs || []).map((j) => ({
      source: 'jobicy', source_id: String(j.id), title: stripHtml(j.jobTitle), company: j.companyName,
      location: `Remote - ${j.jobGeo || 'USA'}`,
      description: stripHtml(j.jobDescription || j.jobExcerpt), url: j.url, apply_url: j.url,
      posted_at: j.pubDate, employment_type: Array.isArray(j.jobType) ? j.jobType.join(', ') : j.jobType,
      salary_min: j.annualSalaryMin ? Number(j.annualSalaryMin) : null,
      salary_max: j.annualSalaryMax ? Number(j.annualSalaryMax) : null,
    }));
  },
};

const himalayas = {
  name: 'himalayas', label: 'Himalayas (remote)', tier: 'free', keys: [],
  async fetch() {
    const out = [];
    for (let offset = 0; offset < 400; offset += 20) {
      const d = await http.json(`https://himalayas.app/jobs/api?limit=20&offset=${offset}`);
      const jobs = d.jobs || [];
      for (const j of jobs) {
        const restr = (j.locationRestrictions || []).join(', ');
        out.push({
          source: 'himalayas', source_id: j.guid || j.applicationLink, title: j.title, company: j.companyName,
          location: `Remote - ${restr || 'Worldwide'}`,
          description: stripHtml(j.description || j.excerpt), url: j.applicationLink, apply_url: j.applicationLink,
          posted_at: j.pubDate || null, // unix seconds or ISO; normalized in ingest
          employment_type: j.employmentType || null,
          salary_min: j.minSalary || null, salary_max: j.maxSalary || null,
        });
      }
      if (jobs.length < 20) break;
    }
    return out;
  },
};

const themuse = {
  name: 'themuse', label: 'The Muse', tier: 'free', keys: [],
  async fetch() {
    const out = [];
    for (let page = 0; page < 10; page++) {
      const d = await http.json(`https://www.themuse.com/api/public/jobs?page=${page}&descending=true`);
      for (const j of d.results || []) {
        out.push({
          source: 'themuse', source_id: String(j.id), title: j.name, company: j.company && j.company.name,
          location: (j.locations || []).map((l) => l.name).join('; '),
          description: stripHtml(j.contents), url: j.refs && j.refs.landing_page, apply_url: j.refs && j.refs.landing_page,
          posted_at: j.publication_date,
        });
      }
      if (!d.page_count || page + 1 >= d.page_count) break;
    }
    return out;
  },
};

const arbeitnow = {
  name: 'arbeitnow', label: 'Arbeitnow', tier: 'free', keys: [],
  async fetch() {
    const out = [];
    for (let page = 1; page <= 3; page++) {
      const d = await http.json(`https://www.arbeitnow.com/api/job-board-api?page=${page}`);
      for (const j of d.data || []) {
        out.push({
          source: 'arbeitnow', source_id: j.slug, title: j.title, company: j.company_name,
          location: j.remote ? `Remote - ${j.location}` : j.location,
          description: stripHtml(j.description), url: j.url, apply_url: j.url,
          posted_at: j.created_at ? new Date(j.created_at * 1000).toISOString() : null,
          employment_type: (j.job_types || []).join(', '),
        });
      }
      if (!d.links || !d.links.next) break;
    }
    return out;
  },
};

const usajobs = {
  name: 'usajobs', label: 'USAJOBS (federal)', tier: 'keyed', keys: ['USAJOBS_API_KEY', 'USAJOBS_USER_AGENT'],
  async fetch(ctx) {
    const key = await settings.get('USAJOBS_API_KEY');
    const ua = await settings.get('USAJOBS_USER_AGENT');
    const keywords = (ctx.keywords && ctx.keywords.length ? ctx.keywords : ['']).slice(0, 10);
    const out = [];
    for (const kw of keywords) {
      const d = await http.json(`https://data.usajobs.gov/api/search?ResultsPerPage=250&DatePosted=14&Keyword=${encodeURIComponent(kw)}`, {
        headers: { Host: 'data.usajobs.gov', 'User-Agent': ua, 'Authorization-Key': key },
      });
      for (const item of (d.SearchResult && d.SearchResult.SearchResultItems) || []) {
        const j = item.MatchedObjectDescriptor || {};
        const pay = (j.PositionRemuneration || [])[0] || {};
        const annual = pay.RateIntervalCode === 'PA' || pay.RateIntervalCode === 'Per Year';
        out.push({
          source: 'usajobs', source_id: String(j.PositionID || item.MatchedObjectId), title: j.PositionTitle,
          company: j.OrganizationName || j.DepartmentName || 'U.S. Federal Government',
          location: j.PositionLocationDisplay || '',
          description: stripHtml((j.UserArea && j.UserArea.Details && j.UserArea.Details.JobSummary) || j.QualificationSummary || ''),
          url: j.PositionURI, apply_url: (j.ApplyURI || [])[0] || j.PositionURI,
          posted_at: j.PublicationStartDate,
          employment_type: ((j.PositionSchedule || [])[0] || {}).Name || null,
          salary_min: annual ? Math.round(Number(pay.MinimumRange)) || null : null,
          salary_max: annual ? Math.round(Number(pay.MaximumRange)) || null : null,
        });
      }
    }
    return out;
  },
};

const adzuna = {
  name: 'adzuna', label: 'Adzuna (US)', tier: 'keyed', keys: ['ADZUNA_APP_ID', 'ADZUNA_APP_KEY'],
  async fetch(ctx) {
    const id = await settings.get('ADZUNA_APP_ID');
    const key = await settings.get('ADZUNA_APP_KEY');
    const keywords = (ctx.keywords && ctx.keywords.length ? ctx.keywords : ['software']).slice(0, 10);
    const out = [];
    for (const kw of keywords) {
      for (let page = 1; page <= 2; page++) {
        const d = await http.json(`https://api.adzuna.com/v1/api/jobs/us/search/${page}?app_id=${encodeURIComponent(id)}&app_key=${encodeURIComponent(key)}&results_per_page=50&max_days_old=14&what=${encodeURIComponent(kw)}&content-type=application/json`);
        for (const j of d.results || []) {
          out.push({
            source: 'adzuna', source_id: String(j.id), title: stripHtml(j.title), company: (j.company && j.company.display_name) || 'Unknown',
            location: `${(j.location && j.location.display_name) || ''}, United States`,
            description: stripHtml(j.description), url: j.redirect_url, apply_url: j.redirect_url,
            posted_at: j.created, employment_type: j.contract_time ? j.contract_time.replace('_', ' ') : null,
            salary_min: j.salary_min ? Math.round(j.salary_min) : null, salary_max: j.salary_max ? Math.round(j.salary_max) : null,
          });
        }
        if (!d.results || d.results.length < 50) break;
      }
    }
    return out;
  },
};

const jooble = {
  name: 'jooble', label: 'Jooble (US)', tier: 'keyed', keys: ['JOOBLE_API_KEY'],
  async fetch(ctx) {
    const key = await settings.get('JOOBLE_API_KEY');
    const keywords = (ctx.keywords && ctx.keywords.length ? ctx.keywords : ['software engineer']).slice(0, 10);
    const out = [];
    for (const kw of keywords) {
      const res = await http.request(`https://jooble.org/api/${encodeURIComponent(key)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keywords: kw, location: 'United States' }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} from jooble`);
      const d = await res.json();
      for (const j of d.jobs || []) {
        const sal = parseSalary(j.salary);
        out.push({
          source: 'jooble', source_id: String(j.id), title: stripHtml(j.title), company: j.company || 'Unknown',
          location: `${j.location || ''}, United States`, description: stripHtml(j.snippet),
          url: j.link, apply_url: j.link, posted_at: j.updated, employment_type: j.type || null,
          salary_min: sal.min, salary_max: sal.max,
        });
      }
    }
    return out;
  },
};

const AGGREGATORS = { remotive, remoteok, jobicy, himalayas, themuse, arbeitnow, usajobs, adzuna, jooble };

async function isConfigured(src) {
  for (const k of src.keys || []) if (!(await settings.get(k))) return false;
  return true;
}

module.exports = { AGGREGATORS, isConfigured, maxJobs: config.maxJobsPerSource };
