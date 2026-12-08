'use strict';
// Small input-validation helpers (no external schema lib needed).
const { HttpError } = require('./auth');

function str(v, { max = 500, min = 0, field = 'value', required = false } = {}) {
  if (v === undefined || v === null) {
    if (required) throw new HttpError(400, `${field} is required`);
    return undefined;
  }
  if (typeof v !== 'string') throw new HttpError(400, `${field} must be text`);
  const s = v.trim();
  if (required && !s) throw new HttpError(400, `${field} is required`);
  if (s.length < min) throw new HttpError(400, `${field} must be at least ${min} characters`);
  if (s.length > max) throw new HttpError(400, `${field} is too long (max ${max})`);
  return s;
}

function list(v, { maxItems = 40, maxLen = 100, field = 'list' } = {}) {
  if (v === undefined || v === null) return undefined;
  let arr = v;
  if (typeof v === 'string') arr = v.split(/[,\n]/);
  if (!Array.isArray(arr)) throw new HttpError(400, `${field} must be a list`);
  const out = [...new Set(arr.map((x) => String(x).trim()).filter(Boolean))];
  if (out.length > maxItems) throw new HttpError(400, `${field}: at most ${maxItems} items`);
  if (out.some((x) => x.length > maxLen)) throw new HttpError(400, `${field}: items must be under ${maxLen} characters`);
  return out;
}

function int(v, { min = -Infinity, max = Infinity, field = 'number' } = {}) {
  if (v === undefined || v === null || v === '') return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${field} must be a whole number between ${min} and ${max}`);
  return n;
}

function oneOf(v, options, field = 'value') {
  if (v === undefined || v === null || v === '') return undefined;
  if (!options.includes(v)) throw new HttpError(400, `${field} must be one of: ${options.join(', ')}`);
  return v;
}

function bool(v) {
  if (v === undefined || v === null) return undefined;
  return v === true || v === 'true' || v === 1 || v === '1';
}

function email(v) {
  const s = str(v, { max: 254, field: 'Email', required: true }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) throw new HttpError(400, 'Enter a valid email address');
  return s;
}

function id(v) {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw new HttpError(400, 'Invalid id');
  return n;
}

function date(v, field = 'date') {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw new HttpError(400, `${field} must be YYYY-MM-DD`);
  return v;
}

module.exports = { str, list, int, oneOf, bool, email, id, date };
