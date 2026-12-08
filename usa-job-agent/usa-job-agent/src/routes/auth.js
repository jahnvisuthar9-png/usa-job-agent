'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const db = require('../db');
const config = require('../config');
const v = require('../validate');
const A = require('../auth');

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: config.isTest ? 1000 : 20,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please wait a few minutes and try again.' },
});

function checkPassword(pw) {
  const p = v.str(pw, { field: 'Password', required: true, min: 8, max: 200 });
  if (!/[A-Za-z]/.test(p) || !/\d/.test(p)) throw new A.HttpError(400, 'Password must contain letters and numbers');
  return p;
}

router.post('/register', authLimiter, async (req, res) => {
  const email = v.email(req.body.email);
  const password = checkPassword(req.body.password);
  const name = v.str(req.body.name, { field: 'Name', max: 100 }) || email.split('@')[0];
  const exists = await db.one('SELECT 1 FROM users WHERE email=$1', [email]);
  if (exists) throw new A.HttpError(409, 'An account with this email already exists');
  const hash = await A.hashPassword(password);
  const user = await db.tx(async (c) => {
    await c.query('LOCK TABLE users IN SHARE ROW EXCLUSIVE MODE');
    const count = (await c.query('SELECT count(*)::int AS n FROM users')).rows[0].n;
    const isAdmin = count === 0 || (config.adminEmail && email === config.adminEmail);
    return (await c.query(
      `INSERT INTO users(email, password_hash, name, role, last_login_at) VALUES ($1,$2,$3,$4,now()) RETURNING *`,
      [email, hash, name, isAdmin ? 'admin' : 'user']
    )).rows[0];
  });
  await db.query('INSERT INTO audit_log(user_id, action, details) VALUES ($1,$2,$3)', [user.id, 'register', { email }]);
  A.setSessionCookie(res, user);
  res.status(201).json({ user: A.publicUser(user) });
});

router.post('/login', authLimiter, async (req, res) => {
  const email = v.email(req.body.email);
  const password = v.str(req.body.password, { field: 'Password', required: true, max: 200 });
  const user = await db.one('SELECT * FROM users WHERE email=$1', [email]);
  const ok = user && (await A.verifyPassword(password, user.password_hash));
  if (!ok) throw new A.HttpError(401, 'Incorrect email or password');
  if (!user.is_active) throw new A.HttpError(403, 'This account has been disabled');
  await db.query('UPDATE users SET last_login_at=now() WHERE id=$1', [user.id]);
  A.setSessionCookie(res, user);
  res.json({ user: A.publicUser(user) });
});

router.post('/logout', (req, res) => {
  A.clearSessionCookie(res);
  res.json({ ok: true });
});

router.get('/me', async (req, res) => {
  if (!req.user) return res.json({ user: null });
  const unread = await db.one('SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND read_at IS NULL', [req.user.id]);
  const profiles = await db.one('SELECT count(*)::int AS n FROM profiles WHERE user_id=$1', [req.user.id]);
  res.json({ user: A.publicUser(req.user), unread: unread.n, profiles: profiles.n });
});

router.patch('/me', A.requireAuth, async (req, res) => {
  const name = v.str(req.body.name, { field: 'Name', max: 100 });
  const u = await db.one('UPDATE users SET name=COALESCE($2,name) WHERE id=$1 RETURNING *', [req.user.id, name]);
  res.json({ user: A.publicUser(u) });
});

router.post('/change-password', A.requireAuth, authLimiter, async (req, res) => {
  const current = v.str(req.body.currentPassword, { field: 'Current password', required: true, max: 200 });
  const next = checkPassword(req.body.newPassword);
  if (!(await A.verifyPassword(current, req.user.password_hash))) throw new A.HttpError(400, 'Current password is incorrect');
  // Bumping token_version signs out every other session.
  const u = await db.one(
    'UPDATE users SET password_hash=$2, token_version=token_version+1 WHERE id=$1 RETURNING *',
    [req.user.id, await A.hashPassword(next)]
  );
  A.setSessionCookie(res, u);
  res.json({ ok: true });
});

router.delete('/me', A.requireAuth, async (req, res) => {
  const password = v.str(req.body.password, { field: 'Password', required: true, max: 200 });
  if (!(await A.verifyPassword(password, req.user.password_hash))) throw new A.HttpError(400, 'Password is incorrect');
  if (req.user.role === 'admin') {
    const admins = await db.one(`SELECT count(*)::int AS n FROM users WHERE role='admin' AND is_active`);
    if (admins.n <= 1) throw new A.HttpError(400, 'You are the only admin. Promote another admin before deleting your account.');
  }
  await db.query('DELETE FROM users WHERE id=$1', [req.user.id]);
  A.clearSessionCookie(res);
  res.json({ ok: true });
});

module.exports = router;
