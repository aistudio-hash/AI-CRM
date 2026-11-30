/**
 * The test environment refuses to run against the production database (503 on every request, the scheduled run included, since it calls
 * the API), and /health says which environment answered. The health answer never shows an address.
 */
let passed = 0;
function check(ok: unknown, label: string, extra?: unknown) {
  if (!ok) { console.error(`FAILED: ${label}`, extra === undefined ? '' : JSON.stringify(extra)); process.exit(1); }
  passed++; console.log(`ok - ${label}`);
}

Object.assign(process.env, {
  SUPABASE_URL: 'https://Prod.supabase.co/', SUPABASE_ANON_KEY: 'anon-dummy', CRM_ENVIRONMENT: 'staging', PRODUCTION_SUPABASE_HOST: 'prod.supabase.co',
  STAGING_CATCH_ALL_EMAIL: 'qa@amuwa.test', AUTOMATION_TEST_RECIPIENTS: 'tester@mail.com,9845012367', APP_URL: 'https://test.amuwa.example'
});
// the health check asks the database one question: answer it without a network
globalThis.fetch = (async () => new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch;
const { app } = await import('../../server/app.js');
const { healthCheck } = await import('../../server/health.js');

let res = await app.request('/api/v1/health');
let text = await res.text();
check(res.status === 503 && text.includes('Staging is pointed at the production database'), 'staging on the production database: /health answers 503', { status: res.status, text });
res = await app.request('/api/v1/internal/attendance/reminders', { method: 'POST' });
check(res.status === 503, '... and so does every other request (the scheduled run calls these)', res.status);

process.env.SUPABASE_URL = 'https://staging1.supabase.co';
const h: any = await healthCheck();
check(h.checks.environment === 'staging', 'on its own database: /health says "staging"', h);
check(h.staging && h.staging.catchAll === true && h.staging.testRecipients === 2, '... whether the test inbox is set and how many testers are listed', h.staging);
check(!JSON.stringify(h).includes('@') && !JSON.stringify(h).includes('9845012367'), '... and never an address or a number', h);
res = await app.request('/api/v1/health');
check(res.status === 200, 'staging on its own database: requests are served', res.status);

process.env.CRM_ENVIRONMENT = 'production';
const p: any = await healthCheck();
check(p.checks.environment === 'production' && p.staging === undefined, 'production: "production", no staging details', p);
process.env.SUPABASE_URL = 'https://Prod.supabase.co/';
res = await app.request('/api/v1/health');
check(res.status === 200, 'production on its own database is never refused', res.status);

console.log(`=== ${passed} STAGING APP CHECKS PASSED ===`);
