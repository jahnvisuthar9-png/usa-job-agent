'use strict';
// Runtime settings: API keys and integration config. Values saved by an admin in
// the database override environment variables. Secrets are encrypted at rest
// with a key derived from JWT_SECRET (or SETTINGS_KEY) and never returned in full.

const crypto = require('crypto');
const db = require('../db');
const config = require('../config');

const SECRET_KEYS = new Set([
  'OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'USAJOBS_API_KEY', 'ADZUNA_APP_KEY', 'JOOBLE_API_KEY', 'SMTP_PASS',
  'RAPIDAPI_KEY', 'FINDWORK_API_KEY', 'THEMUSE_API_KEY', 'SERPAPI_KEY', 'BRAVE_API_KEY',
]);
const ALLOWED_KEYS = Object.keys(config.integrations);

function encKey() {
  return crypto.createHash('sha256').update(process.env.SETTINGS_KEY || config.jwtSecret).digest();
}

function encrypt(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', encKey(), iv);
  const data = Buffer.concat([c.update(String(plain), 'utf8'), c.final()]);
  return `enc:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${data.toString('base64')}`;
}

function decrypt(v) {
  if (!String(v).startsWith('enc:')) return v;
  try {
    const [, iv, tag, data] = v.split(':');
    const d = crypto.createDecipheriv('aes-256-gcm', encKey(), Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
  } catch {
    return '';
  }
}

let cache = null;
let cacheAt = 0;

async function loadAll() {
  if (cache && Date.now() - cacheAt < 15000) return cache;
  const rows = await db.many('SELECT key, value FROM settings');
  const out = { ...config.integrations };
  for (const r of rows) {
    if (ALLOWED_KEYS.includes(r.key) && r.value !== '') out[r.key] = SECRET_KEYS.has(r.key) ? decrypt(r.value) : r.value;
  }
  cache = out;
  cacheAt = Date.now();
  return out;
}

async function get(key) {
  const all = await loadAll();
  return all[key] || '';
}

async function setMany(values) {
  for (const [k, v] of Object.entries(values)) {
    if (!ALLOWED_KEYS.includes(k)) continue;
    if (v === null || v === '') {
      await db.query('DELETE FROM settings WHERE key=$1', [k]);
      continue;
    }
    if (typeof v !== 'string' || v.length > 2000) continue;
    if (SECRET_KEYS.has(k) && /^•+/.test(v)) continue; // masked value echoed back – unchanged
    const stored = SECRET_KEYS.has(k) ? encrypt(v) : v;
    await db.query(
      `INSERT INTO settings(key, value, updated_at) VALUES ($1,$2,now())
       ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value, updated_at=now()`,
      [k, stored]
    );
  }
  cache = null;
}

function mask(v) {
  if (!v) return '';
  return '••••••' + String(v).slice(-4);
}

async function publicView() {
  const all = await loadAll();
  const rows = await db.many('SELECT key FROM settings');
  const fromDb = new Set(rows.map((r) => r.key));
  return ALLOWED_KEYS.map((k) => ({
    key: k,
    secret: SECRET_KEYS.has(k),
    value: SECRET_KEYS.has(k) ? mask(all[k]) : all[k] || '',
    configured: Boolean(all[k]),
    source: fromDb.has(k) ? 'admin' : all[k] ? 'env' : 'none',
  }));
}

function clearCache() {
  cache = null;
}

module.exports = { get, loadAll, setMany, publicView, clearCache, encrypt, decrypt };
