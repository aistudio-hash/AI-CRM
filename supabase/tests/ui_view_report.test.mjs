// Browser test of Task Reports > View Report (migration 20270428000100): the Action column after Completion in both tables (By team lead, By team member), the side
// panel with the employee's submitted daily reports (name, designation, department, date, Work Completed / Pending / Additional Note, submission time), the period
// filters (Today, Last 7 Days, Last 30 Days, All Time, Custom Date Range), the period of the Task Reports page carried into the window, newest first, load more,
// the empty message, a refusal, a quick switch between periods, Close and Escape, and a phone width. Real React, real Chromium; the CRM API is a fake in the page
// (supabase/tests/ui/view_report_harness.tsx) that records every request.
import { createRequire } from 'node:module';
import { mkdtempSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* try the next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the View Report browser test did not run'); process.exit(0); }
const work = mkdtempSync(path.join(tmpdir(), 'view-report-ui-'));
const out = path.join(work, 'app.js');
await build({
  entryPoints: ['supabase/tests/ui/view_report_harness.tsx'], bundle: true, format: 'iife', platform: 'browser', outfile: out, define: { 'import.meta.env': '{}' },
  jsx: 'automatic', logLevel: 'error', loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: path.resolve('supabase/tests/ui/meeting_presence_supabase_stub.ts') })); } }]
});
const bundle = readFileSync(out, 'utf8');
const cssFile = existsSync('dist/assets') ? readdirSync('dist/assets').find(f => /^index-.*\.css$/.test(f)) : null;
const css = cssFile ? readFileSync(path.join('dist/assets', cssFile), 'utf8') : '';

let passed = 0;
const check = (ok, name, extra) => { if (!ok) { console.error('not ok -', name, extra === undefined ? '' : JSON.stringify(extra)); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); process.exit(0); }
const errors = [];
const newPage = async (viewport = { width: 1280, height: 1000 }) => {
  const page = await browser.newPage({ viewport });
  page.on('pageerror', e => errors.push(e.message));
  await page.route('http://reports.test/**', route => route.fulfill({ status: 200, contentType: 'text/html',
    body: '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style></head><body><div id="root"></div></body></html>' }));
  await page.goto('http://reports.test/');
  await page.addScriptTag({ content: bundle });
  await page.evaluate(() => window.mount());
  await page.waitForTimeout(250);
  return page;
};
const calls = page => page.evaluate(() => window.__calls.filter(c => c.path.includes('/daily-reports')));
const lastCall = async page => (await calls(page)).at(-1);
const drawer = page => page.getByRole('dialog', { name: 'Daily reports' });
const open = async (page, name) => { await page.getByRole('button', { name: `View report of ${name}` }).click(); await drawer(page).waitFor(); await page.waitForTimeout(500); };
const dtab = (page, name) => drawer(page).getByRole('tab', { name, exact: true });
const day = (page, n) => page.evaluate(k => window.day(k), n);

try {
  const page = await newPage();

  // ============================================================ the table
  const tables = page.locator('table');
  check(await tables.count() === 2, 'By team lead and By team member are both tables');
  for (let i = 0; i < 2; i++) {
    const heads = (await tables.nth(i).locator('thead th').allInnerTexts()).map(s => s.trim());
    check(JSON.stringify(heads) === JSON.stringify(['Name', 'Assigned', 'Completed', 'In progress', 'Not completed', 'Overdue', 'Completion', 'Action']), `table ${i + 1}: the Action column comes right after Completion`, heads);
  }
  check(await tables.nth(0).getByRole('button', { name: /^View report of/ }).count() === 1 && await tables.nth(1).getByRole('button', { name: /^View report of/ }).count() === 4,
    'every Team Lead and every Team Member has their own View Report button');
  check((await tables.nth(0).locator('tbody tr').first().innerText()).includes('Leena Lead') && (await page.getByRole('button', { name: 'View report of Leena Lead' }).innerText()).includes('View Report'),
    'the button reads View Report, beside the person it belongs to');
  check(await page.getByRole('button', { name: /Export/ }).count() === 1 && (await page.locator('body').innerText()).includes('Not completed'), 'the existing Export button and the cards are still there');
  check((await page.locator('body').innerText()).includes('1/2 completed') && (await page.locator('body').innerText()).includes('1/5 completed'), 'the completion figures are unchanged (1 of 2 team lead tasks, 1 of 5 team member tasks)');

  // ============================================================ opening it: All time (the page's own period), the content
  await open(page, 'Mia Member');
  check(await drawer(page).isVisible(), 'View Report opens a window with the reports without leaving Task Reports');
  check((await page.locator('table').count()) === 2, 'the Task Reports page is still behind it');
  let dt = await drawer(page).innerText();
  check(dt.includes('Mia Member') && dt.includes('Graphic Designer') && dt.includes('Design Studio'), 'the employee name, designation and department are shown', dt.slice(0, 300));
  check(await dtab(page, 'All Time').getAttribute('aria-selected') === 'true', 'it opens on All Time, the period Task Reports was on');
  let c = await lastCall(page);
  check(c.path === '/work-reports/employee/mia/daily-reports' && !c.query.from && !c.query.to && c.query.limit === '20' && c.query.offset === '0'
    && Object.keys(c.query).sort().join() === 'limit,offset', 'the request sends only the employee id and the paging: no role, department or user chosen by the browser', c);
  const cards = page.getByTestId('employee-report');
  check(await cards.count() === 3, 'all three submitted reports are listed');
  check((await cards.nth(0).innerText()).includes('Designed the Diwali banner for the festival campaign') && (await cards.nth(0).innerText()).includes('Waiting for the client logo') && (await cards.nth(0).innerText()).includes('Client call at 4 pm'),
    'the actual Work Completed, Work Pending and Additional Note are shown');
  const order = await cards.allInnerTexts();
  check(order[0].includes('Diwali') && order[1].includes('brochure') && order[2].includes('banner design'), 'the latest report is first');
  const labels = (await cards.nth(0).innerText()).toLowerCase();
  check(labels.includes('work completed') && labels.includes('work pending') && labels.includes('additional note'), 'the three field labels');
  check((await cards.nth(0).innerText()).includes('Submitted on') && /\d{2}:\d{2} (AM|PM)/.test(await cards.nth(0).innerText()), 'the submission date and time are shown');
  check((await cards.nth(1).innerText()).includes('Not provided') && (await cards.nth(1).innerText()).includes('Edited and resubmitted'), 'an empty field says Not provided; an edited report says so and shows the latest text');
  check((await cards.nth(0).innerText()).includes('without an assigned task'), 'a report written without an assigned task is shown too');
  check((await cards.nth(2).innerText()).includes('Sent back for correction'), 'a report sent back for correction is marked');

  // ============================================================ the filters
  await dtab(page, 'Today').click(); await page.waitForTimeout(300);
  c = await lastCall(page);
  check(c.query.from === await day(page, 0) && c.query.to === await day(page, 0) && await cards.count() === 1, 'Today asks for today only and shows that one report', c);
  await dtab(page, 'Last 7 Days').click(); await page.waitForTimeout(300);
  c = await lastCall(page);
  check(c.query.from === await day(page, -6) && c.query.to === await day(page, 0) && await cards.count() === 2, 'Last 7 Days is today and the six days before', c);
  await dtab(page, 'Last 30 Days').click(); await page.waitForTimeout(300);
  c = await lastCall(page);
  check(c.query.from === await day(page, -29) && c.query.to === await day(page, 0) && await cards.count() === 3, 'Last 30 Days', c);
  await dtab(page, 'All Time').click(); await page.waitForTimeout(600);
  check(await cards.count() === 3 && !(await lastCall(page)).query.from, 'All Time has no date bounds');
  await dtab(page, 'Custom Date Range').click(); await page.waitForTimeout(200);
  check((await drawer(page).innerText()).includes('Choose the start and the end date.') && await page.getByTestId('employee-reports-empty').count() === 0, 'a custom range asks for both dates first');
  await drawer(page).getByLabel('From', { exact: true }).fill(await day(page, -25)); await drawer(page).getByLabel('To', { exact: true }).fill(await day(page, -15)); await page.waitForTimeout(400);
  c = await lastCall(page);
  check(c.query.from === await day(page, -25) && c.query.to === await day(page, -15) && await cards.count() === 1 && (await cards.nth(0).innerText()).includes('banner design'), 'a custom range returns only the reports inside it', c);
  await drawer(page).getByLabel('From', { exact: true }).fill(await day(page, -12)); await drawer(page).getByLabel('To', { exact: true }).fill(await day(page, -10)); await page.waitForTimeout(400);
  check(await cards.count() === 0 && (await page.getByTestId('employee-reports-empty').innerText()) === 'No daily reports submitted for the selected period.', 'a period with no report says: No daily reports submitted for the selected period.');
  const before = (await calls(page)).length;
  await drawer(page).getByLabel('From', { exact: true }).fill(await day(page, -5)); await drawer(page).getByLabel('To', { exact: true }).fill(await day(page, -9)); await page.waitForTimeout(300);
  check((await drawer(page).innerText()).includes('The end date must be on or after the start date.') && (await calls(page)).length === before, 'an end date before the start date is explained and nothing is requested');

  // ============================================================ close
  await page.getByTestId('employee-reports-close').click(); await page.waitForTimeout(150);
  check(await drawer(page).count() === 0 && await page.locator('table').count() === 2, 'Close closes the window and leaves Task Reports as it was');

  // ============================================================ the page's period is carried into the window; Escape closes
  await page.getByRole('tab', { name: 'Last 30 days', exact: true }).click();
  await open(page, 'Mia Member');
  check(await dtab(page, 'Last 30 Days').getAttribute('aria-selected') === 'true' && (await lastCall(page)).query.from === await day(page, -29), 'with Task Reports on Last 30 days the window opens on Last 30 Days');
  await page.keyboard.press('Escape'); await page.waitForTimeout(150);
  check(await drawer(page).count() === 0, 'Escape closes it');
  await page.getByRole('tab', { name: 'Last 7 days', exact: true }).click();
  await open(page, 'Mia Member');
  check(await dtab(page, 'Last 7 Days').getAttribute('aria-selected') === 'true' && await cards.count() === 2, 'with Task Reports on Last 7 days it opens on Last 7 Days');
  await page.getByTestId('employee-reports-close').click();
  await page.getByRole('tab', { name: 'All time', exact: true }).click();

  // ============================================================ empty, a refusal, load more, a quick switch
  await open(page, 'Nora Nothing');
  check((await page.getByTestId('employee-reports-empty').innerText()) === 'No daily reports submitted for the selected period.', 'an employee with no report gets the clear message');
  await page.getByTestId('employee-reports-close').click();
  await open(page, 'Otto Outside');
  check((await drawer(page).getByRole('alert').innerText()).includes('You can open daily reports only for the people who report to you.'), 'a person outside the caller\'s line is refused in words, from the database');
  check(await cards.count() === 0, 'and nothing is shown for them');
  await page.getByTestId('employee-reports-close').click();
  await open(page, 'Manny Many');
  check(await cards.count() === 20 && await page.getByRole('button', { name: 'Load older reports' }).count() === 1, 'twenty reports at a time, with a button for the older ones');
  await page.getByRole('button', { name: 'Load older reports' }).click(); await page.waitForTimeout(600);
  c = await lastCall(page);
  check(await cards.count() === 25 && c.query.offset === '20' && await page.getByRole('button', { name: 'Load older reports' }).count() === 0, 'the next page is added below, once, and the button goes away at the end', c);
  const first = (await cards.nth(0).innerText()), lastc = (await cards.nth(24).innerText());
  check(first.includes('Work number 0') && lastc.includes('Work number 24') && new Set(await cards.allInnerTexts()).size === 25, 'still newest first and no report is shown twice');
  await page.getByTestId('employee-reports-close').click();
  // "All time" answers slowly in the fake: switching to Today at once must not be overwritten by it
  await page.getByRole('button', { name: 'View report of Mia Member' }).click(); await drawer(page).waitFor();
  await dtab(page, 'Today').click(); await page.waitForTimeout(900);
  check(await cards.count() === 1 && await dtab(page, 'Today').getAttribute('aria-selected') === 'true', 'a slow answer for an earlier period never replaces the one on screen');
  await page.getByTestId('employee-reports-close').click();

  // ============================================================ another employee's reports are never shown for this one
  await open(page, 'Manny Many');
  check(!(await drawer(page).innerText()).includes('Diwali') && (await drawer(page).innerText()).includes('Manny Many') && (await drawer(page).innerText()).includes('Video Editor'), 'one employee\'s window never shows another employee\'s report');
  await page.getByTestId('employee-reports-close').click();
  await open(page, 'Leena Lead');
  check((await lastCall(page)).path === '/work-reports/employee/lead1/daily-reports', 'a Team Lead\'s button opens that Team Lead\'s reports');
  await page.getByTestId('employee-reports-close').click();

  // ============================================================ a phone
  const phone = await newPage({ width: 390, height: 800 });
  await phone.getByRole('button', { name: 'View report of Mia Member' }).scrollIntoViewIfNeeded();
  check(await phone.getByRole('button', { name: 'View report of Mia Member' }).isVisible(), 'on a phone the View Report button is reachable (the table scrolls sideways inside its card)');
  await phone.getByRole('button', { name: 'View report of Mia Member' }).click(); await drawer(phone).waitFor(); await phone.waitForTimeout(500);
  const box = await drawer(phone).boundingBox();
  const overflow = await drawer(phone).evaluate(el => el.scrollWidth - el.clientWidth);
  check(box.width <= 390 && box.x >= 0 && overflow <= 0, 'on a phone the window fits the screen with no sideways scroll', { box, overflow });
  check(await phone.getByTestId('employee-reports-close').isVisible() && await phone.getByTestId('employee-report').count() === 3, 'the Close button and the reports are visible on a phone');
  await phone.getByTestId('employee-reports-close').click();
  await phone.close();

  check(errors.length === 0, 'no page error', errors);
  console.log(`VIEW REPORT UI TESTS PASSED (${passed} checks)`);
} finally {
  await browser.close();
}
