'use strict';
const express = require('express');
const v = require('../validate');
const { requireAuth, HttpError } = require('../auth');
const reports = require('../services/reports');
const exporter = require('../services/export');

const router = express.Router();
router.use(requireAuth);

function filters(q) {
  return {
    q: v.str(q.q, { max: 200, field: 'Search' }) || undefined,
    state: v.str(q.state, { max: 200 }) || undefined,
    category: v.str(q.category, { max: 100 }) || undefined,
    industry: v.str(q.industry, { max: 100 }) || undefined,
    company: v.str(q.company, { max: 100 }) || undefined,
    source: v.str(q.source, { max: 50 }) || undefined,
    workplace: v.oneOf(q.workplace, ['remote', 'hybrid', 'onsite'], 'workplace'),
    experience: v.oneOf(q.experience, ['internship', 'entry', 'mid', 'senior', 'lead'], 'experience'),
    posted_within: q.posted_within || undefined,
  };
}

// Cache the unfiltered report briefly – it is the most requested and the most expensive.
let cache = { at: 0, data: null };

router.get('/market', async (req, res) => {
  const f = filters(req.query);
  const unfiltered = Object.values(f).every((x) => !x);
  if (unfiltered && cache.data && Date.now() - cache.at < 5 * 60 * 1000) return res.json(cache.data);
  const data = await reports.marketReport(f);
  if (unfiltered) cache = { at: Date.now(), data };
  res.json(data);
});

router.get('/market/export', async (req, res) => {
  const format = v.oneOf(req.query.format, ['csv', 'xlsx'], 'format') || 'xlsx';
  await exporter.sendReport(res, await reports.marketReport(filters(req.query)), format);
});

router.get('/daily', async (_req, res) => {
  res.json({ reports: await reports.listSnapshots() });
});

router.get('/daily/:day', async (req, res) => {
  const day = v.date(req.params.day, 'day');
  const snap = await reports.getSnapshot(day);
  if (!snap) throw new HttpError(404, 'No report for that day');
  res.json(snap);
});

router.get('/daily/:day/export', async (req, res) => {
  const day = v.date(req.params.day, 'day');
  const snap = await reports.getSnapshot(day);
  if (!snap) throw new HttpError(404, 'No report for that day');
  const format = v.oneOf(req.query.format, ['csv', 'xlsx'], 'format') || 'xlsx';
  await exporter.sendReport(res, { ...snap, filters: { day }, generatedAt: snap.generatedAt }, format);
});

module.exports = router;
module.exports.clearCache = () => { cache = { at: 0, data: null }; };
