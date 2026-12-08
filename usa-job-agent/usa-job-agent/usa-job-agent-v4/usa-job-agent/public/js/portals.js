// Deep links to other job sites with the search pre-filled. We don't scrape
// these sites (their terms forbid it); the user opens the results directly.
import { html } from './core.js';

const enc = encodeURIComponent;

export const PORTALS = [
  { name: 'LinkedIn', url: (q, l, d) => `https://www.linkedin.com/jobs/search/?keywords=${enc(q)}&location=${enc(l)}${d ? `&f_TPR=r${d * 86400}` : ''}` },
  { name: 'Indeed', url: (q, l, d) => `https://www.indeed.com/jobs?q=${enc(q)}&l=${enc(l === 'United States' ? '' : l)}${d ? `&fromage=${d}` : ''}` },
  { name: 'Google Jobs', url: (q, l) => `https://www.google.com/search?q=${enc(`${q} jobs in ${l}`)}&ibp=htl;jobs` },
  { name: 'Glassdoor', url: (q) => `https://www.glassdoor.com/Job/jobs.htm?sc.keyword=${enc(q)}` },
  { name: 'ZipRecruiter', url: (q, l, d) => `https://www.ziprecruiter.com/jobs-search?search=${enc(q)}&location=${enc(l)}${d ? `&days=${d}` : ''}` },
  { name: 'Dice (tech)', url: (q, l) => `https://www.dice.com/jobs?q=${enc(q)}&location=${enc(l)}` },
  { name: 'Monster', url: (q, l) => `https://www.monster.com/jobs/search?q=${enc(q)}&where=${enc(l)}` },
  { name: 'SimplyHired', url: (q, l) => `https://www.simplyhired.com/search?q=${enc(q)}&l=${enc(l)}` },
  { name: 'CareerBuilder', url: (q, l) => `https://www.careerbuilder.com/jobs?keywords=${enc(q)}&location=${enc(l)}` },
  { name: 'Built In', url: (q) => `https://builtin.com/jobs?search=${enc(q)}` },
  { name: 'Wellfound (startups)', url: () => 'https://wellfound.com/jobs' },
  { name: 'USAJOBS (federal)', url: (q, l) => `https://www.usajobs.gov/Search/Results?k=${enc(q)}&l=${enc(l === 'United States' ? '' : l)}` },
];

/** Row of buttons that open the same search on other job sites. */
export function portalLinks(query, location = 'United States', days = null, { title = 'Search other job sites' } = {}) {
  const q = String(query || '').trim();
  if (!q) return html`<div class="portals"><span class="tiny muted">Enter keywords to search LinkedIn, Indeed, Google Jobs and more.</span></div>`;
  return html`<div class="portals"><span class="small"><b>${title}:</b></span>
    ${PORTALS.map((p) => html`<a class="btn sm" href="${p.url(q, location || 'United States', days)}" target="_blank" rel="noopener noreferrer">${p.name} ↗</a>`)}</div>`;
}
