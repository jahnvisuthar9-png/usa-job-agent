'use strict';
// Test harness: isolated Postgres database + mocked outbound HTTP.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/usa_jobs_test';
process.env.JWT_SECRET = 'test-secret-for-jwt-signing-0123456789';
process.env.CRON_SECRET = 'cron-test-secret';
process.env.RUN_WORKER = 'false';
process.env.RUN_SCHEDULER = 'false';

const db = require('../src/db');
const { http } = require('../src/services/http');
const settings = require('../src/services/settings');

async function resetDb() {
  await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  settings.clearCache();
  await db.migrate();
}

function jsonRes(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
function htmlRes(body, status = 200) {
  return new Response(body, { status, headers: { 'content-type': 'text/html' } });
}

const recent = new Date(Date.now() - 2 * 86400000).toISOString();

// Mock routes: [predicate substring or regex, handler]
const routes = [];
function mockHttp(table) {
  routes.length = 0;
  routes.push(...table);
  http.impl = async (url, opts = {}) => {
    for (const [match, handler] of routes) {
      if (typeof match === 'string' ? url.includes(match) : match.test(url)) return handler(url, opts);
    }
    return new Response('not found', { status: 404 });
  };
}

const fixtures = {
  greenhouseBoard: { name: 'Acme Corp' },
  greenhouseJobs: {
    jobs: [
      { id: 1, title: 'Senior Software Engineer, Payments', absolute_url: 'https://boards.greenhouse.io/acme/jobs/1', location: { name: 'San Francisco, CA' }, updated_at: recent,
        content: '&lt;p&gt;Build payment systems in Python and Go on AWS. Salary $180,000 - $220,000.&lt;/p&gt;' },
      { id: 2, title: 'Data Scientist', absolute_url: 'https://boards.greenhouse.io/acme/jobs/2', location: { name: 'Remote - US' }, updated_at: recent, content: '&lt;p&gt;SQL, Python, ML&lt;/p&gt;' },
      { id: 3, title: 'Software Engineer', absolute_url: 'https://boards.greenhouse.io/acme/jobs/3', location: { name: 'London, United Kingdom' }, updated_at: recent, content: 'UK role' },
      { id: 4, title: 'Engineering Manager', absolute_url: 'https://boards.greenhouse.io/acme/jobs/4', location: { name: 'New York, NY' }, updated_at: recent, content: 'Lead a team' },
    ],
  },
  leverJobs: [
    { id: 'abc', text: 'Backend Engineer', hostedUrl: 'https://jobs.lever.co/beta/abc', applyUrl: 'https://jobs.lever.co/beta/abc/apply',
      categories: { location: 'Austin, TX', commitment: 'Full-time' }, createdAt: Date.now() - 86400000, descriptionPlain: 'Node.js, PostgreSQL, Kubernetes', salaryRange: { min: 150000, max: 190000 } },
    { id: 'def', text: 'Account Executive', hostedUrl: 'https://jobs.lever.co/beta/def', categories: { location: 'Toronto, Canada' }, createdAt: Date.now(), descriptionPlain: 'Sales' },
  ],
  remotive: {
    jobs: [
      // Same job as Acme #2 -> must dedupe with greenhouse version
      { id: 900, url: 'https://remotive.com/remote-jobs/data/data-scientist-900', title: 'Data Scientist', company_name: 'Acme Corp', candidate_required_location: 'USA',
        publication_date: recent, job_type: 'full_time', salary: '$140k - $170k', description: '<p>Longer description from remotive: SQL, Python, ML, statistics, experimentation and dashboards.</p>' },
      { id: 901, url: 'https://remotive.com/remote-jobs/dev/frontend-901', title: 'Frontend Engineer (React)', company_name: 'Gamma', candidate_required_location: 'Europe only',
        publication_date: recent, description: 'React' },
      { id: 902, url: 'https://remotive.com/remote-jobs/dev/python-dev-902', title: 'Python Developer', company_name: 'Delta', candidate_required_location: 'Worldwide',
        publication_date: recent, description: 'Python Django' },
    ],
  },
};

function standardMocks(extra = []) {
  mockHttp([
    ...extra,
    ['boards-api.greenhouse.io/v1/boards/acme/jobs', () => jsonRes(fixtures.greenhouseJobs)],
    ['boards-api.greenhouse.io/v1/boards/acme', () => jsonRes(fixtures.greenhouseBoard)],
    ['api.lever.co/v0/postings/beta', () => jsonRes(fixtures.leverJobs)],
    ['remotive.com/api', () => jsonRes(fixtures.remotive)],
    // all other free aggregators: return empty sets
    ['remoteok.com/api', () => jsonRes([{ legal: 'x' }])],
    ['jobicy.com', () => jsonRes({ jobs: [] })],
    ['himalayas.app', () => jsonRes({ jobs: [] })],
    ['themuse.com', () => jsonRes({ results: [], page_count: 1 })],
    ['arbeitnow.com', () => jsonRes({ data: [], links: {} })],
    // job pages for link verification
    ['boards.greenhouse.io/acme/jobs', () => htmlRes('<h1>Apply</h1>')],
    ['jobs.lever.co/beta', () => htmlRes('<h1>Apply</h1>')],
    ['remotive.com/remote-jobs/dev/python-dev-902', () => htmlRes('<p>This job is no longer available</p>')],
    ['remotive.com/remote-jobs', () => htmlRes('<h1>Job</h1>')],
  ]);
}

module.exports = { db, resetDb, mockHttp, standardMocks, jsonRes, htmlRes, fixtures };
