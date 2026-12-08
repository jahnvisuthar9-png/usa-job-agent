'use strict';
// Normalization helpers: US location detection, text cleanup, salary parsing,
// and the dedupe key used to merge the same job found on multiple sources.

const crypto = require('crypto');

const STATES = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado',
  CT: 'Connecticut', DE: 'Delaware', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho',
  IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana',
  ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
  MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada',
  NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina',
  ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania',
  RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas',
  UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia',
  WI: 'Wisconsin', WY: 'Wyoming', DC: 'District of Columbia', PR: 'Puerto Rico',
};
const NAME_TO_CODE = Object.fromEntries(Object.entries(STATES).map(([k, v]) => [v.toLowerCase(), k]));

// Big US cities that are often listed without a state.
const CITY_TO_STATE = {
  'new york city': 'NY', nyc: 'NY', 'san francisco': 'CA', 'los angeles': 'CA', seattle: 'WA',
  boston: 'MA', chicago: 'IL', austin: 'TX', denver: 'CO', atlanta: 'GA', miami: 'FL',
  'washington dc': 'DC', 'washington, d.c.': 'DC', 'san jose': 'CA', 'san diego': 'CA',
  'palo alto': 'CA', 'mountain view': 'CA', 'menlo park': 'CA', 'sunnyvale': 'CA',
  'salt lake city': 'UT', pittsburgh: 'PA', philadelphia: 'PA', portland: 'OR', phoenix: 'AZ',
  dallas: 'TX', houston: 'TX', nashville: 'TN', minneapolis: 'MN', detroit: 'MI',
  'raleigh': 'NC', charlotte: 'NC', columbus: 'OH', 'las vegas': 'NV', 'san mateo': 'CA',
  oakland: 'CA', 'redwood city': 'CA', 'bay area': 'CA', 'sf bay area': 'CA', brooklyn: 'NY',
  cambridge: 'MA', 'st. louis': 'MO', 'kansas city': 'MO', 'jersey city': 'NJ', irvine: 'CA',
};

const NON_US = [
  'canada', 'toronto', 'vancouver', 'montreal', 'united kingdom', 'london', ' uk', 'england',
  'ireland', 'dublin', 'germany', 'berlin', 'munich', 'france', 'paris', 'spain', 'madrid',
  'barcelona', 'netherlands', 'amsterdam', 'india', 'bangalore', 'bengaluru', 'hyderabad',
  'mumbai', 'pune', 'delhi', 'singapore', 'australia', 'sydney', 'melbourne', 'japan', 'tokyo',
  'brazil', 'são paulo', 'sao paulo', 'mexico', 'poland', 'warsaw', 'israel', 'tel aviv',
  'philippines', 'argentina', 'colombia', 'portugal', 'lisbon', 'sweden', 'stockholm',
  'switzerland', 'zurich', 'italy', 'china', 'korea', 'seoul', 'emea', 'apac', 'latam', 'europe',
  'new zealand', 'south africa', 'nigeria', 'kenya', 'romania', 'ukraine', 'czech', 'austria',
  'belgium', 'denmark', 'finland', 'norway', 'estonia', 'hong kong', 'taiwan', 'vietnam',
  'indonesia', 'malaysia', 'thailand', 'pakistan', 'egypt', 'turkey', 'chile', 'peru',
];

const US_MARKERS = /\b(united states|u\.s\.a?\.?|usa|us-based|us based|us only|u\.s\. only|anywhere in the us|us remote|remote[\s,(-]*us\b|remote[\s,(-]*usa|americas?)\b/i;

/**
 * Classify a free-text location string.
 * Returns { isUS: true|false|null, state: 'CA'|null, isRemote: bool }
 * isUS=null means "can't tell" (e.g. plain "Remote").
 */
function classifyLocation(raw) {
  const loc = String(raw || '').trim();
  const lower = ` ${loc.toLowerCase()} `;
  const isRemote = /\bremote\b|\banywhere\b|work from home|\bwfh\b|distributed/i.test(loc);
  let state = null;

  // "City, ST" or "ST" tokens
  const codeMatches = loc.match(/\b([A-Z]{2})\b/g) || [];
  for (const c of codeMatches) {
    if (STATES[c] && !['IN', 'OR', 'ME'].includes(c)) { state = c; break; }
    if (STATES[c] && /,\s*(IN|OR|ME)\b/.test(loc)) { state = c; break; }
  }
  if (!state) {
    for (const [name, code] of Object.entries(NAME_TO_CODE)) {
      // Avoid "Washington" (DC vs WA) ambiguity being decided by substring of "Washington DC".
      if (new RegExp(`\\b${name}\\b`, 'i').test(loc)) { state = code; break; }
    }
  }
  if (!state) {
    for (const [city, code] of Object.entries(CITY_TO_STATE)) {
      if (lower.includes(city)) { state = code; break; }
    }
  }
  if (/washington,?\s*d\.?c\.?/i.test(loc)) state = 'DC';

  const hasNonUS = NON_US.some((n) => lower.includes(n));
  const hasUSMarker = US_MARKERS.test(loc);

  let isUS = null;
  if (state || hasUSMarker) isUS = true;
  // Mixed strings like "Remote - US or Canada" stay US; "Toronto, Canada" with no US marker is non-US.
  if (hasNonUS && !state && !hasUSMarker) isUS = false;
  if (!loc) isUS = null;
  return { isUS, state, isRemote };
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n\n')
    .trim();
}

function decodeEntities(s) {
  // Greenhouse returns HTML-escaped HTML in `content`.
  return String(s || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
}

function normText(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/\b(sr|snr)\b\.?/g, 'senior')
    .replace(/\b(jr)\b\.?/g, 'junior')
    .replace(/\b(inc|llc|ltd|corp|corporation|co|company)\b\.?/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function canonicalUrl(u) {
  try {
    const url = new URL(u);
    url.hash = '';
    for (const p of [...url.searchParams.keys()]) {
      if (/^(utm_|gh_src|source|ref|lever-source|src)/i.test(p)) url.searchParams.delete(p);
    }
    return url.toString().replace(/\/$/, '');
  } catch {
    return String(u || '');
  }
}

/** Same company + same normalized title + same state/remote bucket => same job. */
function dedupeKey(job) {
  const loc = classifyLocation(job.location);
  const bucket = loc.state || (loc.isRemote ? 'remote' : normText(job.location).slice(0, 30));
  const base = `${normText(job.company)}|${normText(job.title)}|${bucket}`;
  return crypto.createHash('sha1').update(base).digest('hex');
}

function parseSalary(text) {
  // Finds "$120,000 - $150,000", "$120k-$150k", "120K–150K USD"
  const s = String(text || '');
  const re = /\$\s?(\d{2,3}(?:[,.]\d{3})?|\d{2,3})\s*(k|K)?\s*(?:-|–|—|to)\s*\$?\s?(\d{2,3}(?:[,.]\d{3})?|\d{2,3})\s*(k|K)?/;
  const m = s.match(re);
  if (!m) return { min: null, max: null };
  const hasK = Boolean(m[2] || m[4]);
  const toNum = (v) => {
    let n = Number(String(v).replace(/[,.]/g, ''));
    if (hasK && n < 1000) n *= 1000;
    return n;
  };
  const min = toNum(m[1]);
  const max = toNum(m[3]);
  // Small numbers without "k" are hourly rates – not annual salaries.
  if (min < 15000 || max > 2000000 || max < min) return { min: null, max: null };
  return { min, max };
}

function inferWorkplace(location, text = '') {
  const s = `${location} ${String(text).slice(0, 3000)}`.toLowerCase();
  if (/\bhybrid\b/.test(s)) return 'hybrid';
  if (/\bremote\b/.test(String(location).toLowerCase())) return 'remote';
  if (/\b(fully remote|100% remote|remote-first)\b/.test(s)) return 'remote';
  if (location && !/remote/i.test(location)) return 'onsite';
  return 'unknown';
}

function inferExperience(title) {
  const t = String(title || '').toLowerCase();
  if (/\b(intern|internship|co-op)\b/.test(t)) return 'internship';
  if (/\b(junior|jr\.?|entry|new grad|graduate|associate)\b/.test(t)) return 'entry';
  if (/\b(principal|staff|distinguished|director|vp|vice president|head of|chief)\b/.test(t)) return 'lead';
  if (/\b(senior|sr\.?|lead)\b/.test(t)) return 'senior';
  return 'mid';
}

module.exports = {
  STATES, classifyLocation, stripHtml, decodeEntities, normText, canonicalUrl, dedupeKey,
  parseSalary, inferWorkplace, inferExperience,
};
