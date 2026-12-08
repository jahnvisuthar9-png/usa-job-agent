# JobScout USA — AI-powered USA Job Discovery Agent

A full-stack web app that discovers US jobs every day from **employers' own career pages** and from
**job boards**, deduplicates them, verifies the links still work, ranks each job against each user's
search profiles with explainable AI scoring, sends alerts, and tracks applications. Everything runs
in the browser — no install for users.

## Features

| Area | What it does |
|---|---|
| Multi-source discovery | Company ATS boards (Greenhouse, Lever, Ashby, SmartRecruiters, Workable) + Remotive, Remote OK, Jobicy, Himalayas, The Muse, Arbeitnow (free, no key) + USAJOBS, Adzuna, Jooble (free keys, optional). |
| Career-page discovery | Enter a company name / website / careers URL → crawls the careers page for embedded ATS boards, falls back to probing ATS APIs, then adds the company to the daily scan. |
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
npm test                     # 41 unit + integration tests against a real Postgres, outbound HTTP mocked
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
