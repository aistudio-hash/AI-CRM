// Salary and payroll in a real browser against the local stack (run-salary-payroll.sh; docs/SALARY_PAYROLL.md): the whole month of one employee, each step
// by the person whose step it is, last month's attendance put in the scratch database. Screenshots go to the directory given.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import pg from 'pg';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright-core', '/opt/node-tools/node_modules/playwright-core', '/opt/npm-tools/node_modules/playwright', 'playwright']) {
  try { ({ chromium } = require(p)); break; } catch { /* try the next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the salary browser test did not run'); process.exit(0); }
const BASE = process.env.E2E_BASE, OUT = process.argv[2] || '.';
const db = new pg.Pool();
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const browser = await chromium.launch(process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {});
let step = 0, current;
const errors = [];
const fail = async m => { await current?.screenshot({ path: `${OUT}/fail.png`, fullPage: true }).catch(() => {}); console.error('FAILED:', m, JSON.stringify(errors.slice(-5))); await browser.close(); process.exit(1); };
const expect = async (c, m, extra) => (c ? console.log(`ok ${++step} - ${m}`) : fail(m + (extra === undefined ? '' : ' ' + JSON.stringify(extra))));
for (const ev of ['unhandledRejection', 'uncaughtException']) process.on(ev, e => fail(String(e?.message ?? e).split('\n').slice(0, 5).join(' | ')));

const rows = fs.readFileSync(process.env.LIST, 'utf8').split('\n').filter(l => l.startsWith('| ') && !l.startsWith('| Who') && !l.startsWith('|---'))
  .map(l => l.split('|').slice(1, -1).map(c => c.trim())).map(([who, opens, email, password]) => ({ who, opens, email, password })).filter(r => r.password && r.password !== '-');
const who = re => rows.find(r => re.test(r.who)) ?? fail(`no account like ${re}: ${rows.map(r => r.who).join(', ')}`);
const acc = who(/^Accounts .*Member/), accHead = who(/^Accounts .*(Head|Lead)/), hr = who(/^HR Department Head/), emp = rows.find(r => /Sales/.test(r.who) && /Member/.test(r.who)) ?? who(/Team Member/);
const headRow = who(/Wabastore.*Department Head|^Department Head/);
const sa = { email: 'root@amuwa.com', password: process.env.SA_PASSWORD };
const idOf = async e => (await q('select id from profiles where email = $1', [e]))[0].id;
const empId = await idOf(emp.email);
const empName = (await q('select full_name from profiles where id = $1', [empId]))[0].full_name;

// ---- last month: full days, three late arrivals, one half day, a punch after 3 PM, an unpaid day, and an unpaid Saturday and Monday around a Sunday
const [{ m, last }] = await q(`select (date_trunc('month', now() at time zone 'Asia/Kolkata') - interval '1 month')::date::text m, (date_trunc('month', now() at time zone 'Asia/Kolkata') - interval '1 day')::date::text last`);
await q(`delete from attendance_records where attendance_date between $1 and $2`, [m, last]);
await q(`update employee_personal_details set joining_date = '2026-01-05' where profile_id in (select id from profiles)`);
await q(`insert into employee_personal_details (profile_id, joining_date) select id, '2026-01-05' from profiles on conflict (profile_id) do nothing`);
await q(`insert into attendance_records (profile_id, attendance_date, punch_in_at, punch_out_at)
  select p.id, g::date, (g::date + time '10:04') at time zone 'Asia/Kolkata', (g::date + time '19:02') at time zone 'Asia/Kolkata' from profiles p, generate_series($1::date, $2::date, interval '1 day') g
   where p.role <> 'SUPER_ADMIN' and extract(isodow from g) <> 7`, [m, last]);
const day = async (n, dow) => (await q(`select d::date::text d from generate_series($1::date, $2::date, interval '1 day') d where extract(isodow from d) = $3 offset $4 limit 1`, [m, last, dow, n]))[0].d;
const sat = await day(1, 6), mon = (await q(`select ($1::date + 2)::text d`, [sat]))[0].d;
const punch = (d, i, o) => q(`update attendance_records set punch_in_at = ($2::date + $3::time) at time zone 'Asia/Kolkata', punch_out_at = ($2::date + $4::time) at time zone 'Asia/Kolkata' where profile_id = $1 and attendance_date = $2`, [empId, d, i, o]);
for (const n of [0, 1, 2]) await punch(await day(n, 3), '11:10', '19:05');
await punch(await day(0, 4), '13:30', '19:00');
const late3 = await day(1, 5); await punch(late3, '15:20', '19:00');
await q(`delete from attendance_records where profile_id = $1 and attendance_date in ($2, $3)`, [empId, sat, mon]);
await q(`insert into leave_requests (employee_id, leave_type, start_date, end_date, reason, status) values ($1, 'FULL_DAY', $2, $2, 'Family function', 'APPROVED'), ($1, 'FULL_DAY', $3, $3, 'Family function', 'APPROVED')`, [empId, sat, mon]);

const signIn = async (a, viewport = { width: 1440, height: 950 }) => {
  const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata', acceptDownloads: true });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push(`${a.email}: ${e.message}`));
  current = p;
  await p.goto(BASE + '/login');
  await p.getByPlaceholder('name@amuwa.com').fill(a.email);
  await p.locator('input[type="password"]').first().fill(a.password);
  await p.locator('form button[type="submit"]').click();
  await p.locator('aside button').first().waitFor({ state: 'attached', timeout: 60000 });
  await p.waitForTimeout(1200);
  return p;
};
// whatever opens over the dashboard on the first visit (notices, reminders) is closed
const clear = async p => { for (let i = 0; i < 4; i++) { const b = p.getByRole('button', { name: /^(Close|Not now|Later|Got it|Dismiss|Skip|Maybe later)/ }); if (await b.first().isVisible().catch(() => false)) await b.first().click().catch(() => {}); else break; } };
const menu = async (p, label) => { await clear(p); await p.locator('aside button', { hasText: label }).first().click(); };
const shot = (p, name) => p.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
const setMonth = async p => { await p.getByLabel('Payroll month').fill(m.slice(0, 7)); await p.waitForTimeout(1500); };
const confirm = async (p, name) => p.getByRole('alertdialog').or(p.getByRole('dialog')).getByRole('button', { name }).last().click();

// ---- Accounts: the sidebar entry, the preview notice, the salary
let a = await signIn(acc);
await menu(a, /^Salary Management/);
await a.getByTestId('salary-table').waitFor({ timeout: 30000 });
await expect(await a.getByTestId('payroll-off').isVisible(), 'Accounts: Salary Management says payroll is a preview until it is switched on');
const row = (p, tid = 'salary-row') => p.getByTestId(tid).filter({ hasText: empName }).first();
await a.getByLabel('Search employees').fill(emp.email); await a.waitForTimeout(1200);
await row(a).getByRole('button', { name: 'Set salary' }).click();
await a.getByLabel(/^Monthly salary/).fill('10000'); await a.getByLabel(/^Reason/).fill('Joining salary');
await a.getByRole('button', { name: 'Save salary' }).click();
await a.getByRole('dialog').getByText('₹10,000.00').first().waitFor();
await a.keyboard.press('Escape'); await row(a).getByRole('button', { name: 'Edit salary' }).waitFor();
await expect((await row(a).innerText()).includes('₹10,000.00'), 'the monthly, per-day and half-day salary are in the list', await row(a).innerText());
await q(`insert into salary_rates (profile_id, monthly_salary, effective_from, request_id) select id, 18000 + (row_number() over (order by email)) * 1500, '2026-01-05', gen_random_uuid() from profiles where role <> 'SUPER_ADMIN' and id <> $1`, [empId]);
await a.getByLabel('Search employees').fill(''); await a.waitForTimeout(1500);
await shot(a, '1-accounts-salary-management');

// ---- the Managing Director switches payroll and the sandwich policy on
const s = await signIn(sa);
await menu(s, /^Money and reports/); await s.getByRole('tab', { name: 'Salary and payroll' }).or(s.getByRole('button', { name: 'Salary and payroll' })).first().click();
await s.getByRole('button', { name: 'Payroll rules' }).click();
await s.getByLabel(/^Payroll is switched on/).check(); await s.getByLabel('First payroll month').fill(m.slice(0, 7)); await s.getByLabel(/^Sandwich leave is switched on/).check();
await s.getByRole('button', { name: 'Save rules' }).click();
await s.getByText('Write who approved').waitFor();
await expect(true, 'switching payroll on is refused without the written approval');
await s.getByLabel(/^Who approved/).fill('Browser test: approved by the owner after the legal check');
await shot(s, '2-md-payroll-rules');
await s.getByRole('button', { name: 'Save rules' }).click(); await s.getByText('The payroll rules were saved.').waitFor();

// ---- HR: the day after 3 PM, the sandwich Sunday, then the whole month; never an amount
const h = await signIn(hr);
await menu(h, /Attendance & Payroll Verification/);
await h.getByTestId('payroll-hr').waitFor({ timeout: 30000 }); await setMonth(h);
await h.getByLabel('Search employees').fill(emp.email); await h.waitForTimeout(1200);
await expect(/Attendance to verify \(1\)/.test(await row(h, 'payroll-hr-row').innerText()) && /Sandwich day to decide/.test(await row(h, 'payroll-hr-row').innerText()), 'HR: the punch after 3 PM and the sandwich Sunday wait for a decision', await row(h, 'payroll-hr-row').innerText());
await row(h, 'payroll-hr-row').getByRole('button', { name: 'Review' }).click();
const dlg = h.getByRole('dialog');
await dlg.getByTestId('payroll-days').waitFor();
await shot(h, '3-hr-review-days');
await dlg.locator(`[data-date="${late3}"]`).getByRole('button', { name: 'Verify' }).click();
await dlg.getByLabel('The day counts as').selectOption('HALF_DAY'); await dlg.getByLabel(/^Reason/).fill('Was at a client visit before');
await dlg.getByRole('button', { name: 'Save', exact: true }).click();
await dlg.getByRole('button', { name: 'Decide' }).waitFor(); await dlg.getByRole('button', { name: 'Decide' }).click();
await dlg.getByLabel(/^Reason/).fill('Unpaid leave on Saturday and Monday'); await dlg.getByRole('button', { name: 'Apply sandwich leave' }).click();
await dlg.getByRole('button', { name: 'Verify this month' }).waitFor();
await expect(!/₹/.test(await dlg.innerText()), 'HR sees no salary amount');
await dlg.getByRole('button', { name: 'Verify this month' }).click(); await confirm(h, 'Verify'); await dlg.getByText(/^Verified/).first().waitFor();
await h.keyboard.press('Escape'); await h.getByLabel('Search employees').fill(''); await h.waitForTimeout(1500);
await h.getByRole('button', { name: /^Verify all ready/ }).click(); await confirm(h, 'Verify'); await h.getByText(/\d+ verified/).first().waitFor({ timeout: 30000 });
await h.waitForTimeout(1500); await shot(h, '4-hr-verification');

// ---- Accounts finalises. 31 days or fewer: 2 half days (1), 2 unpaid, 1 sandwich = 4 days
await a.bringToFront(); current = a;
await a.reload(); await a.getByTestId('salary-management').waitFor({ timeout: 30000 }); await clear(a);
await a.getByRole('tab', { name: 'Monthly payroll' }).click(); await setMonth(a);
const days = Number(last.slice(8));
const want = `₹${(10000 - Math.round(4 * 10000 / days * 100) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
await a.getByLabel('Search employees').fill(emp.email); await a.waitForTimeout(1500);
await expect((await row(a, 'payroll-row').innerText()).includes(want), `the payable salary is ${want}: 10,000 less 2 half days, 2 unpaid days and 1 sandwich day of ${days}`, await row(a, 'payroll-row').innerText());
await a.getByLabel('Search employees').fill(''); await a.waitForTimeout(1500);
await a.getByRole('button', { name: /^Finalise payroll/ }).click(); await confirm(a, 'Finalise payroll'); await a.getByText(/\d+ finalised/).first().waitFor({ timeout: 60000 });
await a.waitForTimeout(1500); await shot(a, '5-accounts-monthly-payroll');
const [dl] = await Promise.all([a.waitForEvent('download'), a.getByRole('button', { name: /^Export payroll/ }).click()]);
await dl.saveAs(`${OUT}/${dl.suggestedFilename()}`);
await expect(fs.statSync(`${OUT}/${dl.suggestedFilename()}`).size > 2000, `the month is exported (${dl.suggestedFilename()})`);
await a.getByLabel('Search employees').fill(emp.email); await a.waitForTimeout(1500);
await row(a, 'payroll-row').getByRole('button', { name: 'Breakdown' }).click();
const bd = a.getByRole('dialog'); await bd.getByTestId('payroll-days').waitFor();
await expect(await bd.getByTestId('payroll-day').count() === days, 'the breakdown shows every calendar day');
await bd.getByRole('button', { name: 'Add adjustment' }).click(); await bd.getByLabel(/^Amount/).fill('200'); await bd.getByLabel(/^What it is for/).fill('Professional tax'); await bd.getByRole('button', { name: 'Send for approval' }).click();
await bd.getByText('Waiting for a second person').waitFor();
await expect(await bd.getByRole('button', { name: 'Approve' }).count() === 0, 'whoever entered an adjustment cannot approve it');
await a.keyboard.press('Escape');

// ---- a second Accounts person approves and records the payment
const a2 = await signIn(accHead);
await menu(a2, /^Salary Management/); await a2.getByRole('tab', { name: 'Monthly payroll' }).click(); await setMonth(a2);
await a2.getByLabel('Search employees').fill(emp.email); await a2.waitForTimeout(1500);
await row(a2, 'payroll-row').getByRole('button', { name: 'Breakdown' }).click();
const b2 = a2.getByRole('dialog'); await b2.getByRole('button', { name: 'Approve' }).click(); await b2.getByText(/approved by/).waitFor();
await b2.getByRole('button', { name: 'Record payment' }).click(); await b2.getByLabel(/^Reference/).fill('UTR-TEST-1'); await b2.locator('form').getByRole('button', { name: 'Record payment' }).click();
await b2.getByText(/ref UTR-TEST-1/).waitFor();
await expect(true, 'the adjustment is approved by a second person and the payment is recorded');
await a2.waitForTimeout(3500); await shot(a2, '6-accounts-salary-breakdown');

// ---- the employee: behind the PIN, their own statement, every day, the PDF
const openWallet = async p => { await menu(p, /^Wallet/); const pins = p.locator('input[inputmode="numeric"]'); await pins.first().waitFor({ timeout: 20000 }); const n = await pins.count(); for (let i = 0; i < n; i++) await pins.nth(i).fill('4829'); await p.locator('form button[type="submit"]').last().click(); await p.getByTestId('wallet-tab-salary').click(); await p.getByTestId('salary-wallet').waitFor({ timeout: 20000 }); };
const e = await signIn(emp);
await openWallet(e);
await e.getByLabel('Month', { exact: true }).selectOption(m); await e.getByText('Final for the month.').waitFor();
const net = `₹${(10000 - Math.round(4 * 10000 / days * 100) / 100 - 200).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
await expect((await e.getByTestId('salary-payable').innerText()) === net, `the employee sees their payable salary, ${net}`, await e.getByTestId('salary-payable').innerText());
await expect(await e.getByTestId('payroll-day').count() === days, 'and every calendar day, Sundays included');
await e.getByTestId('salary-wallet').scrollIntoViewIfNeeded(); await shot(e, '7-employee-salary-wallet');
await e.getByTestId('payroll-days').scrollIntoViewIfNeeded(); await shot(e, '8-employee-daily-history');
const [pdf] = await Promise.all([e.waitForEvent('download'), e.getByRole('button', { name: /salary statement/i }).first().click()]);
await pdf.saveAs(`${OUT}/${pdf.suggestedFilename()}`);
await expect(fs.readFileSync(`${OUT}/${pdf.suggestedFilename()}`).subarray(0, 5).toString() === '%PDF-', `the salary statement downloads (${pdf.suggestedFilename()})`);
const token = await e.evaluate(() => { for (const st of [localStorage, sessionStorage]) for (const k of Object.keys(st)) { try { const v = JSON.parse(st.getItem(k)); if (v?.access_token) return v.access_token; } catch { /* next */ } } return null; });
const other = await idOf(acc.email);
for (const path of [`/payroll/employees/${other}`, `/payroll/employees/${empId}`, '/payroll/report', '/payroll/salaries', '/payroll/hr']) {
  const r = await fetch(`${BASE}/api/v1${path}`, { headers: { authorization: `Bearer ${token}` } });
  await expect(!!token && r.status === 403, `the employee is refused at ${path.replace(/[0-9a-f-]{36}/, ':id')}`, r.status);
}
const ph = await signIn(emp, { width: 390, height: 844 });
await ph.evaluate(() => 0);
await ph.close();

// ---- a Department Head of the employee gets nothing
const d = await signIn(headRow);
const dt = await d.evaluate(() => { for (const st of [localStorage, sessionStorage]) for (const k of Object.keys(st)) { try { const v = JSON.parse(st.getItem(k)); if (v?.access_token) return v.access_token; } catch { /* next */ } } return null; });
await expect(!!dt && (await fetch(`${BASE}/api/v1/payroll/report`, { headers: { authorization: `Bearer ${dt}` } })).status === 403, `a Department Head (${headRow.who}) is refused the payroll`);

// ---- the Managing Director's overview
await s.bringToFront(); current = s;
await s.reload(); await s.getByTestId('salary-management').waitFor({ timeout: 30000 }); await clear(s); await setMonth(s);
await s.getByTestId('payroll-cards').waitFor(); await expect(await s.getByText('Salary by department').isVisible(), 'the Managing Director sees the company, by department');
await shot(s, '9-md-payroll-overview');
// no page scrolls sideways on a phone
await s.setViewportSize({ width: 390, height: 844 }); await s.waitForTimeout(800);
await expect(await s.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'no sideways scroll on a phone: the overview'); await shot(s, '10-phone-md-overview');
await e.setViewportSize({ width: 390, height: 844 }); await e.waitForTimeout(800); current = e;
await expect(await e.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'no sideways scroll on a phone: the Salary Wallet');
await e.getByTestId('salary-wallet').scrollIntoViewIfNeeded(); await shot(e, '11-phone-salary-wallet');
await expect(errors.length === 0, 'no error in any page', errors);
console.log(`=== ${step} SALARY AND PAYROLL BROWSER CHECKS PASSED ===`);
await browser.close(); await db.end();
