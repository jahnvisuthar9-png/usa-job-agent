# JobScout USA — AI-powered USA Job Discovery Agent

A full-stack web app that discovers US jobs every day from **employers' own career pages** and from
**job boards**, deduplicates them, verifies the links still work, ranks each job against each user's
search profiles with explainable AI scoring, sends alerts, and tracks applications. Everything runs
in the browser — no install for users.

## Features

| Area | What it does |
|---|---|
| Multi-source discovery | ~380 seeded US employers on their official career sites: Workday (Fortune 500 enterprises), Greenhouse, Lever, Ashby, SmartRecruiters, Workable, Recruitee, Breezy, BambooHR, plus any career page that publishes schema.org JobPosting data. Free job boards: Remotive, Remote OK, Jobicy, Himalayas, We Work Remotely, Working Nomads, Hacker News "Who is hiring", The Muse, Arbeitnow. Optional free/low-cost keys: USAJOBS, Adzuna, Jooble, Careerjet, Findwork, JSearch and SerpApi Google for Jobs (which carry LinkedIn / Indeed / Glassdoor listings). |
| Job-portal links | With a Brave Search or SerpApi key, the daily run searches for each profile's job titles on LinkedIn, Indeed, Glassdoor and ZipRecruiter and stores the job links (title, company, location from the search result) alongside everything else. The portals themselves are not crawled. |
| Other job sites | Every search, report and job has one-click links that open the same search on LinkedIn, Indeed, Google Jobs, Glassdoor, ZipRecruiter, Dice, Monster, SimplyHired, CareerBuilder, Built In, Wellfound and USAJOBS (no scraping of those sites). |
| Career-page discovery | Enter a company name / website / careers URL → crawls the careers page for embedded job boards (incl. Workday) or schema.org postings, falls back to probing ATS APIs. ~100 large employers are queued for automatic discovery (40 per daily run). |
| Market report | Live and daily reports of all active US jobs, or any search (e.g. "AI engineer"): counts by niche, state, city, company, industry, seniority, salary band, workplace, employment type, source, top titles, top skills, 30-day trend; Excel (multi-sheet) and CSV export; daily snapshots with day-over-day change. |
| USA filtering | Location parser for 50 states + DC/PR, big cities and "Remote – US" variants; non-US jobs are dropped. |
| Deduplication | Same company + normalized title + state/remote bucket = one job; sources are merged and the employer's official link is preferred. |
| Verified links | Employer ATS links are verified at fetch time; other links are re-checked (HTTP + "job closed" page detection) every 3 days; closed jobs are hidden; jobs that vanish from an employer board are deactivated. |
| AI matching | Free explainable scorer (title similarity, skills/keyword coverage, résumé cosine similarity, location/remote, seniority, salary, recency, exclusions). Optional OpenAI or Anthropic re-ranking adds an AI score + one-line summary for top matches. |
| Dashboard & filters | Match score, keywords (Postgres full-text), state, workplace, posted-within, experience, salary, min score, company, source, tracking status, verified-only, hidden jobs; sort and paging. |
| Exports | CSV and real Excel (.xlsx with hyperlinks, filters, frozen header) for jobs (with scores) and applications. |
| Profiles | Up to 10 private search profiles per user, each with its own matches and alert settings. |
| Alerts | After each daily run: in-app notifications + optional email (SMTP) for new matches above each profile's threshold. |
| Application tracker | Kanban (saved → applied → interviewing → offer / rejected / withdrawn), dates, contact, notes, response rate. |
| Accounts & security | Registration/login (bcrypt, httpOnly JWT cookie, session revocation), CSRF header check, rate limits, CSP/helmet, SSRF guard, encrypted API keys, per-user data isolation. |
| Admin | Stats & charts, run any pipeline step, enable/disable sources, API key configuration (encrypted), company board management, user management, task log and audit log. |
| Automation | Postgres-backed task queue with retries; in-process worker + scheduler; `/api/cron/:job` endpoint for external schedulers (GitHub Actions workflow included). |

## Tech stack

Node.js 22 · Express 5 · PostgreSQL 16 (full-text search, `FOR UPDATE SKIP LOCKED` queue) ·
vanilla-JS single-page app (no build step) · ExcelJS · Nodemailer · node-cron.

## Run locally

```bash
createdb usa_jobs
cp .env.example .env        # edit DATABASE_URL, JWT_SECRET, CRON_SECRET
npm install
npm start                    # http://localhost:3000 – the first account you create is the admin
```

The first start runs migrations, seeds ~55 well-known US employers' job boards and queues an initial
discovery run (takes a few minutes).

## Tests

```bash
createdb usa_jobs_test
npm test                     # 53 unit + integration tests against a real Postgres, outbound HTTP mocked
```

## Deploying

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — free on Render (web service + Postgres) with a free
GitHub Actions daily trigger, and how to upgrade to paid plans/integrations later.

## Project layout

```
src/
  index.js            web process: HTTP + worker + scheduler
  app.js              Express app (security, routes, SPA)
  routes/             auth, jobs, user (profiles/applications/alerts/companies), admin, cron
  services/           ingest, matching, llm, discovery, verify, alerts, export, tasks, settings
  sources/            ats.js (employer boards), aggregators.js (job boards & APIs)
  migrations/         SQL schema
public/               single-page app (index.html, styles.css, js/)
tests/                node:test suites
```
