-- v2: job categories (niche) + industries, more sources, daily market reports

ALTER TABLE jobs ADD COLUMN IF NOT EXISTS category TEXT;
ALTER TABLE jobs ADD COLUMN IF NOT EXISTS industry TEXT;
CREATE INDEX IF NOT EXISTS jobs_category_idx ON jobs(category);
CREATE INDEX IF NOT EXISTS jobs_industry_idx ON jobs(industry);
CREATE INDEX IF NOT EXISTS jobs_company_idx ON jobs(company);

ALTER TABLE companies ADD COLUMN IF NOT EXISTS industry TEXT;
ALTER TABLE companies ADD COLUMN IF NOT EXISTS fail_count INTEGER NOT NULL DEFAULT 0;
-- 'pending' = career page not yet discovered (bulk auto-discovery queue)
ALTER TABLE companies DROP CONSTRAINT IF EXISTS companies_status_check;
ALTER TABLE companies ADD CONSTRAINT companies_status_check CHECK (status IN ('active','invalid','disabled','pending'));

CREATE TABLE IF NOT EXISTS daily_reports (
  day        DATE PRIMARY KEY,
  data       JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
