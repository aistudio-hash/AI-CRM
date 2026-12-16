// Tag-based filtering (20270322000100), with a stubbed API (page.route): the Leads list's advanced filters (tags by id, any of them;
// Crocodial status; created dates; server-side sort), the active-filter chips, Clear all, the "Showing N matching leads" line, filters kept
// after opening a lead and coming back, page 1 again after a filter changes, the phone drawer; and the Crocodial Calls panel ("Lead tag" =
// the linked lead's current tag, the call's own outcome apart, Unlinked calls labelled) with its filters sent to the server.
import { build } from 'esbuild';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the lead and call filter browser test did not run'); process.exit(0); }
const stub = new URL('./ui/staff_forgot_stubs.ts', import.meta.url).pathname;
const authStub = new URL('./ui/lead_upload_auth_stub.tsx', import.meta.url).pathname;
const built = await build({
  entryPoints: ['supabase/tests/ui/lead_call_filters_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': JSON.stringify({}) }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stub-supabase', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: stub })); b.onResolve({ filter: /context\/AuthContext$/ }, () => ({ path: authStub })); } }]
});
const bundle = built.outputFiles[0].text;
const cssFile = existsSync('dist/assets') ? readdirSync('dist/assets').find(f => /^index-.*\.css$/.test(f)) : null;
const css = cssFile ? readFileSync(`dist/assets/${cssFile}`, 'utf8') : '';
const srv = createServer((req, res) => {
  if (req.url === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style><div id="root"></div><script src="/app.js"></script>`);
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;

const tag = (o) => ({ colour: 'slate', scope: 'COMPANY', departmentIds: [], retired: false, seed: false, leadCount: 0, canManage: false, ...o });
const TAGS = [
  tag({ id: 'n1', label: 'New', stage: 'NEW', seed: true }),
  tag({ id: 'c1', label: 'Contacted', colour: 'blue', stage: 'CONTACTED', seed: true }),
  tag({ id: 'cb', label: 'Call back later', colour: 'amber', stage: 'CONTACTED' }),
  tag({ id: 'old', label: 'Old campaign', colour: 'orange', stage: 'CONTACTED', retired: true }),
  tag({ id: 'demo', label: 'Demo done', colour: 'violet', stage: 'INTERESTED' }),
  tag({ id: 'r1', label: 'Ready to buy', colour: 'green', stage: 'READY_TO_BUY', seed: true })
];
const lead = (i, o) => ({
  id: `00000000-0000-4000-8000-0000000000${String(i).padStart(2, '0')}`, name: `Lead ${i}`, company: `Firm ${i}`, phone: '+91 98470 1234' + (i % 10), leadSource: 'Crocodial',
  services: [], nextFollowUpAt: null, paymentWorkflow: 'NONE', owner: { id: 'u1', fullName: 'Sales Person' }, createdBy: { id: 'u1', fullName: 'Sales Person' },
  leadStatus: 'CONTACTED', leadTagId: 'cb', crocodialStatus: 'call back', ...o
});
// 25 leads: 1-12 "Call back later" (Crocodial "call back"), 13-20 "Demo done" ("interested"), 21-25 the retired "Old campaign"
const LEADS = Array.from({ length: 25 }, (_, k) => {
  const i = k + 1;
  return i <= 12 ? lead(i) : i <= 20 ? lead(i, { leadStatus: 'INTERESTED', leadTagId: 'demo', crocodialStatus: 'interested' }) : lead(i, { leadTagId: 'old', crocodialStatus: null });
});
const CALLS = [
  { id: 'k1', callAt: '2026-11-20T05:00:00Z', callType: 'outgoing', connected: true, durationSeconds: 245, contactName: 'Lead 13', phone: '••••4563', person: { id: 'p1', name: 'Asha TC' },
    linked: true, lead: { id: 'x13', name: 'Lead 13' }, leadTag: { id: 'demo', label: 'Demo done', colour: 'violet', stage: 'INTERESTED', retired: false }, crocodialStatus: 'interested' },
  { id: 'k2', callAt: '2026-11-19T05:00:00Z', callType: 'missed', connected: false, durationSeconds: 0, contactName: 'Someone', phone: '••••0001', person: { id: 'p2', name: 'Binu BA' },
    linked: false, lead: null, leadTag: null, crocodialStatus: null },
  { id: 'k3', callAt: '2026-11-18T05:00:00Z', callType: 'outgoing', connected: null, durationSeconds: 12, contactName: 'Lead 21', phone: '••••0021', person: { id: 'p1', name: 'Asha TC' },
    linked: true, lead: null, leadTag: { id: 'old', label: 'Old campaign', colour: 'orange', stage: 'CONTACTED', retired: true }, crocodialStatus: null }
];
const ok = (data, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: data }) });

let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra === undefined ? '' : JSON.stringify(extra)); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }

/** the stub answers like the server: tags by id (any of), Crocodial statuses, page size 10 */
function leadsFor(q) {
  const tags = (q.get('leadTagIds') || '').split(',').filter(Boolean);
  const cs = (q.get('crocStatuses') || '').split(',').filter(Boolean);
  let items = LEADS.filter(l => (!tags.length || tags.includes(l.leadTagId)) && (!cs.length || cs.includes(l.crocodialStatus)) && (!q.get('leadStatus') || l.leadStatus === q.get('leadStatus')));
  if (q.get('sort') === 'tagName') items = [...items].sort((a, b) => TAGS.find(t => t.id === a.leadTagId).label.localeCompare(TAGS.find(t => t.id === b.leadTagId).label));
  return items;
}
async function open(mount, viewport = { width: 1280, height: 1000 }, page0) {
  const calls = [];
  const page = page0 || await browser.newPage({ viewport });
  if (!page0) {
    page.on('pageerror', e => { console.error('page error:', e.message); process.exitCode = 1; });
    await page.route('**/api/v1/**', async r => {
      const url = new URL(r.request().url());
      const p = url.pathname.replace('/api/v1', '');
      calls.push({ path: p, query: Object.fromEntries(url.searchParams) });
      if (p === '/lead-tags') return r.fulfill(ok(TAGS));
      if (p === '/pipeline/services') return r.fulfill(ok([]));
      if (p === '/pipeline/leads/crocodial-statuses') return r.fulfill(ok([{ status: 'call back', leads: 12 }, { status: 'interested', leads: 8 }]));
      if (p === '/pipeline/leads/tag-counts') {
        const ids = url.searchParams.get('countTags').split(',');
        const rest = new URLSearchParams(url.searchParams); rest.delete('countTags');
        return r.fulfill(ok(Object.fromEntries(ids.map(id => { const q = new URLSearchParams(rest); q.set('leadTagIds', id); return [id, leadsFor(q).length]; }))));
      }
      if (p === '/pipeline/customers') {
        const items = leadsFor(url.searchParams);
        const pg = Number(url.searchParams.get('page') || 1);
        return r.fulfill(ok({ items: items.slice((pg - 1) * 10, pg * 10), page: pg, pageSize: 10, total: items.length }));
      }
      if (p === '/crocodial/calls') {
        const q = url.searchParams;
        const tags = (q.get('tagIds') || '').split(',').filter(Boolean);
        const items = CALLS.filter(c => (!tags.length || tags.includes(c.leadTag?.id)) && (!q.get('linked') || (q.get('linked') === 'LINKED') === c.linked));
        return r.fulfill(ok({ total: items.length, from: q.get('from'), to: q.get('to'), items }));
      }
      return r.fulfill(ok({ code: 'NOT_FOUND', message: 'Not found.' }, 404));
    });
    await page.goto(base);
  }
  page.__calls = page.__calls || calls;
  await page.evaluate(fn => window[fn](), mount);
  return { page, calls: page.__calls };
}
const lastList = calls => [...calls].reverse().find(c => c.path === '/pipeline/customers')?.query || {};
const count = page => page.getByTestId('leads-match-count').innerText();

try {
  // ---- Leads: tags (any of, by id), counts, chips, count line, Clear all, page reset, sort
  {
    const { page, calls } = await open('mountAway');
    await page.getByTestId('leads-match-count').waitFor();
    check(/^25 leads$/.test(await count(page)), 'without filters the line says how many leads there are', await count(page));
    await page.getByRole('button', { name: 'Next page' }).click();
    await page.getByRole('table').getByText('Lead 11', { exact: true }).waitFor();
    check(lastList(calls).page === '2', 'the list pages on the server');
    await page.getByRole('button', { name: 'Tags' }).click();
    const list = page.getByRole('listbox', { name: 'Tags' });
    await list.getByRole('option', { name: /Call back later/ }).getByText('12').waitFor();
    check(await list.getByRole('option', { name: /Old campaign/ }).count() === 1, 'a retired tag is still offered (older leads stay findable)');
    await page.getByPlaceholder('Search tags').fill('demo');
    check(await list.getByRole('option').count() === 1, 'the tag list can be searched');
    await page.getByRole('button', { name: 'Select all' }).click();
    await page.getByPlaceholder('Search tags').fill('');
    await list.getByRole('option', { name: /Old campaign/ }).click();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => /Showing 13 matching leads/.test(document.querySelector('[data-testid="leads-match-count"]')?.textContent || ''));
    const q = lastList(calls);
    check(q.leadTagIds === 'demo,old', 'several tags are sent by id and any of them matches (OR)', q);
    check(q.page === '1', 'a changed filter goes back to page 1', q);
    check(/2 active filters/.test(await count(page)), 'the line counts the active filters', await count(page));
    check(await page.getByRole('button', { name: 'Remove filter Tag: Demo done' }).count() === 1, 'each chosen tag is a removable chip');
    // Crocodial status AND tags (different categories combine)
    await page.getByRole('button', { name: 'Crocodial status' }).click();
    await page.getByRole('listbox', { name: 'Crocodial status' }).getByRole('option', { name: /interested/ }).click();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => /Showing 8 matching leads · 3 active/.test(document.querySelector('[data-testid="leads-match-count"]')?.textContent || ''));
    check(lastList(calls).crocStatuses === 'interested' && lastList(calls).leadTagIds === 'demo,old', 'a Crocodial status is combined with the tags (AND across categories)');
    // the tag counts follow the other filters
    await page.getByRole('button', { name: /^Tags/ }).click();
    await page.getByRole('listbox', { name: 'Tags' }).getByRole('option', { name: /Call back later/ }).getByText('0').waitFor();
    check(true, 'the tag counts are read again with the other filters (Call back later: 0 with "interested")');
    await page.keyboard.press('Escape');
    // created dates and sort
    await page.getByLabel('Created from').fill('2026-11-01');
    await page.getByLabel('Sort leads').selectOption('tagName');
    await page.waitForFunction(() => /Created 2026-11-01/.test(document.body.textContent || ''));
    await page.waitForTimeout(200);
    check(lastList(calls).createdFrom === '2026-11-01' && lastList(calls).sort === 'tagName', 'created dates and the sort are sent to the server', lastList(calls));
    // filters survive opening a lead and coming back
    await page.getByRole('button', { name: 'Open a lead' }).click();
    await page.getByRole('button', { name: 'Back to leads' }).click();
    await page.getByTestId('leads-match-count').waitFor();
    await page.waitForFunction(() => /Showing 8 matching leads · 4 active/.test(document.querySelector('[data-testid="leads-match-count"]')?.textContent || ''));
    check(lastList(calls).leadTagIds === 'demo,old' && lastList(calls).sort === 'tagName', 'the filters are kept after opening a lead and coming back');
    // removing a chip, then Clear all
    await page.getByRole('button', { name: 'Remove filter Crocodial: interested' }).click();
    await page.waitForFunction(() => /Showing 13 matching leads · 3 active/.test(document.querySelector('[data-testid="leads-match-count"]')?.textContent || ''));
    check(!lastList(calls).crocStatuses, 'removing a chip removes that filter only');
    await page.getByRole('button', { name: 'Clear all', exact: true }).click();
    await page.waitForFunction(() => /^25 leads$/.test(document.querySelector('[data-testid="leads-match-count"]')?.textContent || ''));
    check(!lastList(calls).leadTagIds && !lastList(calls).createdFrom, 'Clear all removes every filter');
    // empty state
    await page.getByRole('button', { name: 'Crocodial status' }).click();
    await page.getByRole('listbox', { name: 'Crocodial status' }).getByRole('option', { name: /call back/ }).click();
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Tags' }).click();
    await page.getByRole('listbox', { name: 'Tags' }).getByRole('option', { name: /Demo done/ }).click();
    await page.keyboard.press('Escape');
    await page.getByText('No leads match these filters.').waitFor();
    await page.getByRole('button', { name: 'Clear all filters' }).click();
    await page.waitForFunction(() => /^25 leads$/.test(document.querySelector('[data-testid="leads-match-count"]')?.textContent || ''));
    check(true, 'no match: an empty state with "Clear all filters"');
    // the Tag column
    const row = page.getByRole('row').filter({ hasText: 'Lead 1' }).first();
    check(/Call back later/.test(await row.getByTestId('tag-chip').innerText()), 'each lead shows its tag as a coloured chip in the Tag column');
    await page.close();
  }

  // ---- Phone: the advanced filters open in a drawer, no sideways scroll
  {
    const { page } = await open('mountList', { width: 390, height: 844 });
    await page.getByRole('button', { name: 'More filters' }).waitFor();
    check(!(await page.getByRole('button', { name: 'Tags' }).isVisible()), 'on a phone the advanced filters are behind "More filters"');
    await page.getByRole('button', { name: 'More filters' }).click();
    const drawer = page.getByRole('dialog', { name: 'More filters' });
    await drawer.getByRole('button', { name: 'Tags' }).click();
    await page.getByRole('listbox', { name: 'Tags' }).getByRole('option', { name: /Demo done/ }).click();
    await page.keyboard.press('Escape');
    await drawer.getByRole('button', { name: 'Show results' }).click();
    await page.waitForFunction(() => /Showing 8 matching leads/.test(document.querySelector('[data-testid="leads-match-count"]')?.textContent || ''));
    check(/More filters \(1\)/.test(await page.getByRole('button', { name: /More filters/ }).innerText()), 'the drawer button counts its active filters');
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll at 390px (leads)');
    await page.close();
  }

  // ---- Calls: the Lead tag column, the outcome apart, Unlinked labelled, filters sent to the server
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
    const { page, calls } = await open('mountCalls', viewport);
    await page.getByTestId('croc-calls-count').waitFor();
    const heads = await page.locator('[data-testid="croc-calls"] thead th').allInnerTexts();
    check(heads.includes('Lead tag') && heads.includes('Call outcome'), 'the Calls list has a "Lead tag" column and the call outcome apart', heads);
    const k2 = page.getByRole('row').filter({ hasText: 'Someone' });
    check(/Unlinked/.test(await k2.innerText()) && (await k2.getByTestId('tag-chip').count()) === 0, 'a call without a CRM lead is labelled Unlinked and has no lead tag');
    const k1 = page.getByRole('row').filter({ hasText: 'Asha TC' }).first();
    check(/Demo done/.test(await k1.getByTestId('tag-chip').innerText()) && /Outgoing · connected/.test(await k1.innerText()), 'a linked call shows its lead\'s tag and its own outcome');
    const k3 = page.getByRole('row').filter({ hasText: 'Lead 21' });
    check(/opacity-60/.test(await k3.getByTestId('tag-chip').getAttribute('class')) && /connection unknown/.test(await k3.innerText()), 'a retired lead tag is shown faded; an unknown connection is not called failed');
    if (viewport.width < 640) {
      check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways scroll at 390px (calls)');
      await page.getByRole('button', { name: 'Call filters' }).click();
    }
    await page.getByRole('button', { name: 'Lead tag' }).click();
    await page.getByRole('listbox', { name: 'Lead tag' }).getByRole('option', { name: /Demo done/ }).click();
    await page.keyboard.press('Escape');
    await page.getByLabel('Linked to a lead').selectOption('LINKED');
    await page.getByLabel('Call duration').selectOption('long');
    if (viewport.width < 640) await page.getByRole('button', { name: 'Show results' }).click();
    await page.waitForFunction(() => /Showing 1 matching call · 3 active/.test(document.querySelector('[data-testid="croc-calls-count"]')?.textContent || ''));
    const q = [...calls].reverse().find(c => c.path === '/crocodial/calls').query;
    check(q.tagIds === 'demo' && q.linked === 'LINKED' && q.minSeconds === '180' && !q.maxSeconds && q.from === '2026-11-01' && q.page === '1', 'the call filters are sent to the server', q);
    await page.getByLabel('Sort calls').selectOption('longest');
    await page.waitForTimeout(300);
    check([...calls].reverse().find(c => c.path === '/crocodial/calls').query.sort === 'longest', 'the calls are sorted by the server');
    await page.close();
  }
} finally {
  await browser.close();
  srv.close();
}
console.log(`=== LEAD AND CALL FILTER BROWSER TESTS PASSED (${passed}) ===`);
