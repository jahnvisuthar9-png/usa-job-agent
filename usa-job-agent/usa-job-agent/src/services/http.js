'use strict';
const config = require('../config');

const UA = 'USAJobDiscoveryAgent/1.0 (+https://github.com/; job aggregation bot)';

// fetch wrapper with timeout and a small retry for transient errors.
// Exported as an object so tests can replace `impl`.
const http = {
  impl: (...args) => globalThis.fetch(...args),

  async request(url, opts = {}) {
    const { timeoutMs = config.fetchTimeoutMs, retries = 1, ...rest } = opts;
    let lastErr;
    for (let attempt = 0; attempt <= retries; attempt++) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await http.impl(url, {
          redirect: 'follow',
          ...rest,
          headers: { 'User-Agent': UA, Accept: 'application/json, text/html;q=0.9, */*;q=0.5', ...(rest.headers || {}) },
          signal: ctrl.signal,
        });
        if (res.status >= 500 && attempt < retries) {
          lastErr = new Error(`HTTP ${res.status}`);
          await sleep(500 * (attempt + 1));
          continue;
        }
        return res;
      } catch (e) {
        lastErr = e.name === 'AbortError' ? new Error(`Timeout after ${timeoutMs}ms: ${url}`) : e;
        if (attempt < retries) await sleep(500 * (attempt + 1));
      } finally {
        clearTimeout(t);
      }
    }
    throw lastErr;
  },

  async json(url, opts = {}) {
    const res = await http.request(url, opts);
    if (!res.ok) {
      const err = new Error(`HTTP ${res.status} from ${redact(url)}`);
      err.status = res.status;
      throw err;
    }
    return res.json();
  },

  async text(url, opts = {}) {
    const res = await http.request(url, opts);
    const body = await res.text();
    return { status: res.status, ok: res.ok, url: res.url || url, body };
  },
};

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// Hide API keys in error messages / logs.
function redact(url) {
  return String(url).replace(/(app_key|api_key|key|token)=([^&]+)/gi, '$1=***');
}

module.exports = { http, sleep, redact };
