#!/usr/bin/env node
// Read-only load test of the CRM's API: N "active employees" each open a mix of everyday read screens with a pause between requests,
// at rising numbers of people, and the response times are reported per level and per route. It only sends GET requests: it creates,
// changes and sends nothing (no lead, no e-mail, no WhatsApp).
//
// NEVER against production. It refuses any address whose /health says "production" and any host not named in LOAD_ALLOW_HOST.
// Run it against the testing environment (docs/TESTING_ENVIRONMENT.md) after confirming that environment has its own database, or
// against a local stack (scripts/load/local-stack.sh). See docs/architecture/CAPACITY_AND_LOAD_TESTING.md.
//
//   LOAD_BASE_URL       the API, e.g. https://test.amuwacorporation.com/api/v1
//   LOAD_ALLOW_HOST     must equal the host of LOAD_BASE_URL (typing it twice is the safety catch)
//   who signs in, one of:
//     LOAD_TOKENS_FILE    JSON: [{ "name": "sa", "token": "<access token>" }, ...]
//     LOAD_ACCOUNTS_FILE  JSON: [{ "email": "...", "password": "..." }, ...]  + LOAD_SUPABASE_URL + LOAD_SUPABASE_ANON_KEY
//                         (test accounts only; the file must not be committed)
//   LOAD_LEVELS         people at once, default "10,25,50,100,200"
//   LOAD_SECONDS        seconds per level, default 30
//   LOAD_THINK_MS       average pause of one person between two requests, default 2000 (each pause is 50% to 150% of it)
//   LOAD_OUT            write the full result as JSON to this file
import { readFileSync, writeFileSync } from 'node:fs';

const env = process.env;
const fail = msg => { console.error(`load-test: ${msg}`); process.exit(2); };
const base = (env.LOAD_BASE_URL || '').replace(/\/+$/, '');
if (!/^https?:\/\/[^/]+\/api\/v1$/.test(base)) fail('set LOAD_BASE_URL to the API address, ending in /api/v1');
const host = new URL(base).host;
if (env.LOAD_ALLOW_HOST !== host) fail(`set LOAD_ALLOW_HOST=${host} to confirm this is the system you mean to load (never production)`);
if (/^crm\.amuwacorporation\.com$/i.test(host)) fail('this is the production CRM: load tests never run against it');

const levels = (env.LOAD_LEVELS || '10,25,50,100,200').split(',').map(Number).filter(n => n > 0 && n <= 1000);
const seconds = Math.max(5, Number(env.LOAD_SECONDS) || 30);
const thinkMs = Math.max(0, env.LOAD_THINK_MS === undefined ? 2000 : Number(env.LOAD_THINK_MS));

// The everyday read mix (weights add up to 100): what the shell asks for, the lead and customer lists, the dashboards' counters.
// A route a person may not use (403) or that is switched off for them still counts as an answer: the API did its work.
const MIX = [
  { w: 14, path: '/me' },
  { w: 12, path: '/notifications?pageSize=20' },
  { w: 10, path: '/notifications/unread-count' },
  { w: 10, path: '/chat/unread' },
  { w: 12, path: '/pipeline/customers?stage=LEAD&page=1&pageSize=25' },
  { w: 6, path: '/pipeline/customers?stage=ONBOARDING&page=1&pageSize=25' },
  { w: 8, path: '/pipeline/counts' },
  { w: 6, path: '/pipeline/services' },
  { w: 5, path: '/departments' },
  { w: 5, path: '/work-reports/context' },
  { w: 4, path: '/dashboard/scope-overview' },
  { w: 4, path: '/crocodial/me' },
  { w: 4, path: '/crocodial/calls' }
];
const totalWeight = MIX.reduce((a, m) => a + m.w, 0);
const pick = () => { let r = Math.random() * totalWeight; for (const m of MIX) { if ((r -= m.w) < 0) return m; } return MIX[0]; };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] : 0);

async function tokens() {
  if (env.LOAD_TOKENS_FILE) return JSON.parse(readFileSync(env.LOAD_TOKENS_FILE, 'utf8')).map(t => t.token).filter(Boolean);
  if (!env.LOAD_ACCOUNTS_FILE || !env.LOAD_SUPABASE_URL || !env.LOAD_SUPABASE_ANON_KEY) fail('give LOAD_TOKENS_FILE, or LOAD_ACCOUNTS_FILE with LOAD_SUPABASE_URL and LOAD_SUPABASE_ANON_KEY');
  const out = [];
  for (const a of JSON.parse(readFileSync(env.LOAD_ACCOUNTS_FILE, 'utf8'))) {
    const r = await fetch(`${env.LOAD_SUPABASE_URL.replace(/\/+$/, '')}/auth/v1/token?grant_type=password`, {
      method: 'POST', headers: { 'content-type': 'application/json', apikey: env.LOAD_SUPABASE_ANON_KEY }, body: JSON.stringify({ email: a.email, password: a.password })
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.access_token) out.push(j.access_token);
    else console.error(`load-test: could not sign in one test account (HTTP ${r.status}); it is left out`);
    await sleep(300); // sign-ins are rate limited: one at a time, slowly
  }
  return out;
}

// the safety catch: ask the system what it is
const health = await fetch(`${base}/health`).then(r => r.json()).catch(() => null);
const environment = health?.data?.checks?.environment;
if (!health?.success) fail(`${base}/health did not answer: is the address right?`);
if (environment === 'production' && !/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) fail('this system says it is PRODUCTION: load tests never run against it');
const who = await tokens();
if (!who.length) fail('no test account could sign in');
console.log(`Load test of ${base} (${environment ?? 'unknown environment'}), ${who.length} signed-in test account(s) shared by the people below`);
console.log(`levels ${levels.join(', ')} people; ${seconds} s each; a person pauses about ${thinkMs} ms between requests; read-only\n`);

const results = [];
for (const people of levels) {
  const samples = []; // { path, ms, status }
  const stopAt = Date.now() + seconds * 1000;
  let inFlight = 0, peak = 0;
  const person = async i => {
    const token = who[i % who.length];
    await sleep(Math.random() * Math.min(thinkMs, 2000)); // people do not all start in the same instant
    while (Date.now() < stopAt) {
      const m = pick();
      const t0 = performance.now();
      let status = 0;
      inFlight += 1; peak = Math.max(peak, inFlight);
      try {
        const r = await fetch(base + m.path, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(30_000) });
        status = r.status;
        await r.arrayBuffer();
      } catch { status = 0; }
      inFlight -= 1;
      samples.push({ path: m.path.split('?')[0] + (m.path.includes('stage=ONBOARDING') ? ' (onboarding)' : m.path.includes('stage=LEAD') ? ' (leads)' : ''), ms: performance.now() - t0, status });
      if (thinkMs) await sleep(thinkMs * (0.5 + Math.random()));
    }
  };
  const started = Date.now();
  await Promise.all(Array.from({ length: people }, (_, i) => person(i)));
  const took = (Date.now() - started) / 1000;
  const all = samples.map(s => s.ms).sort((a, b) => a - b);
  // an answer the API gave on purpose (2xx, 403 not allowed, 404 not for this person) is an answer; 0 (no answer), 429 and 5xx are errors
  const errors = samples.filter(s => s.status === 0 || s.status === 429 || s.status >= 500);
  const byStatus = {};
  for (const s of samples) byStatus[s.status] = (byStatus[s.status] || 0) + 1;
  const routes = {};
  for (const s of samples) (routes[s.path] ||= []).push(s.ms);
  const row = {
    people, requests: samples.length, perSecond: +(samples.length / took).toFixed(1), errorPct: +((100 * errors.length) / Math.max(1, samples.length)).toFixed(2),
    p50: Math.round(pct(all, 50)), p95: Math.round(pct(all, 95)), p99: Math.round(pct(all, 99)), max: Math.round(all.at(-1) ?? 0), peakInFlight: peak, byStatus,
    routes: Object.fromEntries(Object.entries(routes).map(([k, v]) => { v.sort((a, b) => a - b); return [k, { n: v.length, p50: Math.round(pct(v, 50)), p95: Math.round(pct(v, 95)) }]; }))
  };
  results.push(row);
  console.log(`${String(people).padStart(4)} people: ${String(row.requests).padStart(6)} requests, ${String(row.perSecond).padStart(6)}/s, errors ${String(row.errorPct).padStart(5)}%, ` +
    `P50 ${String(row.p50).padStart(5)} ms, P95 ${String(row.p95).padStart(5)} ms, P99 ${String(row.p99).padStart(5)} ms, max ${String(row.max).padStart(6)} ms, at most ${peak} requests at once  ${JSON.stringify(byStatus)}`);
  await sleep(3000); // let the system settle between levels
}
const last = results.at(-1);
if (last) {
  console.log(`\nPer route at ${last.people} people (P50 / P95 ms, requests):`);
  for (const [k, v] of Object.entries(last.routes).sort((a, b) => b[1].p95 - a[1].p95)) console.log(`  ${k.padEnd(40)} ${String(v.p50).padStart(6)} / ${String(v.p95).padStart(6)}   ${v.n}`);
}
if (env.LOAD_OUT) writeFileSync(env.LOAD_OUT, JSON.stringify({ base, environment, seconds, thinkMs, accounts: who.length, at: new Date().toISOString(), results }, null, 2));
