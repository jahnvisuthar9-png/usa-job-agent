'use strict';
// Optional LLM integration (OpenAI or Anthropic). Disabled unless a key is set.

const { http } = require('./http');
const settings = require('./settings');

async function provider() {
  if (await settings.get('ANTHROPIC_API_KEY')) return 'anthropic';
  if (await settings.get('OPENAI_API_KEY')) return 'openai';
  return null;
}

function buildPrompt(profile, job) {
  return `You are a precise recruiting assistant. Rate how well this job fits the candidate (0-100) and explain in one sentence.
Return ONLY JSON: {"score": <int>, "summary": "<max 30 words>"}

CANDIDATE
Target titles: ${(profile.titles || []).join(', ') || 'n/a'}
Skills: ${(profile.skills || []).join(', ') || 'n/a'}
Keywords: ${(profile.keywords || []).join(', ') || 'n/a'}
Locations: ${(profile.locations || []).join(', ') || 'any'} | Remote preference: ${profile.remote_pref}
Experience level: ${profile.experience_level} | Minimum salary: ${profile.min_salary || 'n/a'}
Résumé excerpt: ${String(profile.resume_text || '').slice(0, 2500)}

JOB
${job.title} at ${job.company} — ${job.location}
Salary: ${job.salary_min || '?'}-${job.salary_max || '?'}
${String(job.description || '').slice(0, 3500)}`;
}

function parse(text) {
  const m = String(text || '').match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    const score = Math.max(0, Math.min(100, Math.round(Number(j.score))));
    if (!Number.isFinite(score)) return null;
    return { score, summary: String(j.summary || '').slice(0, 400) };
  } catch {
    return null;
  }
}

async function complete(prompt) {
  const p = await provider();
  if (p === 'anthropic') {
    const res = await http.request('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': await settings.get('ANTHROPIC_API_KEY'),
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({ model: await settings.get('ANTHROPIC_MODEL'), max_tokens: 200, messages: [{ role: 'user', content: prompt }] }),
      retries: 1,
    });
    if (!res.ok) throw new Error(`Anthropic HTTP ${res.status}`);
    const d = await res.json();
    return (d.content || []).map((c) => c.text || '').join('');
  }
  if (p === 'openai') {
    const res = await http.request('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${await settings.get('OPENAI_API_KEY')}` },
      body: JSON.stringify({
        model: await settings.get('OPENAI_MODEL'),
        messages: [{ role: 'user', content: prompt }],
        response_format: { type: 'json_object' },
        max_tokens: 200,
        temperature: 0.2,
      }),
      retries: 1,
    });
    if (!res.ok) throw new Error(`OpenAI HTTP ${res.status}`);
    const d = await res.json();
    return d.choices && d.choices[0] && d.choices[0].message.content;
  }
  return null;
}

async function scoreFit(profile, job) {
  const text = await complete(buildPrompt(profile, job));
  return parse(text);
}

module.exports = { provider, scoreFit, parse, buildPrompt, complete };
