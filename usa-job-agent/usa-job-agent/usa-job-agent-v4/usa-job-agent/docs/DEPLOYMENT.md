# Deployment guide

## 1. Free deployment on Render (recommended start)

What you get for $0: a public HTTPS web service, a PostgreSQL database and daily automation.

1. Push this repository to GitHub.
2. In Render: **New → Blueprint**, select the repo. `render.yaml` creates:
   - `usa-job-agent` web service (Node 22, free plan, health check `/healthz`)
   - `usa-job-agent-db` PostgreSQL (free plan)
   - generated `JWT_SECRET` and `CRON_SECRET`
   Or create them manually: a Postgres instance, then a Node web service with
   build `npm ci --omit=dev`, start `npm start` and env vars `DATABASE_URL` (internal URL),
   `JWT_SECRET`, `CRON_SECRET`, `NODE_ENV=production`.
3. Open the service URL and **create the first account — it becomes the admin**
   (or set `ADMIN_EMAIL` first).
4. Daily automation (free tier sleeps after 15 idle minutes, so use an external trigger):
   - In GitHub → Settings → Secrets → Actions add `APP_URL` (your Render URL) and `CRON_SECRET`
     (copy from Render → Environment).
   - `.github/workflows/daily.yml` runs at 11:07 UTC, wakes the app and calls
     `POST /api/cron/daily?wait=1`, which runs: discovery → link verification → matching → alerts → cleanup.
   - Alternative: any cron service (e.g. cron-job.org) calling
     `https://APP_URL/api/cron/daily?wait=1` with header `Authorization: Bearer <CRON_SECRET>`.

### Free-tier limits to know
- Free web services sleep when idle; the first request after sleeping takes ~30–60 s.
- Render free Postgres expires 30 days after creation unless upgraded (Render emails you first).
  Upgrade to `basic-256mb` (~$6/mo) for permanent data, or point `DATABASE_URL` at another
  free Postgres (Neon, Supabase) with `DATABASE_SSL=true`.

## 2. Optional integrations (Admin → API configuration)

| Integration | Cost | Purpose |
|---|---|---|
| USAJOBS (`USAJOBS_API_KEY`, `USAJOBS_USER_AGENT`=your email) | Free | Federal government jobs |
| Adzuna (`ADZUNA_APP_ID`, `ADZUNA_APP_KEY`) | Free tier | Broad US job board coverage |
| Jooble (`JOOBLE_API_KEY`) | Free | Additional US aggregator |
| SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`) | Free tiers (Brevo, Resend, Gmail app password) | Email alerts |
| OpenAI (`OPENAI_API_KEY`) or Anthropic (`ANTHROPIC_API_KEY`) | Paid, per use | AI re-ranking + summaries of top 15 new matches per profile per run |

Keys saved in the admin UI are AES-256-GCM encrypted in the database (key derived from
`SETTINGS_KEY` or `JWT_SECRET`) and override environment variables. **If you rotate `JWT_SECRET`,
re-enter saved keys** (or set a separate, stable `SETTINGS_KEY`).

## 3. Scaling up (paid)
- Upgrade the web service to Starter to avoid sleeping; the in-process scheduler (`DAILY_CRON`)
  then runs on its own.
- Run a dedicated worker: create a Render Background Worker with start command `npm run worker`
  and set `RUN_WORKER=false` on the web service. Multiple workers are safe (SKIP LOCKED queue).
- Or use a Render Cron Job with command `npm run run-daily`.

## 4. Operations
- Health: `GET /healthz` (checks DB).
- Logs: structured request lines with request ids; errors are logged with stack traces server-side
  and returned to users as friendly messages with the request id.
- Admin → Tasks & logs shows every background run with results/errors; Admin → Sources shows
  per-source success, counts and last error; invalid company boards are flagged automatically.
- Migrations run automatically at start (`npm run migrate` to run them alone).

## 5. Environment variables
See `.env.example` for the full list with comments.
