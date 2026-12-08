'use strict';
// Alerts: in-app notifications (always) + optional email via SMTP.

const nodemailer = require('nodemailer');
const db = require('../db');
const settings = require('./settings');
const config = require('../config');

let transporter = null;
let transporterKey = '';

async function mailer() {
  const s = await settings.loadAll();
  if (!s.SMTP_HOST || !s.SMTP_FROM) return null;
  const key = [s.SMTP_HOST, s.SMTP_PORT, s.SMTP_USER, s.SMTP_PASS].join('|');
  if (!transporter || key !== transporterKey) {
    transporter = nodemailer.createTransport({
      host: s.SMTP_HOST,
      port: Number(s.SMTP_PORT || 587),
      secure: Number(s.SMTP_PORT) === 465,
      auth: s.SMTP_USER ? { user: s.SMTP_USER, pass: s.SMTP_PASS } : undefined,
    });
    transporterKey = key;
  }
  return { transporter, from: s.SMTP_FROM };
}

async function sendEmail(to, subject, text, html) {
  const m = await mailer();
  if (!m) return { sent: false, reason: 'SMTP not configured' };
  await m.transporter.sendMail({ from: m.from, to, subject, text, html });
  return { sent: true };
}

function esc(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function notify(userId, type, title, body, data = {}) {
  return db.one(
    'INSERT INTO notifications(user_id, type, title, body, data) VALUES ($1,$2,$3,$4,$5) RETURNING *',
    [userId, type, title, body, data]
  );
}

/** Send alerts for new, un-notified matches above each profile's threshold. */
async function sendMatchAlerts() {
  const profiles = await db.many(
    `SELECT p.*, u.email, u.name AS user_name FROM profiles p JOIN users u ON u.id=p.user_id
      WHERE p.alert_enabled AND u.is_active`
  );
  const summary = [];
  for (const p of profiles) {
    const rows = await db.many(
      `SELECT m.job_id, m.score, m.ai_score, j.title, j.company, j.location, j.url
         FROM matches m JOIN jobs j ON j.id=m.job_id
        WHERE m.profile_id=$1 AND NOT m.notified AND j.is_active AND m.score >= $2
        ORDER BY COALESCE(m.ai_score, m.score) DESC LIMIT 50`,
      [p.id, p.alert_min_score]
    );
    if (!rows.length) continue;
    const top = rows.slice(0, 10);
    const title = `${rows.length} new job match${rows.length === 1 ? '' : 'es'} for “${p.name}”`;
    const body = top.slice(0, 5).map((r) => `${r.title} — ${r.company} (${r.score})`).join('\n');
    await notify(p.user_id, 'match_alert', title, body, { profileId: p.id, jobIds: rows.map((r) => r.job_id) });
    let email = { sent: false };
    if (p.alert_email) {
      const link = `${config.publicUrl}/#/dashboard?profile=${p.id}`;
      const html = `<h2>${esc(title)}</h2><ol>${top.map((r) => `<li><a href="${esc(r.url)}">${esc(r.title)}</a> — ${esc(r.company)}, ${esc(r.location)} <b>(${r.ai_score ?? r.score}% match)</b></li>`).join('')}</ol><p><a href="${esc(link)}">Open your dashboard</a></p>`;
      const text = `${title}\n\n${top.map((r) => `- ${r.title} — ${r.company}, ${r.location} (${r.score}) ${r.url}`).join('\n')}\n\n${link}`;
      try { email = await sendEmail(p.email, title, text, html); } catch (e) { email = { sent: false, reason: e.message }; }
    }
    await db.query('UPDATE matches SET notified=TRUE WHERE profile_id=$1 AND job_id = ANY($2::bigint[])', [p.id, rows.map((r) => r.job_id)]);
    await db.query('UPDATE profiles SET last_alert_at=now() WHERE id=$1', [p.id]);
    summary.push({ profileId: p.id, count: rows.length, email });
  }
  return summary;
}

module.exports = { sendMatchAlerts, notify, sendEmail };
