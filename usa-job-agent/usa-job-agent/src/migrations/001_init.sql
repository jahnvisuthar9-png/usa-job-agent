-- Core schema for the USA Job Discovery Agent

CREATE TABLE users (
  id            BIGSERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name          TEXT NOT NULL DEFAULT '',
  role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user','admin')),
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  token_version INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ
);

CREATE TABLE profiles (
  id               BIGSERIAL PRIMARY KEY,
  user_id          BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name             TEXT NOT NULL,
  titles           TEXT[] NOT NULL DEFAULT '{}',
  keywords         TEXT[] NOT NULL DEFAULT '{}',
  skills           TEXT[] NOT NULL DEFAULT '{}',
  exclude_keywords TEXT[] NOT NULL DEFAULT '{}',
  locations        TEXT[] NOT NULL DEFAULT '{}',
  remote_pref      TEXT NOT NULL DEFAULT 'any' CHECK (remote_pref IN ('any','remote','onsite','hybrid')),
  experience_level TEXT NOT NULL DEFAULT 'any',
  min_salary       INTEGER,
  employment_types TEXT[] NOT NULL DEFAULT '{}',
  resume_text      TEXT NOT NULL DEFAULT '',
  alert_enabled    BOOLEAN NOT NULL DEFAULT TRUE,
  alert_email      BOOLEAN NOT NULL DEFAULT FALSE,
  alert_min_score  INTEGER NOT NULL DEFAULT 60,
  last_alert_at    TIMESTAMPTZ,
  last_matched_at  TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX profiles_user_idx ON profiles(user_id);

CREATE TABLE companies (
  id              BIGSERIAL PRIMARY KEY,
  name            TEXT NOT NULL,
  domain          TEXT,
  careers_url     TEXT,
  ats             TEXT NOT NULL,       -- greenhouse | lever | ashby | smartrecruiters | workable | unknown
  ats_token       TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','invalid','disabled')),
  last_checked_at TIMESTAMPTZ,
  last_error      TEXT,
  jobs_found      INTEGER NOT NULL DEFAULT 0,
  added_by        BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (ats, ats_token)
);

CREATE TABLE jobs (
  id              BIGSERIAL PRIMARY KEY,
  dedupe_key      TEXT NOT NULL UNIQUE,
  title           TEXT NOT NULL,
  company         TEXT NOT NULL,
  company_id      BIGINT REFERENCES companies(id) ON DELETE SET NULL,
  location        TEXT NOT NULL DEFAULT '',
  state           TEXT,
  is_remote       BOOLEAN NOT NULL DEFAULT FALSE,
  workplace       TEXT NOT NULL DEFAULT 'unknown', -- remote | hybrid | onsite | unknown
  employment_type TEXT,
  experience_level TEXT,
  salary_min      INTEGER,
  salary_max      INTEGER,
  description     TEXT NOT NULL DEFAULT '',
  url             TEXT NOT NULL,
  apply_url       TEXT,
  posted_at       TIMESTAMPTZ,
  first_seen_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  sources         TEXT[] NOT NULL DEFAULT '{}',
  source_refs     JSONB NOT NULL DEFAULT '{}',
  link_status     TEXT NOT NULL DEFAULT 'unverified' CHECK (link_status IN ('unverified','valid','dead','error')),
  link_http_status INTEGER,
  link_checked_at TIMESTAMPTZ,
  is_active       BOOLEAN NOT NULL DEFAULT TRUE,
  search          TSVECTOR GENERATED ALWAYS AS (
                    setweight(to_tsvector('english', coalesce(title,'')), 'A') ||
                    setweight(to_tsvector('english', coalesce(company,'')), 'B') ||
                    setweight(to_tsvector('english', left(coalesce(description,''), 20000)), 'C')
                  ) STORED
);
CREATE INDEX jobs_search_idx ON jobs USING GIN(search);
CREATE INDEX jobs_posted_idx ON jobs(posted_at DESC NULLS LAST);
CREATE INDEX jobs_first_seen_idx ON jobs(first_seen_at DESC);
CREATE INDEX jobs_state_idx ON jobs(state);
CREATE INDEX jobs_active_idx ON jobs(is_active);
CREATE INDEX jobs_url_idx ON jobs(url);

CREATE TABLE matches (
  profile_id  BIGINT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
  job_id      BIGINT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  score       INTEGER NOT NULL,
  reasons     JSONB NOT NULL DEFAULT '[]',
  ai_score    INTEGER,
  ai_summary  TEXT,
  notified    BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (profile_id, job_id)
);
CREATE INDEX matches_profile_score_idx ON matches(profile_id, score DESC);

CREATE TABLE hidden_jobs (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_id  BIGINT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, job_id)
);

CREATE TABLE applications (
  id           BIGSERIAL PRIMARY KEY,
  user_id      BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_id       BIGINT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'saved'
               CHECK (status IN ('saved','applied','interviewing','offer','rejected','withdrawn')),
  applied_at   DATE,
  next_step_at DATE,
  contact      TEXT NOT NULL DEFAULT '',
  notes        TEXT NOT NULL DEFAULT '',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, job_id)
);

CREATE TABLE notifications (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type       TEXT NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT NOT NULL DEFAULT '',
  data       JSONB NOT NULL DEFAULT '{}',
  read_at    TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX notifications_user_idx ON notifications(user_id, created_at DESC);

CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE source_status (
  source      TEXT PRIMARY KEY,
  enabled     BOOLEAN NOT NULL DEFAULT TRUE,
  last_run_at TIMESTAMPTZ,
  last_ok     BOOLEAN,
  last_count  INTEGER NOT NULL DEFAULT 0,
  last_error  TEXT,
  total_runs  INTEGER NOT NULL DEFAULT 0,
  total_errors INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE tasks (
  id           BIGSERIAL PRIMARY KEY,
  type         TEXT NOT NULL,
  payload      JSONB NOT NULL DEFAULT '{}',
  status       TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','running','done','failed')),
  attempts     INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  run_after    TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at   TIMESTAMPTZ,
  finished_at  TIMESTAMPTZ,
  error        TEXT,
  result       JSONB,
  created_by   BIGINT REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX tasks_queue_idx ON tasks(status, run_after);

CREATE TABLE audit_log (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT REFERENCES users(id) ON DELETE SET NULL,
  action     TEXT NOT NULL,
  details    JSONB NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
