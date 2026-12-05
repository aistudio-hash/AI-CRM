#!/usr/bin/env node
/**
 * Temporary QA clients for testing Business Associate research on the STAGING CRM until the Telecaller dashboard hands real leads over.
 * Each client is written the way a Telecaller hand-over leaves it (docs/BA_TELECALLER_INTEGRATION.md): a `customers` lead owned by the
 * QA Telecaller with call status Interested, and a `ba_contacts` row assigned to the QA Business Associate. The businesses come from
 * scripts/staging/ba-qa-clients.json. Every lead is marked (name "[QA] ...", e-mail qa.ba.client.N@example.com, the note below), so
 *
 *   node --env-file=.env.local scripts/staging/ba-qa-clients.mjs            adds the clients that are missing
 *   node --env-file=.env.local scripts/staging/ba-qa-clients.mjs --remove   deletes every QA client (contacts, research, pitches cascade)
 *   node --env-file=.env.local scripts/staging/ba-qa-clients.mjs --research ["name"]   queues fresh research for QA clients now
 *
 * Needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY of the staging project (never printed). Refuses unless CRM_ENVIRONMENT=staging, and
 * refuses the production host.
 */
import fs from 'node:fs';

const NOTE = 'QA test client for Business Associate research. Remove with scripts/staging/ba-qa-clients.mjs --remove.';
const TELECALLER = 'qa.telecaller@example.com', BA = 'qa.business.associate@example.com';
// the worker's same guard: never write test data into the live CRM (its self-hosted Supabase, and PRODUCTION_SUPABASE_HOST when it is set)
const PRODUCTION_HOSTS = ['supabase.amuwacorporation.com', (process.env.PRODUCTION_SUPABASE_HOST || '').trim().toLowerCase()].filter(Boolean);

const URL_ = (process.env.SUPABASE_URL || '').replace(/\/+$/, '').toLowerCase(), KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL_ || !KEY) { console.error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (staging project).'); process.exit(1); }
if (process.env.CRM_ENVIRONMENT !== 'staging' || PRODUCTION_HOSTS.some(h => URL_.includes(h)) || /prod/i.test(URL_)) {
  console.error('Not the staging environment (CRM_ENVIRONMENT must be "staging"). Nothing was written.'); process.exit(2);
}

const rest = async (path, init = {}) => {
  const res = await fetch(`${URL_}/rest/v1/${path}`, { ...init, headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json', Prefer: 'return=representation', ...init.headers } });
  const body = await res.text();
  if (!res.ok) throw new Error(`${init.method ?? 'GET'} ${path.split('?')[0]}: ${res.status} ${body.slice(0, 300)}`);
  return body ? JSON.parse(body) : null;
};
const qaLeads = () => rest(`customers?select=id,company,email&notes=eq.${encodeURIComponent(NOTE)}&email=like.qa.ba.client.*`);

// --research ["name"]: queue fresh research for QA clients (all, or those whose company contains "name"), for local testing. The job has no
// requester; the BA's own button is unchanged. QA clients only.
if (process.argv.includes('--research')) {
  const filter = (process.argv[process.argv.indexOf('--research') + 1] ?? '').toLowerCase();
  const leads = (await qaLeads()).filter(l => !filter.startsWith('--') && l.company.toLowerCase().includes(filter));
  for (const l of leads) {
    const [contact] = await rest(`ba_contacts?select=id&lead_id=eq.${l.id}`);
    if (!contact) continue;
    try { await rest('ba_research_jobs', { method: 'POST', body: JSON.stringify({ contact_id: contact.id, requested_by: null }) }); console.log(`queued ${l.company}`); }
    catch (e) { console.log(`skipped ${l.company}: ${/one_active|23505/.test(e.message) ? 'research is already waiting or running' : e.message}`); }
  }
  console.log(`${leads.length} QA clients matched. The research worker (npm run worker in research-worker/) picks the jobs up.`);
  process.exit(0);
}

if (process.argv.includes('--remove')) {
  const leads = await qaLeads();
  if (leads.length) await rest(`customers?id=in.(${leads.map(l => l.id).join(',')})`, { method: 'DELETE' });
  console.log(`Removed ${leads.length} QA clients.`);
  process.exit(0);
}

const people = await rest(`profiles?select=id,email,department_id,team_id,sales_sub_role&email=in.(${TELECALLER},${BA})`);
const tc = people.find(p => p.email === TELECALLER), ba = people.find(p => p.email === BA);
if (tc?.sales_sub_role !== 'TELECALLER' || ba?.sales_sub_role !== 'BUSINESS_ASSOCIATE' || tc.department_id !== ba.department_id) {
  console.error('The QA Telecaller and QA Business Associate accounts are missing or not in one department. Nothing was written.'); process.exit(1);
}
const { clients } = JSON.parse(fs.readFileSync(new URL('./ba-qa-clients.json', import.meta.url), 'utf8'));
const existing = new Set((await qaLeads()).map(l => l.email));
let added = 0;
for (const [i, c] of clients.entries()) {
  const email = `qa.ba.client.${i + 1}@example.com`;
  if (existing.has(email)) continue;
  const [lead] = await rest('customers', { method: 'POST', body: JSON.stringify({
    owner_id: tc.id, team_id: tc.team_id, department_id: tc.department_id, acquired_by: tc.id, acquisition_department_id: tc.department_id,
    name: `[QA] ${c.company}`, company: c.company, email, city: c.city, business_category: c.category, notes: NOTE,
    lifecycle_stage: 'LEAD', lead_temperature: 'WARM', call_status: 'INTERESTED',
  }) });
  await rest('ba_contacts', { method: 'POST', body: JSON.stringify({
    lead_id: lead.id, department_id: ba.department_id, team_id: ba.team_id, telecaller_id: tc.id, assigned_to: ba.id, assigned_by: tc.id,
    profile: c.website ? { website: c.website } : {},
  }) });
  added++;
  console.log(`added ${c.company} (${c.city}, ${c.category})${c.website ? ' with website' : ''}`);
}
console.log(`${added} QA clients added, ${clients.length - added} already there. Assigned to ${BA}.`);
