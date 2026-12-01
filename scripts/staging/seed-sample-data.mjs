#!/usr/bin/env node
/**
 * Fills the TESTING environment with made-up customers and leads (scripts/staging/sample-data.mjs, docs/TESTING_ENVIRONMENT.md),
 * through the application's own API so every rule the screens apply applies here too. Run it after `npm run seed:test-accounts`.
 *
 *   API_URL=https://test.amuwacorporation.com/api/v1 SUPABASE_URL=https://<staging-ref>.supabase.co SUPABASE_ANON_KEY=... \
 *   SA_EMAIL=<staging Super Admin> [MEMBER_EMAIL=qa.sales.member@example.com] npm run seed:sample-data -- [--dry-run]
 *
 * Passwords are asked without echo (or SA_PASSWORD / MEMBER_PASSWORD). It refuses to run unless the API answers that it is the staging
 * environment, so it can never write made-up records into the live CRM. Re-running adds only what is missing (looked up by name).
 */
import readline from 'node:readline';
import { createClient } from '@supabase/supabase-js';
import { sampleCustomers, sampleLeads } from './sample-data.mjs';

const DRY = process.argv.includes('--dry-run');
const API_URL = (process.env.API_URL || '').replace(/\/+$/, '');
if (!API_URL) { console.error('Set API_URL (the staging CRM, ending in /api/v1).'); process.exit(1); }

// 1. Only ever the staging environment
let health;
try {
  health = await (await fetch(`${API_URL}/health`)).json();
} catch (err) {
  console.error(`Could not reach ${API_URL}/health: ${err.message}`);
  process.exit(1);
}
if (health?.data?.checks?.environment !== 'staging') {
  console.error('This is not a staging environment (the API does not report CRM_ENVIRONMENT=staging). Nothing was written.');
  process.exit(2);
}
console.log('The API reports the staging environment.');

const SUPABASE_URL = process.env.SUPABASE_URL, ANON = process.env.SUPABASE_ANON_KEY;
if (!SUPABASE_URL || !ANON || !process.env.SA_EMAIL) { console.error('Set SUPABASE_URL, SUPABASE_ANON_KEY and SA_EMAIL (all of the staging project).'); process.exit(1); }
const MEMBER_EMAIL = process.env.MEMBER_EMAIL || 'qa.sales.member@example.com';

async function ask(prompt) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = () => {};
  process.stdout.write(prompt);
  const v = await new Promise(resolve => rl.question('', resolve));
  rl.close();
  process.stdout.write('\n');
  return v;
}
async function signIn(email, pw) {
  const sb = createClient(SUPABASE_URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data, error } = await sb.auth.signInWithPassword({ email, password: pw });
  if (error || !data.session) throw new Error(`Could not sign in as ${email}: ${error?.message ?? 'no session'}`);
  return data.session.access_token;
}
const call = async (token, method, path, body) => {
  const res = await fetch(API_URL + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', origin: new URL(API_URL).origin }, body: body === undefined ? undefined : JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!json.success) throw new Error(`${method} ${path} -> ${res.status} ${json.error?.message ?? ''}`);
  return json.data;
};
const rowsOf = d => (Array.isArray(d) ? d : d?.items ?? d?.rows ?? d?.data ?? []);
async function existingNames(token, path) {
  const names = new Set();
  for (let page = 1; page <= 20; page++) {
    const rows = rowsOf(await call(token, 'GET', `${path}${path.includes('?') ? '&' : '?'}search=${encodeURIComponent('[SAMPLE]')}&page=${page}&pageSize=100`));
    rows.forEach(r => r?.name && names.add(r.name));
    if (rows.length < 100) break;
  }
  return names;
}

// 2. Customers, as the Super Admin. The Super Admin is in no team, and the CRM gives every customer an owner who is in one, so the QA Sales
// Member owns them (the same login that adds the leads below).
const sa = await signIn(process.env.SA_EMAIL, process.env.SA_PASSWORD || (await ask('Staging Super Admin password (not shown): ')));
const member = await signIn(MEMBER_EMAIL, process.env.MEMBER_PASSWORD || (await ask(`Password of ${MEMBER_EMAIL} (not shown): `)));
const ownerId = (await call(member, 'GET', '/me'))?.id;
if (!ownerId) throw new Error(`Could not read the profile of ${MEMBER_EMAIL}. Run npm run seed:test-accounts first.`);
const haveCustomers = await existingNames(sa, '/customers');
let made = 0;
for (const c of sampleCustomers()) {
  if (haveCustomers.has(c.name)) continue;
  if (!DRY) await call(sa, 'POST', '/customers', { ...c, ownerId });
  made++;
}
console.log(`Customers: ${made} ${DRY ? 'would be added' : 'added'}, ${haveCustomers.size} already there.`);

// 3. Leads, as the QA Sales Member (a lead belongs to a person in a team, as when a salesperson adds one)
const services = rowsOf(await call(member, 'GET', '/pipeline/services')).map(s => s.code).filter(code => code && code !== 'AI_WEBSITE');
const haveLeads = await existingNames(member, '/pipeline/customers?stage=LEAD');
made = 0;
for (const l of sampleLeads(services)) {
  if (haveLeads.has(l.name)) continue;
  if (!DRY) await call(member, 'POST', '/pipeline/leads', l);
  made++;
}
console.log(`Leads: ${made} ${DRY ? 'would be added' : 'added'}, ${haveLeads.size} already there.`);
