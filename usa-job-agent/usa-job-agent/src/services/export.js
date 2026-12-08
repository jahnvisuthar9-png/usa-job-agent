'use strict';
// CSV and Excel exports for jobs and applications.

const ExcelJS = require('exceljs');

function csvCell(v) {
  if (v === null || v === undefined) return '';
  let s = v instanceof Date ? v.toISOString() : Array.isArray(v) ? v.join('; ') : String(v);
  // Neutralize spreadsheet formula injection.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

function toCsv(columns, rows) {
  const lines = [columns.map((c) => csvCell(c.header)).join(',')];
  for (const r of rows) lines.push(columns.map((c) => csvCell(c.get(r))).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

function fmtDate(d) {
  return d ? new Date(d).toISOString().slice(0, 10) : '';
}

const JOB_COLUMNS = (withScore) => [
  ...(withScore ? [
    { header: 'Match score', key: 'score', width: 11, get: (r) => r.score },
    { header: 'AI score', key: 'ai_score', width: 9, get: (r) => r.ai_score },
    { header: 'Why it matches', key: 'reasons', width: 40, get: (r) => (Array.isArray(r.reasons) ? r.reasons.join('; ') : '') },
  ] : []),
  { header: 'Title', key: 'title', width: 40, get: (r) => r.title },
  { header: 'Company', key: 'company', width: 24, get: (r) => r.company },
  { header: 'Location', key: 'location', width: 28, get: (r) => r.location },
  { header: 'State', key: 'state', width: 7, get: (r) => r.state },
  { header: 'Workplace', key: 'workplace', width: 10, get: (r) => r.workplace },
  { header: 'Employment type', key: 'employment_type', width: 14, get: (r) => r.employment_type },
  { header: 'Level', key: 'experience_level', width: 10, get: (r) => r.experience_level },
  { header: 'Salary min', key: 'salary_min', width: 11, get: (r) => r.salary_min },
  { header: 'Salary max', key: 'salary_max', width: 11, get: (r) => r.salary_max },
  { header: 'Posted', key: 'posted_at', width: 11, get: (r) => fmtDate(r.posted_at) },
  { header: 'First seen', key: 'first_seen_at', width: 11, get: (r) => fmtDate(r.first_seen_at) },
  { header: 'Link status', key: 'link_status', width: 11, get: (r) => r.link_status },
  { header: 'Sources', key: 'sources', width: 20, get: (r) => (r.sources || []).join('; ') },
  { header: 'My status', key: 'app_status', width: 11, get: (r) => r.app_status || '' },
  { header: 'Job URL', key: 'url', width: 50, get: (r) => r.url },
  { header: 'Apply URL', key: 'apply_url', width: 50, get: (r) => r.apply_url },
];

const APP_COLUMNS = [
  { header: 'Status', key: 'status', width: 12, get: (r) => r.status },
  { header: 'Title', key: 'title', width: 40, get: (r) => r.title },
  { header: 'Company', key: 'company', width: 24, get: (r) => r.company },
  { header: 'Location', key: 'location', width: 28, get: (r) => r.location },
  { header: 'Applied on', key: 'applied_at', width: 12, get: (r) => fmtDate(r.applied_at) },
  { header: 'Next step', key: 'next_step_at', width: 12, get: (r) => fmtDate(r.next_step_at) },
  { header: 'Contact', key: 'contact', width: 24, get: (r) => r.contact },
  { header: 'Notes', key: 'notes', width: 50, get: (r) => r.notes },
  { header: 'Salary min', key: 'salary_min', width: 11, get: (r) => r.salary_min },
  { header: 'Salary max', key: 'salary_max', width: 11, get: (r) => r.salary_max },
  { header: 'Job URL', key: 'url', width: 50, get: (r) => r.url },
  { header: 'Updated', key: 'updated_at', width: 12, get: (r) => fmtDate(r.updated_at) },
];

async function toXlsx(sheetName, columns, rows) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'USA Job Discovery Agent';
  wb.created = new Date();
  const ws = wb.addWorksheet(sheetName, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = columns.map((c) => ({ header: c.header, key: c.key, width: c.width }));
  for (const r of rows) {
    const row = {};
    for (const c of columns) row[c.key] = c.get(r);
    const added = ws.addRow(row);
    for (const key of ['url', 'apply_url']) {
      const cell = added.getCell(key);
      if (cell && typeof cell.value === 'string' && /^https?:\/\//.test(cell.value)) {
        cell.value = { text: cell.value, hyperlink: cell.value };
        cell.font = { color: { argb: 'FF1D4ED8' }, underline: true };
      }
    }
  }
  const header = ws.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E3A8A' } };
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  for (const c of columns) {
    if (['salary_min', 'salary_max'].includes(c.key)) ws.getColumn(c.key).numFmt = '$#,##0';
  }
  return wb.xlsx.writeBuffer();
}

async function send(res, name, sheet, columns, rows, format) {
  const stamp = new Date().toISOString().slice(0, 10);
  if (format === 'xlsx') {
    const buf = await toXlsx(sheet, columns, rows);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}-${stamp}.xlsx"`);
    return res.send(Buffer.from(buf));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}-${stamp}.csv"`);
  return res.send(toCsv(columns, rows));
}

module.exports = {
  toCsv, toXlsx, csvCell, JOB_COLUMNS, APP_COLUMNS,
  sendJobs: (res, rows, format, { withScore } = {}) => send(res, 'usa-jobs', 'Jobs', JOB_COLUMNS(withScore), rows, format),
  sendApplications: (res, rows, format) => send(res, 'applications', 'Applications', APP_COLUMNS, rows, format),
};
