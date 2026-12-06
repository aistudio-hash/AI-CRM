// Amuwa Design Studio weekly reports (20270328000100), in real browsers against the local stack, with each person's own account:
//   Team Member submits a daily report -> Team Lead approves -> Department Head (Mansi Wadekar) reviews the weekly reports, downloads the PDFs,
//   forwards them -> HR (Payal Chinchghare) and the Superadmin receive them in their dashboards, download them, add remarks, mark them reviewed
//   -> the Department Head sees the forwarding status and the remarks. Plus: no duplicates on a double click, nobody else gets in.
// No credentials live in this file: the Superadmin's password comes from E2E_PASSWORDS (made up by the runner); the others are made up here.
import { chromium } from 'playwright-core';
import crypto from 'node:crypto';
import fs from 'node:fs';
import pg from 'pg';
import { openPage } from './menuMap.mjs';

const BASE = process.env.E2E_BASE || 'http://localhost:3000';
const OUT = process.argv[2] || '.';
const SECRET = process.env.JWT_SECRET || 'local-test-secret-that-is-at-least-32-chars';
const PASSWORDS = JSON.parse(process.env.E2E_PASSWORDS || '{}');
if (process.env.SA_PASSWORD) PASSWORDS['root@amuwa.com'] = process.env.SA_PASSWORD;
const pwOf = email => { if (!PASSWORDS[email]) throw new Error(`no password for ${email}`); return PASSWORDS[email]; };
const secret = () => `${crypto.randomBytes(9).toString('base64url')}-Aa1`;
const sign = p => { const e = o => Buffer.from(JSON.stringify(o)).toString('base64url'); const h = e({ alg: 'HS256', typ: 'JWT' }), b = e({ iat: 1, exp: 2e9, ...p }); return `${h}.${b}.${crypto.createHmac('sha256', SECRET).update(`${h}.${b}`).digest('base64url')}`; };
const db = new pg.Pool();
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const idOf = async e => (await q('select id from public.profiles where email=$1', [e]))[0].id;
const call = async (who, method, path, body) => { const r = await fetch(BASE + '/api/v1' + path, { method, headers: { authorization: `Bearer ${sign({ sub: who, role: 'authenticated' })}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); const j = await r.json(); return { status: r.status, ...j }; };
const api = async (who, method, path, body) => { const j = await call(who, method, path, body); if (!j.success) throw new Error(path + JSON.stringify(j)); return j.data; };

const browser = await chromium.launch(process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {});
let step = 0; const ok = m => console.log(`ok ${++step} - ${m}`);
const errors = [];
let current;
const fail = async m => { await current?.screenshot({ path: `${OUT}/dsw-fail.png`, fullPage: true }).catch(() => {}); console.error('FAILED:', m, errors.length ? JSON.stringify(errors.slice(0, 4)) : ''); process.exit(1); };
const expect = (c, m, detail) => (c ? ok(m) : fail(detail === undefined ? m : `${m} ${JSON.stringify(detail)}`));
process.on('uncaughtException', e => fail(`an unexpected error: ${String(e.message).split('\n').slice(0, 4).join(' | ')}`));
process.on('unhandledRejection', e => fail(`an unexpected error: ${String(e?.message ?? e).split('\n').slice(0, 4).join(' | ')}`));
const login = async (email, viewport = { width: 1440, height: 900 }) => {
  const ctx = await browser.newContext({ viewport, acceptDownloads: true });
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push('pageerror: ' + e.message));
  p.on('console', m => m.type() === 'error' && !/Failed to load resource|fonts\.g|net::ERR/.test(m.text()) && errors.push('console: ' + m.text()));
  current = p;
  await p.goto(BASE + '/login');
  await p.getByPlaceholder('name@amuwa.com').fill(email);
  await p.locator('input[type="password"]').first().fill(pwOf(email));
  await p.locator('form button[type="submit"]').click();
  // the dev server compiles a dashboard's code the first time it is opened; a cold compile can stall the first load, so it is reloaded once
  const reached = await p.waitForSelector('nav button, #app-sidebar button', { timeout: 45000, state: 'attached' }).then(() => true, () => false);
  if (!reached) {
    await p.reload();
    await p.waitForSelector('nav button, #app-sidebar button', { timeout: 45000, state: 'attached' }).catch(() => fail(`${email} did not reach a dashboard`));
  }
  return p;
};
const wait = async (p, sel, m, t = 20000) => { current = p; await p.waitForSelector(sel, { timeout: t }).catch(() => fail(m)); };
const waitText = async (p, re, m, t = 20000) => { current = p; await p.waitForFunction(s => new RegExp(s).test(document.body.innerText), re.source, { timeout: t }).catch(() => fail(m)); };
// the shell dashboards have a nav; the department panels (HR) an aside with the id app-sidebar
const SIDEBAR = 'nav, #app-sidebar';
const navTo = async (p, label) => { current = p; await p.locator('nav button, #app-sidebar button').filter({ hasText: label }).first().click(); };
const tab = (p, name) => p.getByRole('tab', { name });
// the new menus: "Daily reports" is its own entry, or the Daily reports tab of "Reports and income" (a Department Head since 4.2)
const sideNav = p => p.locator('nav:not([aria-label="Quick navigation"]) button, #app-sidebar button');
const openDaily = async p => {
  current = p;
  const entry = sideNav(p).filter({ hasText: /^\s*Daily Reports?/i }).first();
  if (await entry.count()) return entry.click();
  await sideNav(p).filter({ hasText: /^\s*Reports and income/ }).first().click();
  await p.getByRole('tablist', { name: 'Reports and income sections' }).getByRole('tab', { name: /^Daily reports/ }).click();
};
// the tabs inside Weekly Reports (the page around it has its own "Team Reports" tab)
const wtab = (p, name) => p.getByTestId('dsw-weekly').getByRole('tab', { name });
/** Clicks something that downloads a file; returns the file's bytes. */
const download = async (p, click, m) => {
  current = p;
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }).catch(() => fail(`no download: ${m}`)), click()]);
  const path = await dl.path();
  return { name: dl.suggestedFilename(), bytes: fs.readFileSync(path) };
};
const isPdf = f => f.bytes.subarray(0, 5).toString() === '%PDF-' && f.bytes.length > 3000;

// ------------------------------------------------------------------ the people, made the way the Superadmin makes them
const sa = await idOf('root@amuwa.com');
const departments = await api(sa, 'GET', '/departments');
const ds = departments.find(d => d.slug === 'designstudio');
const hrDept = departments.find(d => d.slug === 'hr');
const general = (await api(sa, 'GET', `/teams?departmentId=${ds.id}`)).find(t => t.division === 'GENERAL');
const hrTeam = (await api(sa, 'GET', `/teams?departmentId=${hrDept.id}`))[0];
const person = async (email, fullName, extra) => { PASSWORDS[email] = secret(); return api(sa, 'POST', '/users', { email, fullName, password: PASSWORDS[email], ...extra }); };
const mansi = await person('mansi.e2e@amuwa.com', 'Mansi Wadekar', { role: 'DEPARTMENT_HEAD', departmentId: ds.id, position: 'Department Head' });
const tara = await person('tara.ds.e2e@amuwa.com', 'Tara Design Lead', { role: 'TEAM_HEAD', teamId: general.id, position: 'Design Lead' });
const mira = await person('mira.ds.e2e@amuwa.com', 'Mira Designer', { role: 'TEAM_MEMBER', teamId: general.id, position: 'Graphic Designer' });
// an HR employee is created with an HR designation, as HR's own form does
const payal = await person('payal.e2e@amuwa.com', 'Payal Chinchghare', { role: 'TEAM_MEMBER', teamId: hrTeam.id, details: { designation: 'HR Assistant', joiningDate: '2026-01-05', dateOfBirth: '1990-05-06', bloodGroup: 'B+', contactNumber: '+91 91234 56780', emergencyContact: '+91 98765 43200' } });
const otherHr = await person('hr.other.e2e@amuwa.com', 'Other HR', { role: 'TEAM_MEMBER', teamId: hrTeam.id, details: { designation: 'HR Assistant', joiningDate: '2026-01-05', dateOfBirth: '1990-05-06', bloodGroup: 'B+', contactNumber: '+91 91234 56781', emergencyContact: '+91 98765 43201' } });
// they joined a while ago, so this week's working days are expected
await q(`update public.profiles set approved_at = now() - interval '30 days' where id = any($1)`, [[mansi.id, tara.id, mira.id]]);
ok('fixture: Mansi Wadekar (Amuwa Design Studio Department Head), a Team Lead and a Team Member; Payal Chinchghare and another HR member');

// ------------------------------------------------------------------ the existing daily report: the member submits, the Team Lead approves
const member = await login('mira.ds.e2e@amuwa.com');
await openDaily(member);
await wait(member, '[data-testid="reports-workspace"]', 'the member\'s Daily Reports page did not open');
await wait(member, 'form[aria-label="Submit report"] textarea', 'the daily report form did not load');
await member.getByLabel('Report title').fill('Poster series');
await member.getByLabel(/^Work Completed/).fill('Designed the festival poster series in three sizes and shared the drafts with the client');
await member.getByLabel(/^Work Pending/).fill('Final colour corrections');
await member.getByLabel(/^Additional Note/).fill('Client review on Friday');
await member.getByTestId('report-submit').click();
await waitText(member, /Daily report submitted successfully/, 'the member\'s daily report was not submitted');
const [{ id: daily }] = await q(`select id from public.work_reports where author_id = $1 and title = 'Poster series'`, [mira.id]);
const lead = await login('tara.ds.e2e@amuwa.com');
await openDaily(lead);
await wait(lead, '[data-testid="reports-workspace"]', 'the Team Lead\'s Daily Reports page did not open');
await tab(lead, /^Review Queue/).click();   // (20270401000100) the optional reviews
await waitText(lead, /Poster series/, 'the Team Lead does not see the member\'s report');
await lead.getByRole('button', { name: 'Open report Poster series' }).click();
await wait(lead, '[data-testid="report-detail"]', 'the report did not open for the Team Lead');
await lead.getByRole('button', { name: 'Approve and send to Department Head' }).click();
let approved = false;
for (let i = 0; i < 40 && !approved; i++) { approved = (await q(`select tl_status from public.work_reports where id = $1`, [daily]))[0].tl_status === 'APPROVED'; if (!approved) await lead.waitForTimeout(500); }
expect(approved, 'the existing daily report flow works: submitted by the member, approved by the Team Lead');
// the Team Lead's own report (through the API: the same function the form calls)
const tlDaily = await api(tara.id, 'POST', '/work-reports', { title: 'Lead report', reportDate: (await q(`select (now() at time zone 'Asia/Kolkata')::date::text d`))[0].d, periodType: 'DAILY',
  periodStart: (await q(`select (now() at time zone 'Asia/Kolkata')::date::text d`))[0].d, periodEnd: (await q(`select (now() at time zone 'Asia/Kolkata')::date::text d`))[0].d,
  content: { workCompleted: 'Reviewed the poster drafts with the team and planned the brochure for next week', pendingWork: 'Brochure plan', remarks: 'All on track' } });
await api(tara.id, 'POST', `/work-reports/${tlDaily.id}/submit`, {});

// ------------------------------------------------------------------ Mansi: Daily Reports > Weekly Reports
const head = await login('mansi.e2e@amuwa.com');
await openDaily(head);
await wait(head, '[data-testid="reports-workspace"]', 'Mansi\'s Daily Reports page did not open');
expect(await tab(head, /^Weekly Reports/).isVisible(), 'the Weekly Reports subsection is in Mansi\'s Daily Reports (no new sidebar module)');
await tab(head, /^Weekly Reports/).click();
await wait(head, '[data-testid="dsw-summary"]', 'the weekly summary did not load');
const card = async label => Number(await head.getByTestId(`dsw-card-${label}`).innerText());
expect(await card('total-employees') === 2 && await card('reports-submitted') === 2 && await card('reports-approved') === 1 && await card('pending-approval') === 1 && await card('reports-forwarded') === 0,
  'summary cards: 2 employees, 2 reports submitted, 1 approved, 1 pending, nothing forwarded', [await card('total-employees'), await card('reports-submitted'), await card('reports-approved'), await card('pending-approval')]);
const missing = await card('reports-missing');
expect(missing >= 0, `missing reports are counted separately (${missing}), never as work`);
const miraRow = head.locator(`[data-testid="dsw-individual-row"][data-id="${mira.id}"]`);
const taraRow = head.locator(`[data-testid="dsw-individual-row"][data-id="${tara.id}"]`);
await wait(head, `[data-testid="dsw-individual-row"][data-id="${mira.id}"]`, 'the member is not in Individual Reports');
const miraText = await miraRow.innerText();
expect(/Mira Designer/.test(miraText) && /Graphic Designer/.test(miraText) && /Tara Design Lead/.test(miraText) && /General/.test(miraText) && /festival poster series/.test(miraText)
  && /Final colour corrections/.test(miraText) && /Client review on Friday/.test(miraText) && /Approved/.test(miraText), 'the member\'s weekly row: name, designation, team, Team Lead, work completed, pending, note, approval', miraText);
expect(/Team Lead/.test(await taraRow.innerText()) && /Reviewed the poster drafts/.test(await taraRow.innerText()), 'the Team Lead\'s own report is in the weekly reports');
await head.screenshot({ path: `${OUT}/dsw-1-head-individual.png`, fullPage: true });
// filters
await head.getByTestId('dsw-filter-approval').selectOption('APPROVED');
expect(await miraRow.count() === 1 && await taraRow.count() === 0, 'the approval-status filter');
await head.getByTestId('dsw-filter-approval').selectOption('');
await head.getByTestId('dsw-filter-member').selectOption(mira.id);
expect(await miraRow.count() === 1 && await taraRow.count() === 0, 'the Team Member filter');
await head.getByTestId('dsw-filter-member').selectOption('');
// view the individual report
await miraRow.getByRole('button', { name: /^View the individual report/ }).click();
await wait(head, '[data-testid="dsw-view"] [data-testid="dsw-person"]', 'the individual report did not open');
expect(/Work Completed/.test(await head.getByTestId('dsw-view').innerText()) && /Final colour corrections/.test(await head.getByTestId('dsw-view').innerText()), 'View Report shows the consolidated daily reports');
await head.keyboard.press('Escape');
// PDFs: individual, team, department
const indPdf = await download(head, () => miraRow.getByRole('button', { name: /as PDF$/ }).click(), 'individual PDF');
expect(isPdf(indPdf) && /Mira-Designer/.test(indPdf.name), 'Download PDF: the individual report', indPdf.name);
fs.writeFileSync(`${OUT}/dsw-individual.pdf`, indPdf.bytes);
await wtab(head, /^Team Reports/).click();
await wait(head, '[data-testid="dsw-teams"]', 'Team Reports did not open');
expect(/Mira Designer/.test(await head.getByTestId('dsw-teams').innerText()) && /Tara Design Lead/.test(await head.getByTestId('dsw-teams').innerText()), 'Team Reports: everyone of the team');
const teamPdf = await download(head, () => head.getByRole('button', { name: /Download the team report of General as PDF/ }).click(), 'team PDF');
expect(isPdf(teamPdf), 'Download PDF: the team report', teamPdf.name);
await wtab(head, /^Department Reports/).click();
await wait(head, '[data-testid="dsw-department"]', 'Department Reports did not open');
const deptPdf = await download(head, () => head.getByRole('button', { name: /Download the department report of .* as PDF/ }).click(), 'department PDF');
expect(isPdf(deptPdf), 'Download PDF: the department report', deptPdf.name);
fs.writeFileSync(`${OUT}/dsw-department.pdf`, deptPdf.bytes);
await head.screenshot({ path: `${OUT}/dsw-2-head-department.png`, fullPage: true });

// ------------------------------------------------------------------ forwarding: Send to HR needs a named HR member; the Superadmin names Payal
const root = await login('root@amuwa.com');
await openPage(root, 'Reports & Performance');   // Money and reports › Reports and performance (4.5)
await wait(root, '[data-testid="report-performance"]', 'the Superadmin\'s Reports & Performance did not open');
await tab(root, /^Department Weekly Reports/).click();
await waitText(root, /HR recipients of weekly reports/, 'the HR recipients panel is not shown');
await root.getByLabel('HR member to add').selectOption({ label: 'Payal Chinchghare' });
await root.getByRole('button', { name: 'Add HR recipient' }).click();
await wait(root, '[data-testid="dsw-hr-recipients"]', 'Payal was not added');
expect(/Payal Chinchghare/.test(await root.getByTestId('dsw-hr-recipients').innerText()), 'the Superadmin names Payal Chinchghare as the HR recipient (no name in the code)');

await head.getByRole('button', { name: /Forward the department report/ }).click();
await wait(head, '[data-testid="dsw-forward-dialog"] [data-testid="dsw-report"]', 'the forward dialog did not show the report to review');
expect(/Review and forward/.test(await head.locator('[role="dialog"]').first().innerText()), 'Mansi reviews the report before forwarding it');
// a double click on Send to Both sends once
await head.getByTestId('dsw-send-both').dblclick();
await waitText(head, /Department report sent to HR and Superadmin/, 'Send to Both did not confirm');
expect((await q(`select count(*)::int n from public.dsw_forwards where report_type = 'DEPARTMENT' and sent_by = $1`, [mansi.id]))[0].n === 1, 'Send to Both: saved once, even with a double click');
await wtab(head, /^Individual Reports/).click();
await miraRow.getByRole('button', { name: /^Forward the individual report/ }).click();
await wait(head, '[data-testid="dsw-forward-dialog"] [data-testid="dsw-report"]', 'the individual forward dialog did not open');
await head.getByTestId('dsw-send-hr').click();
await waitText(head, /Individual report sent to HR/, 'Send to HR did not confirm');
await taraRow.getByRole('button', { name: /^Forward the individual report/ }).click();
await wait(head, '[data-testid="dsw-forward-dialog"] [data-testid="dsw-report"]', 'the second forward dialog did not open');
await head.getByTestId('dsw-send-sa').click();
await waitText(head, /Individual report sent to Superadmin/, 'Send to Superadmin did not confirm');
await head.waitForFunction(([m, t]) => /HR: Sent/.test(document.querySelector(`[data-testid="dsw-individual-row"][data-id="${m}"]`)?.textContent ?? '')
  && /Superadmin: Sent/.test(document.querySelector(`[data-testid="dsw-individual-row"][data-id="${t}"]`)?.textContent ?? ''), [mira.id, tara.id], { timeout: 15000 }).catch(() => fail('the forwarding status does not show'));
ok('the forwarding status shows per report');
expect(await card('reports-forwarded') === 3, 'the Reports forwarded card counts them');
// sending the same unchanged report again is refused with a clear message
await miraRow.getByRole('button', { name: /^Forward the individual report/ }).click();
await wait(head, '[data-testid="dsw-forward-dialog"] [data-testid="dsw-report"]', 'the forward dialog did not open again');
await head.getByTestId('dsw-send-hr').click();
await waitText(head, /already sent to HR/, 'a duplicate was not refused');
ok('sending the unchanged report to HR again is refused');
await head.getByRole('button', { name: 'Cancel' }).click();
const notifications = (await q(`select count(*)::int n from public.notifications where type = 'DSW_WEEKLY_REPORT_RECEIVED' and recipient_id = $1`, [payal.id]))[0].n;
expect(notifications === 2, 'Payal is notified of the two reports sent to HR', notifications);

// ------------------------------------------------------------------ Payal: Reports > Department Weekly Reports
const hr = await login('payal.e2e@amuwa.com');
await waitText(hr, /Department Weekly Reports/, 'Payal has no Department Weekly Reports entry');
const hrNav = await hr.locator(SIDEBAR).first().innerText();
expect(/Reports[\s\S]*Department Weekly Repor/i.test(hrNav), 'Department Weekly Reports sits in Payal\'s Reports section');
await navTo(hr, /Department Weekly Reports/);
await wait(hr, '[data-testid="hr-department-weekly"] [data-testid="dsw-forward-row"]', 'Payal sees no forwarded report');
const hrRows = await hr.locator('[data-testid="dsw-forward-row"]').count();
const hrHead = await hr.locator('[data-testid="dsw-forwarded"] thead').innerText();
expect(hrRows === 2 && ['Department', 'Department Head', 'Reporting week', 'Report type', 'Received', 'HR review status', 'HR remarks'].every(h => hrHead.toLowerCase().includes(h.toLowerCase())),
  'Payal receives exactly the two reports sent to HR, with every column', [hrRows, hrHead]);
expect(/Mansi Wadekar/.test(await hr.locator('[data-testid="dsw-forwarded"]').innerText()) && /Amuwa Design Studio/.test(await hr.locator('[data-testid="dsw-forwarded"]').innerText()), 'with the department and the Department Head');
await hr.getByTestId('dsw-filter-type').selectOption('INDIVIDUAL');
await hr.waitForFunction(() => document.querySelectorAll('[data-testid="dsw-forward-row"]').length === 1).catch(() => fail('the report-type filter did not apply'));
ok('the report-type filter');
await hr.getByTestId('dsw-filter-type').selectOption('DEPARTMENT');
await hr.waitForFunction(() => document.querySelectorAll('[data-testid="dsw-forward-row"]').length === 1);
const hrPdf = await download(hr, () => hr.locator('[data-testid="dsw-forward-row"]').first().getByRole('button', { name: /Download PDF/ }).click(), 'HR PDF');
expect(isPdf(hrPdf), 'Payal downloads the department report as PDF');
await hr.locator('[data-testid="dsw-forward-row"]').first().getByRole('button', { name: /View report/ }).click();
await wait(hr, '[data-testid="dsw-forward-detail"] [data-testid="dsw-report"]', 'Payal cannot open the report');
expect(/Mira Designer/.test(await hr.getByTestId('dsw-forward-detail').innerText()) && /Tara Design Lead/.test(await hr.getByTestId('dsw-forward-detail').innerText()), 'Payal reads the complete department report');
await hr.locator('#dsw-remarks').fill('Received. Please make sure every member reports daily.');
await hr.getByTestId('dsw-mark-reviewed').click();
await waitText(hr, /Marked as reviewed/, 'the review was not saved');
await hr.screenshot({ path: `${OUT}/dsw-3-hr.png`, fullPage: true });
await hr.keyboard.press('Escape');
await hr.getByTestId('dsw-filter-review').selectOption('REVIEWED');
await hr.waitForFunction(() => /Please make sure every member reports daily/.test(document.querySelector('[data-testid="dsw-forwarded"]')?.textContent ?? ''), null, { timeout: 15000 })
  .catch(() => fail('the reviewed report and its remarks are not listed'));
ok('HR review status and remarks are saved and filterable');

// ------------------------------------------------------------------ the Superadmin: Reports & Performance > Department Weekly Reports
await root.reload();
await openPage(root, 'Reports & Performance');   // Money and reports › Reports and performance (4.5)
await tab(root, /^Department Weekly Reports/).click();
await wait(root, '[data-testid="dsw-forward-row"]', 'the Superadmin sees no forwarded report');
expect(await root.locator('[data-testid="dsw-forward-row"]').count() === 2, 'the Superadmin receives the two reports sent to the Superadmin (department and Tara\'s)');
const saNav = await root.locator('nav').first().innerText();
expect(!/Amuwa Design Studio/.test(saNav), 'no Amuwa Design Studio module was added to the Superadmin\'s sidebar');
const saPdf = await download(root, () => root.locator('[data-testid="dsw-forward-row"]').first().getByRole('button', { name: /Download PDF/ }).click(), 'Superadmin PDF');
expect(isPdf(saPdf), 'the Superadmin downloads a forwarded report');
await root.locator('[data-testid="dsw-forward-row"]').first().getByRole('button', { name: /View report/ }).click();
await wait(root, '[data-testid="dsw-review"]', 'the Superadmin cannot review');
await root.locator('#dsw-remarks').fill('Good week.');
await root.getByTestId('dsw-mark-reviewed').click();
await waitText(root, /Marked as reviewed/, 'the Superadmin\'s review was not saved');
await root.screenshot({ path: `${OUT}/dsw-4-superadmin.png`, fullPage: true });

// ------------------------------------------------------------------ Mansi: the forwarding status and the remarks; still there after signing in again
await head.close();
const head2 = await login('mansi.e2e@amuwa.com');
await openDaily(head2);
await tab(head2, /^Weekly Reports/).click();
await wtab(head2, /^Forwarded Reports/).click();
await wait(head2, '[data-testid="dsw-forward-row"]', 'Mansi\'s forwarded reports are not listed after signing in again');
const hist = await head2.locator('[data-testid="dsw-forwarded"]').innerText();
expect(await head2.locator('[data-testid="dsw-forward-row"]').count() === 3 && /HR: Reviewed/.test(hist) && /Superadmin: Reviewed/.test(hist) && /Please make sure every member reports daily/.test(hist) && /Good week/.test(hist),
  'Mansi sees every report she forwarded, each recipient\'s review and remarks, after signing in again', hist);
expect((await q(`select count(*)::int n from public.notifications where type = 'DSW_WEEKLY_REPORT_REVIEWED' and recipient_id = $1`, [mansi.id]))[0].n >= 2, 'Mansi is notified of the reviews');
await head2.screenshot({ path: `${OUT}/dsw-5-head-forwarded.png`, fullPage: true });
await wtab(head2, /^Individual Reports/).click();
await head2.getByTestId('dsw-period-previous').click();
await wait(head2, '[data-testid="dsw-summary"]', 'the previous week did not load');
ok('the previous week loads (history)');

// ------------------------------------------------------------------ nobody else
const deny = async (who, path, method = 'GET', body) => (await call(who, method, path, body)).status;
const week = (await q(`select (d - (extract(isodow from d)::int - 1))::text m, (d - (extract(isodow from d)::int - 1) + 6)::text s from (select (now() at time zone 'Asia/Kolkata')::date d) x`))[0];
const wabDh = await idOf('dh@amuwa.com');
const fwdId = (await q(`select id from public.dsw_forwards where report_type = 'DEPARTMENT' limit 1`))[0].id;
expect(await deny(mira.id, `/design-studio/weekly?from=${week.m}&to=${week.s}`) === 403 && await deny(tara.id, `/design-studio/weekly?from=${week.m}&to=${week.s}`) === 403
  && await deny(wabDh, `/design-studio/weekly?from=${week.m}&to=${week.s}`) === 403, 'the Team Member, the Team Lead and another department\'s head cannot read the weekly reports (403)');
expect(await deny(otherHr.id, '/design-studio/weekly/forwards') === 403 && await deny(otherHr.id, `/design-studio/weekly/forwards/${fwdId}`) === 404
  && await deny(wabDh, `/design-studio/weekly/forwards/${fwdId}`) === 404, 'another HR member and another department\'s head cannot open a forwarded report');
expect(await deny(tara.id, '/design-studio/weekly/forwards', 'POST', { type: 'DEPARTMENT', from: week.m, to: week.s, targets: ['HR'], requestId: crypto.randomUUID() }) === 403, 'nobody but the head forwards');
const otherHrPage = await login('hr.other.e2e@amuwa.com');
await otherHrPage.waitForTimeout(1500);
expect(!/Department Weekly Reports/.test(await otherHrPage.locator(SIDEBAR).first().innerText()), 'an HR member who is not named has no Department Weekly Reports entry');
expect((await q(`select count(*)::int n from public.work_reports where author_id = any($1)`, [[mira.id, tara.id]]))[0].n === 2, 'the daily reports are unchanged (nothing copied or deleted)');

await expect(errors.filter(e => !/40[134]|409|422/.test(e)).length === 0, 'no errors in the browsers', errors);
await browser.close();
await db.end();
console.log('=== DESIGN STUDIO WEEKLY REPORTS E2E PASSED ===');
