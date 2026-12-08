'use strict';
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const db = require('./db');
const config = require('./config');

const COOKIE = 'uja_session';
const MAX_AGE_MS = 7 * 24 * 3600 * 1000;

class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

function signSession(user) {
  return jwt.sign({ sub: String(user.id), tv: user.token_version }, config.jwtSecret, { expiresIn: '7d' });
}

function setSessionCookie(res, user) {
  res.cookie(COOKIE, signSession(user), {
    httpOnly: true,
    secure: config.isProd,
    sameSite: 'lax',
    maxAge: MAX_AGE_MS,
    path: '/',
  });
}

function clearSessionCookie(res) {
  res.clearCookie(COOKIE, { path: '/' });
}

async function hashPassword(pw) {
  return bcrypt.hash(pw, 11);
}

async function verifyPassword(pw, hash) {
  return bcrypt.compare(pw, hash);
}

function publicUser(u) {
  return { id: Number(u.id), email: u.email, name: u.name, role: u.role, created_at: u.created_at };
}

/** Attaches req.user if a valid session cookie is present. */
async function loadUser(req, _res, next) {
  const token = req.cookies && req.cookies[COOKIE];
  if (!token) return next();
  try {
    const payload = jwt.verify(token, config.jwtSecret);
    const user = await db.one('SELECT * FROM users WHERE id=$1', [payload.sub]);
    if (user && user.is_active && user.token_version === payload.tv) req.user = user;
  } catch {
    /* invalid/expired token: treat as anonymous */
  }
  next();
}

function requireAuth(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'Please sign in'));
  next();
}

function requireAdmin(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'Please sign in'));
  if (req.user.role !== 'admin') return next(new HttpError(403, 'Admin access required'));
  next();
}

/**
 * CSRF protection: state-changing API calls must carry a custom header, which
 * browsers will not send cross-site without a CORS preflight (no CORS is enabled).
 */
function csrfGuard(req, _res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.path.startsWith('/cron/')) return next(); // secret-protected, called by schedulers
  if (req.get('x-requested-with') !== 'fetch') return next(new HttpError(403, 'Missing CSRF header'));
  next();
}

module.exports = {
  COOKIE, HttpError, signSession, setSessionCookie, clearSessionCookie, hashPassword, verifyPassword,
  publicUser, loadUser, requireAuth, requireAdmin, csrfGuard,
};
