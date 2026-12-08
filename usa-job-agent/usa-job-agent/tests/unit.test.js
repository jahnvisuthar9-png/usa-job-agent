'use strict';
require('./helpers');
const test = require('node:test');
const assert = require('node:assert/strict');
const N = require('../src/services/normalize');
const { scoreJob, searchQuery } = require('../src/services/matching');
const { extractAtsRefs, isPublicHttpUrl, slugCandidates } = require('../src/services/discovery');
const { csvCell, toCsv } = require('../src/services/export');
const { normalizeJob, mergeJobs, safeDate } = require('../src/services/ingest');
const llm = require('../src/services/llm');
const settings = require('../src/services/settings');
const { db } = require('./helpers');

test.after(() => db.close());

test('classifyLocation detects US states, cities, remote and non-US', () => {
  assert.deepEqual(N.classifyLocation('San Francisco, CA'), { isUS: true, state: 'CA', isRemote: false });
  assert.equal(N.classifyLocation('Remote - US').isUS, true);
  assert.equal(N.classifyLocation('Remote - US').isRemote, true);
  assert.equal(N.classifyLocation('New York City').state, 'NY');
  assert.equal(N.classifyLocation('Washington, DC').state, 'DC');
  assert.equal(N.classifyLocation('Seattle, Washington').state, 'WA');
  assert.equal(N.classifyLocation('Toronto, Canada').isUS, false);
  assert.equal(N.classifyLocation('London, United Kingdom').isUS, false);
  assert.equal(N.classifyLocation('Remote').isUS, null);
  assert.equal(N.classifyLocation('Remote - US or Canada').isUS, true);
  assert.equal(N.classifyLocation('Indianapolis, IN').state, 'IN');
});

test('parseSalary handles common formats and rejects nonsense', () => {
  assert.deepEqual(N.parseSalary('Pay: $120,000 - $150,000 per year'), { min: 120000, max: 150000 });
  assert.deepEqual(N.parseSalary('$140k–$170k'), { min: 140000, max: 170000 });
  assert.deepEqual(N.parseSalary('no salary here'), { min: null, max: null });
  assert.deepEqual(N.parseSalary('$20 - $25 per hour'), { min: null, max: null });
});

test('dedupeKey merges same job across sources, separates different locations', () => {
  const a = N.dedupeKey({ company: 'Acme Corp', title: 'Sr. Software Engineer', location: 'San Francisco, CA' });
  const b = N.dedupeKey({ company: 'ACME Corp.', title: 'Senior Software Engineer', location: 'SF, California' });
  const c = N.dedupeKey({ company: 'Acme', title: 'Senior Software Engineer', location: 'Austin, TX' });
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('canonicalUrl strips tracking params and fragments', () => {
  assert.equal(N.canonicalUrl('https://x.com/jobs/1?utm_source=a&gh_src=b&id=3#top'), 'https://x.com/jobs/1?id=3');
});

test('inferExperience and inferWorkplace', () => {
  assert.equal(N.inferExperience('Staff Engineer'), 'lead');
  assert.equal(N.inferExperience('Senior Data Analyst'), 'senior');
  assert.equal(N.inferExperience('Software Engineering Intern'), 'internship');
  assert.equal(N.inferWorkplace('Remote - US'), 'remote');
  assert.equal(N.inferWorkplace('Austin, TX', 'This is a hybrid role'), 'hybrid');
});

test('normalizeJob filters non-US and keeps US-eligible remote', () => {
  assert.equal(normalizeJob({ source: 'x', title: 't', company: 'c', url: 'https://a.com/1', location: 'Berlin, Germany' }), null);
  const r = normalizeJob({ source: 'remotive', title: 't', company: 'c', url: 'https://a.com/2', location: 'Remote - Worldwide' });
  assert.ok(r && r.is_remote);
  assert.equal(normalizeJob({ source: 'x', title: 't', company: 'c', url: 'not a url', location: 'Austin, TX' }), null);
  const usOnly = normalizeJob({ source: 'usajobs', title: 't', company: 'c', url: 'https://usajobs.gov/1', location: 'Multiple Locations' });
  assert.ok(usOnly);
});

test('mergeJobs prefers official ATS data and unions sources', () => {
  const ats = normalizeJob({ source: 'greenhouse', title: 'Data Scientist', company: 'Acme', url: 'https://boards.greenhouse.io/acme/jobs/2', location: 'Remote - US', description: 'short' }, 7);
  const agg = normalizeJob({ source: 'remotive', title: 'Data Scientist', company: 'Acme', url: 'https://remotive.com/x', location: 'Remote - USA', description: 'a much longer description text', salary_min: 1e5, salary_max: 1.2e5 });
  const merged = mergeJobs([agg, ats]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].url, 'https://boards.greenhouse.io/acme/jobs/2');
  assert.deepEqual(merged[0].sources.sort(), ['greenhouse', 'remotive']);
  assert.equal(merged[0].salary_min, 100000);
  assert.equal(merged[0].description, 'a much longer description text');
});

test('safeDate parses seconds, ms and ISO; rejects garbage and future', () => {
  assert.ok(safeDate(1700000000).startsWith('2023'));
  assert.ok(safeDate(1700000000000).startsWith('2023'));
  assert.ok(safeDate('2024-05-01T00:00:00Z').startsWith('2024-05-01'));
  assert.equal(safeDate('nope'), null);
  assert.equal(safeDate(Date.now() + 10 * 86400000), null);
});

const profile = {
  titles: ['Software Engineer'], skills: ['Python', 'Go', 'AWS'], keywords: ['payments'], exclude_keywords: ['manager'],
  locations: ['California'], remote_pref: 'any', experience_level: 'senior', min_salary: 150000, employment_types: [], resume_text: '',
};

test('scoreJob ranks strong matches high and explains why', () => {
  const r = scoreJob(profile, { title: 'Senior Software Engineer, Payments', company: 'Acme', location: 'San Francisco, CA', state: 'CA',
    description: 'Python Go AWS payments', is_remote: false, workplace: 'onsite', experience_level: 'senior', salary_min: 180000, salary_max: 220000, posted_at: new Date().toISOString() });
  assert.ok(r.score >= 85, `score ${r.score}`);
  assert.ok(r.reasons.some((x) => x.includes('Title matches')));
  assert.ok(r.reasons.some((x) => x.includes('Python')));
});

test('scoreJob applies exclusions, location and remote filters', () => {
  assert.equal(scoreJob(profile, { title: 'Engineering Manager', location: 'San Francisco, CA', state: 'CA' }).excluded, 'manager');
  assert.equal(scoreJob(profile, { title: 'Software Engineer', location: 'Austin, TX', state: 'TX', is_remote: false }).excluded, 'location');
  const remoteOk = scoreJob(profile, { title: 'Software Engineer', location: 'Remote - US', is_remote: true, workplace: 'remote' });
  assert.ok(!remoteOk.excluded);
  assert.equal(scoreJob({ ...profile, remote_pref: 'remote' }, { title: 'Software Engineer', location: 'San Jose, CA', state: 'CA', is_remote: false }).excluded, 'remote');
  const weak = scoreJob(profile, { title: 'Pastry Chef', location: 'Los Angeles, CA', state: 'CA', description: 'baking' });
  assert.ok(weak.score < 45, `weak ${weak.score}`);
});

test('searchQuery builds an OR query for websearch_to_tsquery', () => {
  assert.equal(searchQuery({ titles: ['Data Scientist'], skills: ['sql'], keywords: [] }), '"Data Scientist" OR sql');
  assert.equal(searchQuery({ titles: [], skills: [], keywords: [] }), null);
});

test('extractAtsRefs finds embedded job boards', () => {
  const htmlPage = `<script src="https://boards.greenhouse.io/embed/job_board/js?for=acme"></script>
    <a href="https://jobs.lever.co/beta-co/123">x</a><a href="https://jobs.ashbyhq.com/gamma">y</a>`;
  const refs = extractAtsRefs(htmlPage);
  assert.deepEqual(refs.map((r) => `${r.ats}:${r.token}`), ['greenhouse:acme', 'lever:beta-co', 'ashby:gamma']);
  assert.deepEqual(slugCandidates('Acme Labs, Inc.', 'acmelabs.io'), ['acmelabs', 'acme-labs']);
});

test('isPublicHttpUrl blocks private/internal targets (SSRF guard)', () => {
  assert.equal(isPublicHttpUrl('https://example.com/careers'), true);
  for (const u of ['http://localhost:3000', 'http://127.0.0.1', 'http://10.0.0.5', 'http://192.168.1.1', 'http://169.254.169.254/latest', 'file:///etc/passwd', 'http://intranet', 'http://172.16.0.1']) {
    assert.equal(isPublicHttpUrl(u), false, u);
  }
});

test('CSV export escapes and neutralizes formula injection', () => {
  assert.equal(csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(csvCell('a,b'), '"a,b"');
  const csv = toCsv([{ header: 'T', get: (r) => r.t }], [{ t: 'x' }]);
  assert.ok(csv.startsWith('﻿T\r\nx'));
});

test('LLM response parser is robust', () => {
  assert.deepEqual(llm.parse('Here: {"score": 87, "summary": "Great fit"}'), { score: 87, summary: 'Great fit' });
  assert.equal(llm.parse('no json'), null);
  assert.equal(llm.parse('{"score": 140}').score, 100);
});

test('settings encryption round-trips', () => {
  const e = settings.encrypt('sk-secret');
  assert.ok(e.startsWith('enc:') && !e.includes('sk-secret'));
  assert.equal(settings.decrypt(e), 'sk-secret');
});
