// Browser test of Support > Customers > Calendar & campaigns: pick a client, add a campaign, correct it, remove it, and what each step sends,
// on desktop and phone. Real React component + the app's real stylesheet (npm run build first); the API is a small in-page stand-in that
// follows the real contract. Skipped, loudly, when Playwright, Chromium or dist/ are missing.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* try the next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the client campaigns browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const cssFile = existsSync(cssDir) ? readdirSync(cssDir).find(f => /^index-.*\.css$/.test(f)) : null;
if (!cssFile) { console.log('SKIPPED - dist/ is not built (npm run build), the client campaigns browser test did not run'); process.exit(0); }
const css = readFileSync(path.join(cssDir, cssFile), 'utf8');
const work = mkdtempSync(path.join(tmpdir(), 'camp-ui-'));
const out = path.join(work, 'bundle.js');
execFileSync('npx', ['esbuild', 'supabase/tests/ui/client_campaigns_harness.tsx', '--bundle', '--format=iife', '--platform=browser', `--outfile=${out}`, '--define:import.meta.env={}', '--jsx=automatic', '--log-level=error'], { stdio: 'inherit' });
const bundle = readFileSync(out, 'utf8');

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); process.exit(0); }

const apiScript = () => {
  let services = [{ code: 'WHATSAPP_API_BLUE_TICK', name: 'WhatsApp API + Blue Tick' }];
  let campaigns = [{ id: 'k1', serviceCode: 'OLD_SERVICE', serviceName: 'Old service', name: 'Imported one', template: null, sentOn: '2026-01-05', audienceType: null, audienceSize: null,
    sent: 500, delivered: 480, read: null, replied: null, failed: 20, status: 'Done' }];
  window.__sent = [];
  window.__noService = () => { services = []; campaigns = []; };
  const json = (data, status = 200) => new Response(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }), { status, headers: { 'Content-Type': 'application/json' } });
  window.fetch = async (url, init = {}) => {
    const { pathname: p } = new URL(url, 'http://localhost');
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : null;
    if (method !== 'GET') window.__sent.push({ method, p, body });
    if (p.endsWith('/client-customers')) return json([{ id: 'c1', code: 'CUS-00001', name: 'Asha Rao', company: 'Rao Traders', hasClientLogin: true }]);
    if (p.endsWith('/client-activity')) return json({ hasClientLogin: true, services, events: [] });
    if (p.endsWith('/customers/c1/client-campaigns')) {
      if (method === 'GET') return json({ hasClientLogin: true, services, campaigns });
      if (campaigns.some(c => c.name === body.name)) return json({ code: 'CONFLICT', message: 'This client already has a campaign with this name, service and date. Edit that one instead.' }, 409);
      campaigns = [{ id: 'k2', serviceName: services[0].name, ...body }, ...campaigns];
      return json(campaigns[0], 201);
    }
    const id = p.split('/').pop();
    if (method === 'PATCH') { campaigns = campaigns.map(c => (c.id === id ? { ...c, ...body } : c)); return json(campaigns.find(c => c.id === id)); }
    if (method === 'DELETE') { campaigns = campaigns.filter(c => c.id !== id); return json(null); }
    return json({ code: 'NOT_FOUND', message: 'no' }, 404);
  };
};

for (const [name, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 375, height: 740 }]]) {
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div>`);
  await page.evaluate(apiScript);
  await page.addScriptTag({ content: bundle });
  await page.evaluate(() => window.mount());
  const last = () => page.evaluate(() => window.__sent.at(-1));
  await page.getByRole('button', { name: /Rao Traders/ }).click();
  await page.getByRole('button', { name: 'Log an activity' }).waitFor();
  check(true, `${name}: the calendar still opens first`);
  await page.getByRole('tab', { name: 'Campaigns' }).click();
  await page.getByText('Imported one').waitFor();
  check(!(await page.getByRole('button', { name: 'Log an activity' }).count()), `${name}: the Campaigns tab lists the client's campaigns`);

  // add
  await page.getByRole('button', { name: 'Add campaign' }).click();
  const form = page.getByRole('dialog', { name: 'Add campaign' });
  await form.getByLabel('Campaign name').fill('Diwali offer');
  await form.getByLabel('Sent on').fill('2026-02-03');
  await form.getByLabel('Sent', { exact: true }).fill('1000');
  await form.getByLabel('Delivered').fill('950');
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/form-${name}.png` });
  check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name}: no sideways scrolling`);
  await form.getByRole('button', { name: 'Add campaign' }).click();
  await form.waitFor({ state: 'detached' });
  await page.getByText('Diwali offer').waitFor();
  let s = await last();
  check(s.method === 'POST' && s.body.sent === 1000 && s.body.delivered === 950 && s.body.read === null && s.body.serviceCode === 'WHATSAPP_API_BLUE_TICK' && s.body.status === 'Completed',
    `${name}: a campaign is added; an empty result is unknown, not zero`, s);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/list-${name}.png` });

  // the same one again: the server's reason is shown and nothing typed is lost
  await page.getByRole('button', { name: 'Add campaign' }).click();
  await form.getByLabel('Campaign name').fill('Diwali offer');
  await form.getByRole('button', { name: 'Add campaign' }).click();
  await form.getByText(/already has a campaign/).waitFor();
  check(await form.getByLabel('Campaign name').inputValue() === 'Diwali offer', `${name}: a refusal says why and keeps the form`);
  await form.getByRole('button', { name: 'Cancel' }).click();

  // correct an imported one: its own service and status are kept
  await page.getByRole('button', { name: 'Edit Imported one' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit campaign' });
  await edit.getByLabel('Read').fill('300');
  await edit.getByRole('button', { name: 'Save changes' }).click();
  await edit.waitFor({ state: 'detached' });
  s = await last();
  check(s.method === 'PATCH' && s.p.endsWith('/client-campaigns/k1') && s.body.read === 300 && s.body.serviceCode === 'OLD_SERVICE' && s.body.status === 'Done' && s.body.sentOn === '2026-01-05',
    `${name}: a campaign is corrected and the rest of it is unchanged`, s);

  // remove, after asking
  await page.getByRole('button', { name: 'Remove Imported one' }).click();
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await page.getByText('Imported one', { exact: true }).waitFor({ state: 'detached' });
  check((await last()).method === 'DELETE', `${name}: a campaign is removed after a confirmation`);

  // a client with no service
  await page.evaluate(() => window.__noService());
  await page.getByRole('tab', { name: 'Calendar' }).click();
  await page.getByRole('tab', { name: 'Campaigns' }).click();
  await page.getByText(/no service yet/).waitFor();
  check(await page.getByRole('button', { name: 'Add campaign' }).isDisabled(), `${name}: without a service there is nothing to add to, and it says so`);
  check(errors.length === 0, `${name}: no script errors`, errors);
  await page.close();
}
// ---- the customer's own page: the same panel as a card, and Edit on the WhatsApp totals
const { build } = await import('esbuild');
const stub = path.resolve('supabase/tests/ui/customer_page_supabase_stub.ts'), auth = path.resolve('supabase/tests/ui/department_head_auth_stub.tsx');
const pageBundle = (await build({
  entryPoints: ['supabase/tests/ui/customer_page_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, loader: { '.css': 'empty' }, define: { 'import.meta.env': '{}' }, jsx: 'automatic', logLevel: 'error',
  plugins: [{ name: 'stubs', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); b.onResolve({ filter: /context\/AuthContext$/ }, () => ({ path: auth })); } }]
})).outputFiles[0].text;
for (const [who, id, viewport] of [['their Team Member', 'me', { width: 1280, height: 1500 }], ['their Team Member (phone)', 'me', { width: 375, height: 740 }], ['someone else', 'other', { width: 1280, height: 900 }]]) {
  const page = await browser.newPage({ viewport });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setContent(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div>`);
  await page.evaluate(apiScript);
  await page.evaluate(me => {
    window.__profile = { id: me, role: 'TEAM_MEMBER', teamId: 't1' };
    const real = window.fetch;
    if (me === 'other') window.fetch = async () => new Response(JSON.stringify({ success: false, error: { code: 'NOT_FOUND', message: 'Customer not found.' } }), { status: 404, headers: { 'Content-Type': 'application/json' } });
    else window.fetch = (u, i) => (/client-campaigns/.test(String(u)) ? real(u, i) : real('/api/v1/none/x', { method: 'GET' }));
  }, id);
  await page.addScriptTag({ content: pageBundle });
  await page.evaluate(() => window.mount());
  await page.getByText('Campaigns: Wedding Collection').waitFor();
  if (id === 'other') {
    await page.waitForTimeout(300);
    check(!(await page.getByRole('heading', { name: 'Campaigns', exact: true }).count()) && !(await page.getByText('Customer not found').count()) && !(await page.getByRole('button', { name: 'Edit', exact: true }).count()),
      `${who}: no campaign card, no Edit and no error on the customer's page`);
    await page.close();
    continue;
  }
  await page.getByText('Imported one').waitFor();
  await page.getByRole('button', { name: 'Add campaign' }).click();
  const form = page.getByRole('dialog', { name: 'Add campaign' });
  await form.getByLabel('Campaign name').fill('Wedding Collection 2');
  await form.getByLabel('Sent', { exact: true }).fill('1543');
  await form.getByRole('button', { name: 'Add campaign' }).click();
  await form.waitFor({ state: 'detached' });
  await page.getByRole('heading', { name: 'Wedding Collection 2' }).waitFor();
  check(true, `${who}: adds a campaign on the customer's page`);
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: /Edit WhatsApp API/ }).click();
  await dialog.getByLabel('Campaigns sent').fill('5');
  await dialog.getByLabel('Campaign details (optional)').fill('Wedding Collection, New Year');
  await dialog.getByRole('button', { name: 'Save changes' }).click();
  await page.getByText('Campaigns: Wedding Collection, New Year').waitFor();
  const sent = await page.evaluate(() => window.__rpc.find(r => r.fn === 'update_support_customer').args);
  check(sent.p_services[0].serviceDetails.campaignsSent === 5 && sent.p_services[0].serviceDetails.packageMessages === 300000 && sent.p_name === 'Asha Rao', `${who}: Edit changes the totals, keeps the rest, and the page shows them`, sent);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${who}: no sideways scrolling`);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/page-${viewport.width}.png`, fullPage: true });
  check(errors.length === 0, `${who}: no script errors`, errors);
  await page.close();
}
// ---- the client's page, with a real panel report: sent + failed = everyone
{
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  await page.setContent('<!doctype html><div id="root"></div>');
  await page.evaluate(() => {
    const c = { serviceCode: 'WHATSAPP_API_BLUE_TICK', serviceName: 'WhatsApp API', template: null, sentOn: '2026-11-16', audienceType: null, sent: 856, delivered: 802, read: 546, replied: 4, failed: 1143, status: 'Completed' };
    window.fetch = async () => new Response(JSON.stringify({ success: true, data: [{ ...c, id: '1', name: '16 Nov', audienceSize: 1999 }, { ...c, id: '2', name: 'No audience size', audienceSize: null }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });
  await page.addScriptTag({ content: pageBundle });
  await page.evaluate(() => window.mountClient());
  await page.getByText('No audience size').waitFor();
  const failed = await page.locator('dt', { hasText: 'Failed' }).locator('xpath=following-sibling::dd').allInnerTexts();
  check(failed.length === 2 && failed.every(t => /1,143 · 57%/.test(t)), "the client sees failed as a share of everyone (57%, as on the panel), not of sent (134%)", failed);
  await page.close();
}
await browser.close();
console.log(`=== ${passed} CLIENT CAMPAIGNS BROWSER CHECKS PASSED ===`);
