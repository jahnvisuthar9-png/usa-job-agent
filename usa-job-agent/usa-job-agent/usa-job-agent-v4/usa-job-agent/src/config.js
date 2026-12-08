'use strict';
// Central configuration. Everything is driven by environment variables so the
// same build runs locally, in tests and on Render.

const crypto = require('crypto');

function bool(v, def = false) {
  if (v === undefined || v === '') return def;
  return ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());
}

const env = process.env.NODE_ENV || 'development';

let jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  if (env === 'production') {
    // Refuse to run production with an ephemeral secret: sessions would break on restart.
    console.warn('[config] JWT_SECRET is not set; generating an ephemeral one. Set JWT_SECRET in production.');
  }
  jwtSecret = crypto.randomBytes(32).toString('hex');
}

module.exports = {
  env,
  isProd: env === 'production',
  isTest: env === 'test',
  port: Number(process.env.PORT || 3000),
  databaseUrl: process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/usa_jobs',
  databaseSsl: bool(process.env.DATABASE_SSL, false),
  jwtSecret,
  cronSecret: process.env.CRON_SECRET || '',
  adminEmail: (process.env.ADMIN_EMAIL || '').toLowerCase().trim(),
  publicUrl: process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || 'http://localhost:3000',
  // In-process background worker and scheduler (free tier friendly).
  runWorker: bool(process.env.RUN_WORKER, true),
  runScheduler: bool(process.env.RUN_SCHEDULER, true),
  dailyCron: process.env.DAILY_CRON || '0 11 * * *', // 11:00 UTC = 6/7am US Eastern
  timezone: process.env.SCHEDULER_TZ || 'UTC',
  fetchTimeoutMs: Number(process.env.FETCH_TIMEOUT_MS || 20000),
  maxJobsPerSource: Number(process.env.MAX_JOBS_PER_SOURCE || 600),
  maxDescriptionChars: Number(process.env.MAX_DESCRIPTION_CHARS || 8000),
  jobRetentionDays: Number(process.env.JOB_RETENTION_DAYS || 60),
  // Optional integrations (can also be set in Admin > API configuration, which overrides env).
  integrations: {
    OPENAI_API_KEY: process.env.OPENAI_API_KEY || '',
    OPENAI_MODEL: process.env.OPENAI_MODEL || 'gpt-4o-mini',
    ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY || '',
    ANTHROPIC_MODEL: process.env.ANTHROPIC_MODEL || 'claude-haiku-4-5',
    USAJOBS_API_KEY: process.env.USAJOBS_API_KEY || '',
    USAJOBS_USER_AGENT: process.env.USAJOBS_USER_AGENT || '',
    ADZUNA_APP_ID: process.env.ADZUNA_APP_ID || '',
    ADZUNA_APP_KEY: process.env.ADZUNA_APP_KEY || '',
    JOOBLE_API_KEY: process.env.JOOBLE_API_KEY || '',
    RAPIDAPI_KEY: process.env.RAPIDAPI_KEY || '',
    SERPAPI_KEY: process.env.SERPAPI_KEY || '',
    BRAVE_API_KEY: process.env.BRAVE_API_KEY || '',
    JOBLINKS_MAX_QUERIES: process.env.JOBLINKS_MAX_QUERIES || '',
    CAREERJET_AFFID: process.env.CAREERJET_AFFID || '',
    FINDWORK_API_KEY: process.env.FINDWORK_API_KEY || '',
    THEMUSE_API_KEY: process.env.THEMUSE_API_KEY || '',
    SMTP_HOST: process.env.SMTP_HOST || '',
    SMTP_PORT: process.env.SMTP_PORT || '587',
    SMTP_USER: process.env.SMTP_USER || '',
    SMTP_PASS: process.env.SMTP_PASS || '',
    SMTP_FROM: process.env.SMTP_FROM || '',
  },
};
