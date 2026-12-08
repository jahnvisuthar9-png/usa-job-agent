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
      const key = await settings.get('THEMUSE_API_KEY');
      const d = await http.json(`https://www.themuse.com/api/public/jobs?page=${page}&descending=true${key ? `&api_key=${encodeURIComponent(key)}` : ''}`);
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


function rssItems(xml) {
  const items = [];
  const re = /<item>([\s\S]*?)<\/item>/gi;
  let m;
  const tag = (block, t) => {
    const r = block.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)<\\/${t}>`, 'i'));
    return r ? r[1].replace(/^<!\[CDATA\[|\]\]>$/g, '').trim() : '';
  };
  while ((m = re.exec(xml))) {
    const b = m[1];
    items.push({ title: tag(b, 'title'), link: tag(b, 'link'), guid: tag(b, 'guid'), pubDate: tag(b, 'pubDate'), description: tag(b, 'description'), region: tag(b, 'region'), type: tag(b, 'type') });
  }
  return items;
}

const weworkremotely = {
  name: 'weworkremotely', label: 'We Work Remotely', tier: 'free', keys: [],
  async fetch() {
    const r = await http.text('https://weworkremotely.com/remote-jobs.rss', { headers: { Accept: 'application/rss+xml, application/xml' } });
    if (!r.ok) throw new Error(`HTTP ${r.status} from weworkremotely`);
    return rssItems(r.body).map((it) => {
      const [company, ...rest] = stripHtml(it.title).split(':');
      const desc = stripHtml(it.description);
      const sal = parseSalary(desc);
      return {
        source: 'weworkremotely', source_id: it.guid || it.link, title: rest.join(':').trim() || company, company: rest.length ? company.trim() : 'Unknown',
        location: `Remote - ${it.region || 'Anywhere'}`, description: desc, url: it.link, apply_url: it.link,
        posted_at: it.pubDate, employment_type: it.type || null, salary_min: sal.min, salary_max: sal.max,
      };
    });
  },
};

const workingnomads = {
  name: 'workingnomads', label: 'Working Nomads (remote)', tier: 'free', keys: [],
  async fetch() {
    const d = await http.json('https://www.workingnomads.com/api/exposed_jobs/');
    return (Array.isArray(d) ? d : []).map((j) => {
      const desc = stripHtml(j.description);
      const sal = parseSalary(desc);
      return {
        source: 'workingnomads', source_id: j.url, title: j.title, company: j.company_name,
        location: `Remote - ${j.location || 'Anywhere'}`, description: `${desc}\n${j.tags || ''}`, url: j.url, apply_url: j.url,
        posted_at: j.pub_date, salary_min: sal.min, salary_max: sal.max,
      };
    });
  },
};

const ROLE_RE = /\b(engineer|developer|scientist|designer|manager|analyst|lead|architect|director|head|recruiter|marketer|specialist|researcher|sre|devops|intern|founding|cto|vp)\b/i;

/** Parse an HN "Who is hiring" comment first line: "Company | Role | Location | ..." */
function parseHnComment(c) {
  const text = stripHtml(c.text || '');
  const first = text.split('\n')[0];
  const parts = first.split('|').map((x) => x.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const { classifyLocation } = require('../services/normalize');
  const company = parts[0].replace(/\(.*?\)/g, '').trim().slice(0, 120);
  const title = (parts.slice(1).find((p) => ROLE_RE.test(p)) || '').slice(0, 200);
  if (!title || !company) return null;
  const locParts = parts.filter((p) => { const l = classifyLocation(p); return l.isUS || l.isRemote; });
  const location = locParts.join('; ') || parts.slice(1).find((p) => classifyLocation(p).isUS === false) || '';
  const sal = parseSalary(first);
  return {
    source: 'hackernews', source_id: String(c.id), title, company, location, description: text.slice(0, 6000),
    url: `https://news.ycombinator.com/item?id=${c.id}`, apply_url: `https://news.ycombinator.com/item?id=${c.id}`,
    posted_at: c.created_at, salary_min: sal.min, salary_max: sal.max,
  };
}

const hackernews = {
  name: 'hackernews', label: 'Hacker News "Who is hiring"', tier: 'free', keys: [],
  async fetch() {
    const s = await http.json('https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=5');
    const story = (s.hits || []).find((h) => /who is hiring/i.test(h.title));
    if (!story) return [];
    const item = await http.json(`https://hn.algolia.com/api/v1/items/${story.objectID}`);
    return (item.children || []).map(parseHnComment).filter(Boolean);
  },
};

const jsearch = {
  name: 'jsearch', label: 'JSearch – Google for Jobs, LinkedIn, Indeed, etc. (RapidAPI)', tier: 'keyed', keys: ['RAPIDAPI_KEY'],
  async fetch(ctx) {
    const key = await settings.get('RAPIDAPI_KEY');
    const keywords = (ctx.keywords && ctx.keywords.length ? ctx.keywords : ['software engineer']).slice(0, 8);
    const out = [];
    for (const kw of keywords) {
      const d = await http.json(`https://jsearch.p.rapidapi.com/search?query=${encodeURIComponent(`${kw} in USA`)}&page=1&num_pages=3&country=us&date_posted=week`, {
        headers: { 'X-RapidAPI-Key': key, 'X-RapidAPI-Host': 'jsearch.p.rapidapi.com' },
      });
      for (const j of d.data || []) {
        const annual = !j.job_salary_period || /year/i.test(j.job_salary_period);
        out.push({
          source: 'jsearch', source_id: j.job_id, title: j.job_title, company: j.employer_name,
          location: j.job_is_remote ? `Remote - ${j.job_country || 'US'}` : [j.job_city, j.job_state, j.job_country === 'US' ? 'United States' : j.job_country].filter(Boolean).join(', '),
          description: j.job_description, url: j.job_apply_link || j.job_google_link, apply_url: j.job_apply_link,
          posted_at: j.job_posted_at_datetime_utc, employment_type: j.job_employment_type,
          salary_min: annual ? j.job_min_salary : null, salary_max: annual ? j.job_max_salary : null,
        });
      }
    }
    return out;
  },
};

const careerjet = {
  name: 'careerjet', label: 'Careerjet (US)', tier: 'keyed', keys: ['CAREERJET_AFFID'],
  async fetch(ctx) {
    const affid = await settings.get('CAREERJET_AFFID');
    const keywords = (ctx.keywords && ctx.keywords.length ? ctx.keywords : ['software engineer']).slice(0, 10);
    const out = [];
    for (const kw of keywords) {
      for (let page = 1; page <= 2; page++) {
        const d = await http.json(`https://public.api.careerjet.net/search?locale_code=en_US&pagesize=99&page=${page}&sort=date&keywords=${encodeURIComponent(kw)}&affid=${encodeURIComponent(affid)}&user_ip=1.1.1.1&user_agent=Mozilla%2F5.0`);
        for (const j of d.jobs || []) {
          const sal = parseSalary(j.salary);
          out.push({
            source: 'careerjet', source_id: j.url, title: stripHtml(j.title), company: j.company || 'Unknown',
            location: `${j.locations || ''}, United States`, description: stripHtml(j.description), url: j.url, apply_url: j.url,
            posted_at: j.date, salary_min: j.salary_min || sal.min, salary_max: j.salary_max || sal.max,
          });
        }
        if (!d.jobs || d.jobs.length < 99) break;
      }
    }
    return out;
  },
};

const findwork = {
  name: 'findwork', label: 'Findwork.dev', tier: 'keyed', keys: ['FINDWORK_API_KEY'],
  async fetch(ctx) {
    const key = await settings.get('FINDWORK_API_KEY');
    const keywords = (ctx.keywords && ctx.keywords.length ? ctx.keywords : ['']).slice(0, 10);
    const out = [];
    for (const kw of keywords) {
      const d = await http.json(`https://findwork.dev/api/jobs/?search=${encodeURIComponent(kw)}&sort_by=date`, { headers: { Authorization: `Token ${key}` } });
      for (const j of d.results || []) {
        out.push({
          source: 'findwork', source_id: String(j.id), title: j.role, company: j.company_name,
          location: j.remote ? `Remote - ${j.location || 'Anywhere'}` : j.location, description: stripHtml(j.text),
          url: j.url, apply_url: j.url, posted_at: j.date_posted, employment_type: j.employment_type,
        });
      }
    }
    return out;
  },
};

const googlejobs = {
  name: 'googlejobs', label: 'Google for Jobs via SerpApi (LinkedIn, Indeed, Glassdoor… listings)', tier: 'keyed', keys: ['SERPAPI_KEY'],
  async fetch(ctx) {
    const key = await settings.get('SERPAPI_KEY');
    const keywords = (ctx.keywords && ctx.keywords.length ? ctx.keywords : ['software engineer']).slice(0, 3); // free tier: 100 searches/month
    const out = [];
    for (const kw of keywords) {
      const d = await http.json(`https://serpapi.com/search.json?engine=google_jobs&q=${encodeURIComponent(kw)}&location=United%20States&hl=en&gl=us&api_key=${encodeURIComponent(key)}`);
      for (const j of d.jobs_results || []) {
        const ext = j.detected_extensions || {};
        const apply = (j.apply_options || [])[0];
        const link = (apply && apply.link) || j.share_link;
        if (!link) continue;
        const sal = parseSalary(ext.salary || '');
        let posted = null;
        const m = String(ext.posted_at || '').match(/(\d+)\s*(hour|day)/);
        if (m) posted = new Date(Date.now() - Number(m[1]) * (m[2] === 'day' ? 86400000 : 3600000)).toISOString();
        out.push({
          source: 'googlejobs', source_id: j.job_id || link, title: j.title, company: j.company_name,
          location: ext.work_from_home ? `Remote - ${j.location || 'US'}` : `${j.location || ''}, United States`,
          description: `${j.description || ''}\nVia ${j.via || (apply && apply.title) || 'Google Jobs'}`, url: link, apply_url: link,
          posted_at: posted, employment_type: ext.schedule_type || null, salary_min: sal.min, salary_max: sal.max,
        });
      }
    }
    return out;
  },
};

// ---- Job links found through web search (LinkedIn, Indeed, Glassdoor, ZipRecruiter…) ----
// Uses official search APIs (Brave Search or SerpApi's Google results) with
// site: queries, and keeps only the link + title/company/location shown in the
// search result. The job sites themselves are never crawled.
const LINK_SITES = [
  { name: 'linkedin', site: 'linkedin.com/jobs/view', re: /linkedin\.com\/jobs\/view\//i },
  { name: 'indeed', site: 'indeed.com/viewjob', re: /indeed\.com\/(viewjob|rc\/clk|cmp\/[^/]+\/jobs)/i },
  { name: 'glassdoor', site: 'glassdoor.com/job-listing', re: /glassdoor\.com\/job-listing\//i },
  { name: 'ziprecruiter', site: 'ziprecruiter.com/c', re: /ziprecruiter\.com\/(c|jobs)\//i },
];

/** Turn a search-result title into { title, company, location } for known job sites. */
function parseResultTitle(site, rawTitle, snippet = '') {
  const t = stripHtml(rawTitle).replace(/\s+/g, ' ').trim();
  let m;
  if (site === 'linkedin') {
    // "Acme hiring Senior AI Engineer in San Francisco, CA | LinkedIn"
    m = t.match(/^(.+?) hiring (.+?) in (.+?)(?: \| LinkedIn)?$/i);
    if (m) return { company: m[1], title: m[2], location: m[3] };
    // "Senior AI Engineer - Acme - San Francisco, CA | LinkedIn"
    m = t.replace(/ \| LinkedIn$/i, '').split(' - ');
    if (m.length >= 2) return { title: m[0], company: m[1], location: m[2] || '' };
  }
  if (site === 'glassdoor') {
    m = t.match(/^(.+?) hiring (.+?) Job in (.+?)(?: \| Glassdoor)?$/i);
    if (m) return { company: m[1], title: m[2], location: m[3] };
  }
  const parts = t.replace(/ [|\-–] (Indeed(\.com)?|Glassdoor|ZipRecruiter|LinkedIn)$/i, '').split(/ [-–|] /);
  if (parts.length >= 3) return { title: parts[0], company: parts[1], location: parts.slice(2).join(', ') };
  if (parts.length === 2) {
    const fromSnippet = (String(snippet).match(/\b([A-Z][a-zA-Z .]+, [A-Z]{2})\b/) || [])[1] || '';
    return { title: parts[0], company: parts[1], location: fromSnippet };
  }
  return null;
}

async function webSearch(provider, query) {
  if (provider === 'brave') {
    const d = await http.json(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=20&country=us&freshness=pw`, {
      headers: { 'X-Subscription-Token': await settings.get('BRAVE_API_KEY'), Accept: 'application/json' },
    });
    return ((d.web && d.web.results) || []).map((r) => ({ title: r.title, url: r.url, snippet: r.description, age: r.page_age || r.age }));
  }
  const d = await http.json(`https://serpapi.com/search.json?engine=google&q=${encodeURIComponent(query)}&num=20&gl=us&hl=en&tbs=qdr:w&api_key=${encodeURIComponent(await settings.get('SERPAPI_KEY'))}`);
  return (d.organic_results || []).map((r) => ({ title: r.title, url: r.link, snippet: r.snippet, age: r.date }));
}

const joblinks = {
  name: 'joblinks', label: 'Job links from LinkedIn, Indeed, Glassdoor & ZipRecruiter (via Brave Search or Google/SerpApi)',
  tier: 'keyed', keys: [], keysAny: ['BRAVE_API_KEY', 'SERPAPI_KEY'],
  async fetch(ctx) {
    const provider = (await settings.get('BRAVE_API_KEY')) ? 'brave' : 'serpapi';
    // Query budget per run: Brave's free monthly credit covers ~1,000 searches;
    // SerpApi's free plan is 100/month, so it gets far fewer.
    const max = Number(await settings.get('JOBLINKS_MAX_QUERIES')) || (provider === 'brave' ? 24 : 3);
    const titles = (ctx.keywords && ctx.keywords.length ? ctx.keywords : ['software engineer']).slice(0, 8);
    const queries = [];
    for (const site of LINK_SITES) for (const kw of titles) queries.push({ site, q: `site:${site.site} "${kw}"` });
    // Interleave so each title gets LinkedIn first when the budget is small.
    queries.sort((a, b) => LINK_SITES.indexOf(a.site) - LINK_SITES.indexOf(b.site));
    const out = [];
    const seen = new Set();
    for (const { site, q } of queries.slice(0, max)) {
      let results;
      try { results = await webSearch(provider, q); } catch (e) { if (!out.length) throw e; break; }
      for (const r of results) {
        if (!r.url || !site.re.test(r.url) || seen.has(r.url)) continue;
        const p = parseResultTitle(site.name, r.title, r.snippet);
        if (!p || !p.title || !p.company) continue;
        seen.add(r.url);
        const sal = parseSalary(r.snippet);
        out.push({
          source: `${site.name}-link`, source_id: r.url, title: p.title.slice(0, 200), company: p.company.slice(0, 120),
          location: p.location || (/remote/i.test(`${r.title} ${r.snippet}`) ? 'Remote - US' : ''),
          description: `${stripHtml(r.snippet || '')}\n(Found via web search; open the link for the full posting on ${site.name}.)`,
          url: r.url, apply_url: r.url, posted_at: null, salary_min: sal.min, salary_max: sal.max,
        });
      }
    }
    return out;
  },
};

const AGGREGATORS = { joblinks, googlejobs, remotive, remoteok, jobicy, himalayas, themuse, arbeitnow, weworkremotely, workingnomads, hackernews, usajobs, adzuna, jooble, jsearch, careerjet, findwork };

async function isConfigured(src) {
  for (const k of src.keys || []) if (!(await settings.get(k))) return false;
  if (src.keysAny && src.keysAny.length) {
    for (const k of src.keysAny) if (await settings.get(k)) return true;
    return false;
  }
  return true;
}

module.exports = { AGGREGATORS, isConfigured, parseHnComment, rssItems, parseResultTitle, maxJobs: config.maxJobsPerSource };
