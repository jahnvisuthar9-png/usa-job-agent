'use strict';
// Tests for v2: extra sources, career-page reader, bulk discovery, niches/industries, market report.
const H = require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { createApp } = require('../src/app');
const ingest = require('../src/services/ingest');
const tasks = require('../src/services/tasks');
const { ATS, extractJobPostings, workdayPosted } = require('../src/sources/ats');
const { parseHnComment, rssItems } = require('../src/sources/aggregators');
const discovery = require('../src/services/discovery');
const { backfillClassification } = require('../src/bootstrap');
const { db } = H;

let server; let base; let cookie = '';
async function call(method, path, body) {
  const res = await fetch(base + path, {
    method, headers: { 'x-requested-with': 'fetch', 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const type = res.headers.get('content-type') || '';
  return { status: res.status, headers: res.headers, data: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}

const now = new Date().toISOString();
const workdayPostings = (offset) => {
  const all = [
    { title: 'Senior AI Engineer, LLM Platform', externalPath: '/job/US-CA-Santa-Clara/Senior-AI-Engineer_JR1', locationsText: 'US, CA, Santa Clara', postedOn: 'Posted Today', bulletFields: ['JR1'] },
    { title: 'Machine Learning Engineer', externalPath: '/job/US-WA-Redmond/MLE_JR2', locationsText: 'Redmond, WA', postedOn: 'Posted 3 Days Ago', bulletFields: ['JR2'] },
    { title: 'Registered Nurse', externalPath: '/job/US-TX-Austin/RN_JR3', locationsText: '2 Locations', postedOn: 'Posted Yesterday', bulletFields: ['JR3'] },
  ];
  return all.slice(offset, offset + 20);
};

const HTML_WITH_JSONLD = `<html><head><script type="application/ld+json">${JSON.stringify({
  '@context': 'https://schema.org', '@type': 'JobPosting', title: 'AI Research Engineer', datePosted: now,
  hiringOrganization: { '@type': 'Organization', name: 'Omega Labs' }, url: 'https://omega.ai/careers/ai-research-engineer',
  jobLocation: { '@type': 'Place', address: { addressLocality: 'New York', addressRegion: 'NY', addressCountry: 'US' } },
  baseSalary: { '@type': 'MonetaryAmount', currency: 'USD', value: { minValue: 200000, maxValue: 260000, unitText: 'YEAR' } },
  description: '<p>Train LLMs with PyTorch and Python.</p>', employmentType: 'FULL_TIME',
})}</script></head><body></body></html>`;

test.before(async () => {
  await H.resetDb();
  await ingest.ensureSourceRows();
  await db.query(`INSERT INTO settings(key, value) VALUES ('seed_version', '999')`);
  await db.query(`INSERT INTO companies(name, ats, ats_token, industry) VALUES
    ('NVIDIA','workday','nvidia|wd5|NVIDIAExternalCareerSite','AI & Data'),
    ('Acme Corp','greenhouse','acme','Fintech & Financial Services'),
    ('Omega Labs','jsonld','https://omega.ai/careers', NULL)`);
  await db.query(`INSERT INTO companies(name, ats, ats_token, status, domain, industry) VALUES ('Zeta Health','discover','zetahealth.com','pending','zetahealth.com','Healthcare & Biotech')`);
  H.standardMocks([
    ['nvidia.wd5.myworkdayjobs.com/wday/cxs/nvidia/NVIDIAExternalCareerSite/jobs', (_u, opts) => {
      const b = JSON.parse(opts.body);
      return H.jsonRes({ total: 3, jobPostings: workdayPostings(b.offset) });
    }],
    ['https://omega.ai/careers', () => H.htmlRes(HTML_WITH_JSONLD)],
    ['https://zetahealth.com/careers', () => H.htmlRes('<a href="https://zetahealth.wd1.myworkdayjobs.com/en-US/ZetaCareers">Jobs</a>')],
    ['zetahealth.wd1.myworkdayjobs.com/wday/cxs/zetahealth/ZetaCareers/jobs', () => H.jsonRes({ total: 1, jobPostings: [
      { title: 'Clinical Data Analyst', externalPath: '/job/Boston-MA/CDA_1', locationsText: 'Boston, MA', postedOn: 'Posted Today' }] })],
    ['weworkremotely.com/remote-jobs.rss', () => new Response(`<rss><channel><item><title><![CDATA[Kappa: Senior Backend Engineer]]></title>
      <region>USA Only</region><link>https://weworkremotely.com/remote-jobs/kappa-backend</link><guid>wwr-1</guid><pubDate>${new Date().toUTCString()}</pubDate>
      <description><![CDATA[<p>Go and Kubernetes. $150,000 - $180,000</p>]]></description></item></channel></rss>`, { status: 200 })],
    ['hn.algolia.com/api/v1/search_by_date', () => H.jsonRes({ hits: [{ title: 'Ask HN: Who is hiring? (December 2026)', objectID: '999' }] })],
    ['hn.algolia.com/api/v1/items/999', () => H.jsonRes({ children: [
      { id: 1001, created_at: now, text: 'Lambda Co | Senior AI Engineer | San Francisco, CA | ONSITE | $180k-$230k<p>We build LLM tooling.' },
      { id: 1002, created_at: now, text: 'just a comment without pipes' }] })],
    ['workingnomads.com', () => H.jsonRes([{ url: 'https://www.workingnomads.com/job/go/1/', title: 'Data Engineer', company_name: 'Sigma', location: 'USA', pub_date: now, description: 'Spark Airflow', tags: 'spark' }])],
  ]);
  const app = createApp();
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(async () => { server.close(); await db.close(); });

test('Workday adapter paginates, keeps US jobs, builds employer links', async () => {
  const jobs = await ATS.workday.fetchCompany('nvidia|wd5|NVIDIAExternalCareerSite', 'NVIDIA');
  assert.equal(jobs.length, 3);
  assert.equal(jobs[0].url, 'https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/US-CA-Santa-Clara/Senior-AI-Engineer_JR1');
  assert.equal(jobs[2].location, 'United States', '"2 Locations" with US facet → United States');
  assert.ok(workdayPosted('Posted 3 Days Ago') < workdayPosted('Posted Today'));
  await assert.rejects(() => ATS.workday.fetchCompany('bad-token'), /Invalid Workday token/);
});

test('schema.org JobPosting reader extracts salary, location, org', async () => {
  const posts = extractJobPostings(HTML_WITH_JSONLD, 'https://omega.ai/careers');
  assert.equal(posts.length, 1);
  const jobs = await ATS.jsonld.fetchCompany('https://omega.ai/careers', 'Omega');
  assert.equal(jobs[0].company, 'Omega Labs');
  assert.equal(jobs[0].salary_min, 200000);
  assert.match(jobs[0].location, /New York, NY/);
  await assert.rejects(() => ATS.jsonld.fetchCompany('http://127.0.0.1/admin'), /Blocked/);
});

test('HN "Who is hiring" and RSS parsers', () => {
  const j = parseHnComment({ id: 5, created_at: now, text: 'Acme | Staff Software Engineer | Remote (US) | $200k-$250k' });
  assert.equal(j.company, 'Acme');
  assert.equal(j.title, 'Staff Software Engineer');
  assert.match(j.location, /Remote/);
  assert.equal(j.salary_min, 200000);
  assert.equal(parseHnComment({ id: 6, text: 'no pipes here' }), null);
  const items = rssItems('<rss><item><title><![CDATA[X: Y]]></title><link>https://a.b/c</link></item></rss>');
  assert.equal(items[0].title, 'X: Y');
});

test('ingest covers Workday, career pages, WWR, HN, Working Nomads with niches and industries', async () => {
  const st = await ingest.runIngest();
  assert.equal(st.sources.weworkremotely.kept, 1);
  assert.equal(st.sources.hackernews.kept, 1);
  assert.equal(st.sources.workingnomads.kept, 1);
  assert.ok(st.companies.ok >= 3);
  const rows = await db.many('SELECT title, company, category, industry, sources, state FROM jobs');
  const by = Object.fromEntries(rows.map((r) => [r.title + '|' + r.company, r]));
  assert.equal(by['Senior AI Engineer, LLM Platform|NVIDIA'].category, 'AI / Machine Learning');
  assert.equal(by['Senior AI Engineer, LLM Platform|NVIDIA'].industry, 'AI & Data');
  assert.equal(by['Senior AI Engineer, LLM Platform|NVIDIA'].state, 'CA');
  assert.equal(by['Registered Nurse|NVIDIA'].category, 'Healthcare & Medical');
  assert.equal(by['AI Research Engineer|Omega Labs'].category, 'AI / Machine Learning');
  assert.equal(by['Senior Backend Engineer|Kappa'].category, 'Software Engineering');
  assert.equal(by['Senior AI Engineer|Lambda Co'].sources[0], 'hackernews');
  assert.equal(by['Senior Software Engineer, Payments|Acme Corp'].industry, 'Fintech & Financial Services');
});

test('bulk career-page discovery finds a Workday site for a queued company', async () => {
  const r = await discovery.discoverPending({ limit: 10 });
  assert.equal(r.found, 1);
  const c = await db.one(`SELECT * FROM companies WHERE name='Zeta Health'`);
  assert.equal(c.ats, 'workday');
  assert.equal(c.ats_token, 'zetahealth|wd1|ZetaCareers');
  assert.equal(c.industry, 'Healthcare & Biotech');
  await ingest.runIngest({ sources: ['companies'], companyIds: [c.id] });
  const j = await db.one(`SELECT category, industry FROM jobs WHERE title='Clinical Data Analyst'`);
  assert.equal(j.category, 'Data Science & Analytics');
  assert.equal(j.industry, 'Healthcare & Biotech');
});

test('classification backfill fills older rows', async () => {
  await db.query('UPDATE jobs SET category=NULL, industry=NULL');
  const n = await backfillClassification();
  assert.ok(n >= 8);
  assert.equal((await db.one('SELECT count(*)::int AS n FROM jobs WHERE category IS NULL')).n, 0);
});

test('market report: all jobs and "AI engineer" segmented by niche, state, company, industry', async () => {
  await call('POST', '/api/auth/register', { email: 'r@x.com', password: 'secret123' });
  const all = await call('GET', '/api/reports/market');
  assert.equal(all.status, 200);
  const r = all.data;
  assert.ok(r.totals.total >= 9);
  for (const k of ['byCategory', 'byState', 'byCity', 'byCompany', 'byIndustry', 'byWorkplace', 'byExperience', 'bySalary', 'bySource', 'daily', 'topTitles', 'skills']) {
    assert.ok(Array.isArray(r[k]), k);
  }
  assert.ok(r.byCategory.some((c) => c.key === 'AI / Machine Learning'));
  assert.ok(r.byState.some((s) => s.key === 'CA' && s.name === 'California'));
  assert.ok(r.skills.some((s) => s.key === 'Python'));
  const sumCat = r.byCategory.reduce((a, b) => a + b.n, 0);
  assert.equal(sumCat, r.totals.total, 'niche counts add up to total');

  const ai = (await call('GET', '/api/reports/market?q=' + encodeURIComponent('AI engineer'))).data;
  assert.ok(ai.totals.total >= 3 && ai.totals.total < r.totals.total);
  assert.ok(ai.byState.find((s) => s.key === 'CA').n >= 2);
  assert.ok(ai.byCompany.some((c) => c.key === 'NVIDIA'));
  const ca = (await call('GET', '/api/reports/market?state=CA&category=' + encodeURIComponent('AI / Machine Learning'))).data;
  assert.ok(ca.byState.every((s) => s.key === 'CA'));
  assert.equal((await call('GET', '/api/reports/market?posted_within=9999')).status, 400);
  // dashboard filters by niche/industry
  const list = await call('GET', '/api/jobs?category=' + encodeURIComponent('Healthcare & Medical'));
  assert.ok(list.data.jobs.every((j) => j.category === 'Healthcare & Medical'));
  const facets = await call('GET', '/api/jobs/facets');
  assert.ok(facets.data.categories.length && facets.data.industries.length);
});

test('market report exports a multi-sheet Excel workbook and CSV', async () => {
  const x = await call('GET', '/api/reports/market/export?format=xlsx&q=engineer');
  assert.match(x.headers.get('content-type'), /spreadsheetml/);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(x.data);
  const names = wb.worksheets.map((w) => w.name);
  for (const s of ['Summary', 'By niche', 'By state', 'By company', 'By industry', 'Top skills']) assert.ok(names.includes(s), s);
  const csv = await call('GET', '/api/reports/market/export?format=csv');
  assert.ok(csv.data.toString().includes('By niche'));
});

test('daily pipeline saves a report snapshot, notifies users once per day', async () => {
  const out = await tasks.runDailyPipeline({});
  assert.ok(out.report.total >= 9, JSON.stringify(out.report));
  const list = await call('GET', '/api/reports/daily');
  assert.equal(list.data.reports.length, 1);
  const day = list.data.reports[0].day;
  const snap = await call('GET', `/api/reports/daily/${day}`);
  assert.ok(snap.data.byCategory.length && snap.data.totals.total >= 9);
  const xl = await call('GET', `/api/reports/daily/${day}/export?format=xlsx`);
  assert.equal(xl.status, 200);
  await tasks.runDailyPipeline({});
  const n = await call('GET', '/api/notifications');
  assert.equal(n.data.notifications.filter((x) => x.type === 'daily_report').length, 1);
  assert.equal((await call('GET', '/api/reports/daily/2001-01-01')).status, 404);
});

test('users can add Workday and career-page companies', async () => {
  const bad = await call('POST', '/api/companies', { name: 'X', ats: 'workday', token: 'not-valid' });
  assert.equal(bad.status, 400);
  const ok = await call('POST', '/api/companies', { name: 'Omega Labs', ats: 'jsonld', token: 'https://omega.ai/careers' });
  assert.equal(ok.status, 201);
  const blocked = await call('POST', '/api/companies', { name: 'X', ats: 'jsonld', token: 'http://10.0.0.1/careers' });
  assert.equal(blocked.status, 400);
});

test('Google for Jobs (SerpApi) source works once a key is set', async () => {
  const settings = require('../src/services/settings');
  await settings.setMany({ SERPAPI_KEY: 'test-key-123' });
  H.standardMocks([['serpapi.com/search.json', (url) => {
    assert.ok(url.includes('engine=google_jobs') && url.includes('api_key=test-key-123'));
    return H.jsonRes({ jobs_results: [{ title: 'AI Engineer', company_name: 'Rho', location: 'Austin, TX', via: 'LinkedIn', job_id: 'g1',
      description: 'Python LLM', detected_extensions: { posted_at: '2 days ago', schedule_type: 'Full-time', salary: '$150K–$190K a year' },
      apply_options: [{ title: 'LinkedIn', link: 'https://www.linkedin.com/jobs/view/123' }] }] });
  }]]);
  const st = await ingest.runIngest({ sources: ['googlejobs'] });
  assert.equal(st.sources.googlejobs.kept, 1);
  const j = await db.one(`SELECT * FROM jobs WHERE company='Rho'`);
  assert.equal(j.state, 'TX');
  assert.equal(j.url, 'https://www.linkedin.com/jobs/view/123');
  assert.equal(j.salary_min, 150000);
  assert.equal(j.category, 'AI / Machine Learning');
});

test('job links from LinkedIn/Indeed/Glassdoor via Brave Search (US only, no portal crawling)', async () => {
  const settings = require('../src/services/settings');
  await settings.setMany({ BRAVE_API_KEY: 'brave-test', JOBLINKS_MAX_QUERIES: '4' });
  const seenQueries = [];
  H.standardMocks([['api.search.brave.com', (url, opts) => {
    assert.equal(opts.headers['X-Subscription-Token'], 'brave-test');
    const q = decodeURIComponent(new URL(url).searchParams.get('q'));
    seenQueries.push(q);
    if (q.includes('linkedin.com')) return H.jsonRes({ web: { results: [
      { title: 'Omicron hiring Senior AI Engineer in Seattle, WA | LinkedIn', url: 'https://www.linkedin.com/jobs/view/senior-ai-engineer-at-omicron-4001', description: 'Build LLM apps. $170,000 - $210,000' },
      { title: 'Pi hiring AI Engineer in London, England, United Kingdom | LinkedIn', url: 'https://www.linkedin.com/jobs/view/ai-engineer-at-pi-4002', description: 'UK' },
      { title: 'Some blog about AI jobs', url: 'https://example.com/blog', description: 'not a job' }] } });
    if (q.includes('indeed.com')) return H.jsonRes({ web: { results: [
      { title: 'AI Engineer - Sigma Labs - Remote - Indeed.com', url: 'https://www.indeed.com/viewjob?jk=abc123', description: 'Remote US' }] } });
    return H.jsonRes({ web: { results: [] } });
  }]]);
  const st = await ingest.runIngest({ sources: ['joblinks'] });
  assert.equal(st.sources.joblinks.kept, 2, JSON.stringify(st.sources.joblinks));
  assert.ok(seenQueries.every((q) => q.startsWith('site:')));
  assert.ok(seenQueries.length <= 4);
  const li = await db.one(`SELECT * FROM jobs WHERE company='Omicron'`);
  assert.equal(li.url, 'https://www.linkedin.com/jobs/view/senior-ai-engineer-at-omicron-4001');
  assert.equal(li.state, 'WA');
  assert.deepEqual(li.sources, ['linkedin-link']);
  assert.equal(li.salary_min, 170000);
  assert.equal(await db.one(`SELECT 1 FROM jobs WHERE company='Pi'`), null, 'non-US LinkedIn job dropped');
  const ind = await db.one(`SELECT * FROM jobs WHERE company='Sigma Labs'`);
  assert.ok(ind.is_remote);
  // portal links are not re-crawled by the link checker
  const verify = require('../src/services/verify');
  await db.query('UPDATE jobs SET link_checked_at=NULL');
  const before = seenQueries.length;
  const r = await verify.verifyLinks({ limit: 500 });
  const portal = await db.one(`SELECT link_checked_at FROM jobs WHERE company='Omicron'`);
  assert.equal(portal.link_checked_at, null);
  assert.ok(r.checked >= 1 && seenQueries.length === before);
});
