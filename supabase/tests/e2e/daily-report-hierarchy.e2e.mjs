// Daily reports, direct visibility through the hierarchy (migration 20270401000100), in real browsers.
//   A Team Member submits with no assigned task (the form), others with and without tasks; the report is visible at once, before any review, to
//   the Team Lead (a card per member), the Department Head (Team Lead Reports, Team Member Reports by team) and the Operations Head (a box per
//   assigned department: Department Head, Team Lead and Team Member reports). Cards open the report in full; filters; desktop and phone.
// Real browsers against the local stack (Postgres + PostgREST + gateway + the web app). No credentials live in this file: staff passwords come
// from E2E_PASSWORDS (made up by the runner) and the Operations Head made here gets a password made up at run time.
import { chromium } from 'playwright-core';
import crypto from 'node:crypto';
import fs from 'node:fs';
import pg from 'pg';

const BASE = process.env.E2E_BASE || 'http://localhost:3000';
const OUT = process.argv[2] || '.';
const TW = process.env.E2E_TAILWIND_FILE ? fs.readFileSync(process.env.E2E_TAILWIND_FILE) : null;
const SECRET = process.env.JWT_SECRET || 'local-test-secret-that-is-at-least-32-chars';
const PASSWORDS = JSON.parse(process.env.E2E_PASSWORDS || '{}');
const pwOf = email => { if (!PASSWORDS[email]) throw new Error(`E2E_PASSWORDS has no password for ${email}`); return PASSWORDS[email]; };
const secret = () => `${crypto.randomBytes(9).toString('base64url')}-Aa1`;
const sign = p => { const e = o => Buffer.from(JSON.stringify(o)).toString('base64url'); const h = e({ alg: 'HS256', typ: 'JWT' }), b = e({ iat: 1, exp: 2e9, ...p }); return `${h}.${b}.${crypto.createHmac('sha256', SECRET).update(`${h}.${b}`).digest('base64url')}`; };
const db = new pg.Pool();
const q = async (sql, args = []) => (await db.query(sql, args)).rows;
const idOf = async e => (await q('select id from public.profiles where email=$1', [e]))[0].id;
const call = async (token, method, path, body) => { const r = await fetch(BASE + '/api/v1' + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); const j = await r.json(); return { status: r.status, ...j }; };
const api = async (who, method, path, body) => { const j = await call(sign({ sub: who, role: 'authenticated' }), method, path, body); if (!j.success) throw new Error(path + JSON.stringify(j)); return j.data; };

const browser = await chromium.launch(process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {});
let step = 0; const ok = m => console.log(`ok ${++step} - ${m}`);
const errors = [];
let current;
const fail = async m => { await current?.screenshot({ path: `${OUT}/daily-hierarchy-fail.png`, fullPage: true }).catch(() => {}); console.error('FAILED:', m, errors.length ? JSON.stringify(errors.slice(0, 4)) : ''); process.exit(1); };
const expect = (c, m, detail) => (c ? ok(m) : fail(detail === undefined ? m : `${m} ${JSON.stringify(detail)}`));
process.on('uncaughtException', e => fail(`an unexpected error: ${String(e.message).split('\n').slice(0, 4).join(' | ')}`));
process.on('unhandledRejection', e => fail(`an unexpected error: ${String(e?.message ?? e).split('\n').slice(0, 4).join(' | ')}`));
const login = async (email, viewport = { width: 1440, height: 900 }, ready = 'nav button') => {
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2 });
  if (TW) await ctx.route(/cdn\.tailwindcss\.com/, r => r.fulfill({ body: TW, contentType: 'application/javascript' }));
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push('pageerror: ' + e.message));
  p.on('console', m => m.type() === 'error' && !/Failed to load resource|fonts\.g|net::ERR/.test(m.text()) && errors.push('console: ' + m.text()));
  current = p;
  await p.goto(BASE + '/login');
  await p.getByPlaceholder('name@amuwa.com').fill(email);
  await p.locator('input[type="password"]').first().fill(pwOf(email));
  await p.locator('form button[type="submit"]').click();
  await p.waitForSelector(ready, { timeout: 25000, state: 'attached' }).catch(() => fail(`${email} did not reach a dashboard (${ready})`));
  return p;
};
const wait = async (p, sel, m, t = 20000) => { current = p; await p.waitForSelector(sel, { timeout: t }).catch(() => fail(m)); };
// an opened report box has loaded once its Work Completed field is there
const loaded = async (p, m) => { current = p; await p.waitForFunction(() => [...document.querySelectorAll('[data-testid="daily-report-detail"]')].every(e => e.querySelector('[data-testid="detail-work-completed"]')), null, { timeout: 20000 }).catch(() => fail(m)); };
const live = async (p, fn, m, t = 25000, arg) => { current = p; await p.waitForFunction(fn, arg, { timeout: t }).catch(() => fail(`not shown: ${m}`)); };
// the new menus: "Daily reports" is its own entry, or the Daily reports tab of "Reports and income" (Sales and Department Heads)
const reportsEntry = p => p.locator('nav:not([aria-label="Quick navigation"]) button').filter({ hasText: /^\s*(Daily )?Reports(\s*\d+)?\s*$/i }).first();
const openDaily = async p => {
  if (await reportsEntry(p).count()) return reportsEntry(p).click();
  await p.locator('nav:not([aria-label="Quick navigation"]) button').filter({ hasText: /^\s*Reports and income(\s*\d+)?\s*$/ }).first().click();
  await p.getByRole('tablist', { name: 'Reports and income sections' }).getByRole('tab', { name: 'Daily reports', exact: true }).click();
};
const openReports = async p => {
  current = p;
  await openDaily(p);
  await wait(p, '[data-testid="reports-workspace"]', 'the Reports page did not open');
};
const tab = (p, name) => p.getByRole('tab', { name });
const card = (p, name) => p.locator('[data-testid="daily-report-person"]').filter({ hasText: name }).first();
const cardStatus = async (p, name) => card(p, name).getAttribute('data-status');
const shot = (p, name) => p.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });

// ------------------------------------------------------------------ fixture: an Operations Head of Wabastore and Accounts; a task for Rahul
const sa = await idOf('root@amuwa.com');
const wab = (await q(`select id from departments where slug = 'wabastore'`))[0].id;
const acc = (await q(`select d.id from departments d join profiles p on p.department_id = d.id where p.email = 'acc.head@amuwa.com'`))[0].id;
const [{ id: opsHome }] = await q(`insert into departments (slug, name) values ('ops-home-dr', 'Operations Home') returning id`);
const OPS = 'ops.daily@amuwa.com';
PASSWORDS[OPS] = secret();
const ops = await api(sa, 'POST', '/users', { email: OPS, fullName: 'Olive Ops', password: PASSWORDS[OPS], role: 'DEPARTMENT_HEAD', departmentId: opsHome, operationsHead: true });
await api(sa, 'POST', `/operations/heads/${ops.id}/scope`, { departmentIds: [wab, acc], primaryDepartmentIds: [wab, acc] });
const dhId = await idOf('dh@amuwa.com');
const [{ id: rahulTask }] = await q(
  `insert into public.work_tasks (department_id, team_id, title, assigned_by, assignee_id, status, progress)
   select p.department_id, p.team_id, 'Follow up the twelve demo leads', $1, p.id, 'IN_PROGRESS', 60 from public.profiles p where p.email = 'rahul@amuwa.com' returning id`, [dhId]);
await q(`update public.profiles set position = 'Sales Executive' where email = 'neha@amuwa.com'`);
await q(`update public.profiles set position = 'Support Executive' where email in ('tm.delivery@amuwa.com', 'tm2.delivery@amuwa.com')`);
await q(`update public.profiles set position = 'Team Lead' where email in ('lead@amuwa.com', 'tl.delivery@amuwa.com')`);
ok('fixture: an Operations Head manages Wabastore and Accounts; Rahul has a task, Neha and Mohan have none');

const today = (await q(`select (now() at time zone 'Asia/Kolkata')::date::text d`))[0].d;
const submit = async (email, content) => {
  const who = await idOf(email);
  const r = await api(who, 'POST', '/work-reports', { title: 'Daily report', reportDate: today, periodType: 'DAILY', periodStart: today, periodEnd: today, content });
  return (await api(who, 'POST', `/work-reports/${r.id}/submit`, {})).id;
};

// ------------------------------------------------------------------ 1. Scenario B through the form: Neha has no assigned task
const neha = await login('neha@amuwa.com');
await openReports(neha);
await live(neha, () => /No tasks are assigned to you/.test(document.body.innerText), 'the form says no task is assigned, without blocking');
const intro = await neha.getByRole('form', { name: 'Submit report' }).innerText();
await expect(/visible at once to/.test(intro) && /Lead Person/.test(intro) && /Dev Head/.test(intro) && /Olive Ops/.test(intro), 'the form names the Team Lead, the Department Head and the Operations Head', intro.slice(0, 300));
await neha.locator('textarea').nth(0).fill('Answered fourteen customer calls about the new plans and updated each lead with the outcome and next step for follow up.');
await neha.locator('textarea').nth(1).fill('Two customers asked for a call back tomorrow morning about the yearly plan.');
await neha.locator('textarea').nth(2).fill('The dialler was slow after lunch.');
await expect(/\/ 100 words/.test(await neha.getByTestId('report-count-pendingWork').innerText()), 'Work Pending counts up to 100 words');
await neha.getByTestId('report-submit').click();
await live(neha, () => /Daily report submitted successfully\. It is now visible to/.test(document.body.innerText), 'Neha\'s report (no task) is submitted and visible to the hierarchy');
await shot(neha, 'daily-1-member-submitted-without-task');

// Scenario A and the other levels, through the same functions the form calls
await submit('rahul@amuwa.com', { assignedTasks: [rahulTask], workCompleted: 'Called the twelve demo leads, booked three demos for Thursday and sent the price list to five of them.', pendingWork: 'Four leads did not pick up; try again tomorrow.' });
await submit('tm.delivery@amuwa.com', { workCompleted: 'Set up WhatsApp templates for two new clients and tested the welcome flow with each of them end to end.' });
await submit('lead@amuwa.com', { workCompleted: 'Reviewed the sales pipeline with the team, coached Neha on objection handling and planned the weekly targets.', remarks: 'Team morale is good.' });
await submit('tl.delivery@amuwa.com', { workCompleted: 'Checked every open delivery ticket, reassigned two urgent ones and confirmed the go-live dates with three clients.' });
await submit('dh@amuwa.com', { workCompleted: 'Reviewed revenue for the week with both Team Leads, approved two discounts and planned the hiring for the support team.' });
await submit('acc.member@amuwa.com', { workCompleted: 'Reconciled the payments of the last week against the bank statement and sent the three differences to the client team.' });
ok('Rahul (with a task), Mohan (no task), both Team Leads, the Department Head and an Accounts member submit; Rina submits nothing');

// helpers for the redesigned page: a section's cards, the summary numbers, a filter by its label
const section = (p, id) => p.getByTestId(id);
const namesIn = async (p, id) => (await section(p, id).locator('[data-testid="daily-report-person"] p.font-bold').allInnerTexts()).map(x => x.trim());
const summary = async p => { const t = await p.getByTestId('daily-report-summary').innerText(); const n = l => Number((t.match(new RegExp('(\\d+)\\s*' + l)) || [])[1]);; return { total: n('Total Employees'), submitted: n('Reports Submitted'), pending: n('Reports Pending'), text: t }; };
const settle = p => live(p, () => !document.querySelector('[data-testid="daily-report-hierarchy"] [aria-busy="true"]'), 'the list reloads');
// filters are looked up inside the Daily Reports filter bar (the dashboard may have other fields with the same label)
const fl = (p, label) => p.getByTestId('daily-report-filters').getByLabel(label, { exact: true });
const pick = async (p, label, value) => { await fl(p, label).selectOption(value); await p.waitForTimeout(150); await settle(p); };
const optionLabels = async (p, label) => fl(p, label).locator('option').allInnerTexts();
const cardCount = async p => p.locator('[data-testid="daily-report-person"]').count();

// ------------------------------------------------------------------ 2. the Team Lead: a card per Team Member, a Team Member filter, the report inside the card
const lead = await login('lead@amuwa.com');
await openReports(lead);
await tab(lead, /^Team Member Reports/).click();
await wait(lead, '[data-testid="daily-report-person"]', 'the Team Lead\'s member cards did not show');
await expect(await lead.getByRole('heading', { name: 'Team Member Reports', exact: true }).isVisible(), 'the page heading');
const tlFilters = await lead.getByTestId('daily-report-filters').innerText();
await expect(/Team Member/.test(tlFilters) && /Date/.test(tlFilters) && /Report Submission Status/.test(tlFilters) && /Clear Filters/.test(tlFilters), 'the Team Lead\'s filters: Team Member, Date, Report Submission Status, Clear Filters', tlFilters);
await expect(await cardStatus(lead, 'Neha Shah') === 'SUBMITTED' && await cardStatus(lead, 'Rahul Mehta') === 'SUBMITTED', 'the Team Lead sees both members\' reports as Submitted, without approving them');
await expect(await lead.locator('[data-testid="daily-report-person"]').filter({ hasText: 'Mohan Member' }).count() === 0, 'and only their own team (not the Delivery team)');
const tlOpts = await optionLabels(lead, 'Team Member');
await expect(tlOpts[0] === 'All Team Members' && tlOpts.includes('Neha Shah') && tlOpts.includes('Rahul Mehta') && !tlOpts.includes('Mohan Member'), 'the Team Member dropdown: All Team Members and only their own members', tlOpts);
const tlCard = await card(lead, 'Neha Shah').innerText();
await expect(/Sales Executive/.test(tlCard) && /Team:/.test(tlCard) && /Submission time/.test(tlCard) && /Submitted/.test(tlCard) && /View Report/.test(tlCard) && !/Approv|Pending Submission/.test(tlCard),
  'the card: name, designation, team, Submitted, submission time, View Report (no approval status)', tlCard);
await pick(lead, 'Team Member', await fl(lead, 'Team Member').locator('option', { hasText: 'Neha Shah' }).getAttribute('value'));
await expect(await cardCount(lead) === 1 && (await summary(lead)).total === 1, 'choosing a Team Member shows that member\'s card only, and the summary follows');
await lead.getByTestId('clear-filters').click();
await settle(lead);
await expect(await cardCount(lead) === 2, 'Clear Filters brings every member back');
await shot(lead, 'daily-2-team-lead-dashboard');
await lead.getByRole('button', { name: 'View Neha Shah\'s daily report' }).click();
await wait(lead, '[data-testid="daily-report-detail"]', 'Neha\'s report did not open');
await loaded(lead, 'Neha\'s report did not load');
const nehaDetail = await card(lead, 'Neha Shah').getByTestId('daily-report-detail').innerText();
await expect(/Answered fourteen customer calls/.test(nehaDetail) && /Two customers asked for a call back/.test(nehaDetail) && /The dialler was slow/.test(nehaDetail)
  && /Work Completed/.test(nehaDetail) && /Work Pending/.test(nehaDetail) && /Additional Note/.test(nehaDetail) && /Submitted without assigned tasks/.test(nehaDetail) && /Submission time/.test(nehaDetail),
  'the report opens inside the card, in full: the three fields, submitted without assigned tasks', nehaDetail.slice(0, 500));
await expect(await lead.getByTestId('daily-report-detail').count() === 1, 'the other cards stay closed');
await lead.getByRole('button', { name: 'View Rahul Mehta\'s daily report' }).click();
await live(lead, () => document.querySelectorAll('[data-testid="daily-report-detail"]').length === 2, 'a second report opens on its own');
await loaded(lead, 'the second report did not load');
await shot(lead, 'daily-3-team-lead-expanded-report');
await card(lead, 'Neha Shah').getByTestId('close-report').click();
await live(lead, () => document.querySelectorAll('[data-testid="daily-report-detail"]').length === 1, 'Close Report closes that report only');
ok('reports open and close independently');

// ------------------------------------------------------------------ 3. the Department Head: Team Lead / Team filter, Team Lead Reports and Team Member Reports
const head = await login('dh@amuwa.com');
await openReports(head);
await tab(head, /^Department Reports/).click();
await wait(head, '[data-testid="daily-report-summary"]', 'the Department Head\'s summary did not show');
const dhSum = await summary(head);
await expect(dhSum.total === await cardCount(head) && dhSum.submitted + dhSum.pending <= dhSum.total && dhSum.submitted >= 5, 'the summary: Total Employees, Reports Submitted, Reports Pending match the cards', dhSum);
await expect(await section(head, 'section-team-leads').isVisible() && await section(head, 'section-team-members').isVisible(), 'two separate sections: Team Lead Reports and Team Member Reports');
const dhLeads = await namesIn(head, 'section-team-leads');
const dhMembers = await namesIn(head, 'section-team-members');
await expect(dhLeads.includes('Lead Person') && dhLeads.includes('Dina Delivery') && !dhLeads.includes('Neha Shah'), 'Team Lead Reports: the Team Leads only', dhLeads);
await expect(['Rahul Mehta', 'Neha Shah', 'Mohan Member', 'Rina Rao'].every(n => dhMembers.includes(n)) && !dhMembers.includes('Lead Person'), 'Team Member Reports: every member of every team', dhMembers);
await expect(await cardStatus(head, 'Rina Rao') === 'PENDING' && /Not Submitted/.test(await card(head, 'Rina Rao').innerText()), 'Rina, who sent nothing, is shown as Not Submitted (her card is not hidden)');
const dhOpts = await optionLabels(head, 'Team Lead / Team');
await expect(dhOpts[0] === 'All Teams' && dhOpts.some(o => /Dina Delivery/.test(o)) && dhOpts.some(o => /Lead Person/.test(o)), 'the Team Lead / Team dropdown names every Team Lead', dhOpts);
await shot(head, 'daily-4-department-head-dashboard');
await pick(head, 'Team Lead / Team', await fl(head, 'Team Lead / Team').locator('option', { hasText: 'Dina Delivery' }).getAttribute('value'));
const dinaLeads = await namesIn(head, 'section-team-leads');
const dinaMembers = await namesIn(head, 'section-team-members');
await expect(dinaLeads.join() === 'Dina Delivery' && dinaMembers.includes('Mohan Member') && dinaMembers.includes('Rina Rao') && !dinaMembers.includes('Neha Shah'),
  'choosing a Team Lead shows their own report and their members\' reports only', { dinaLeads, dinaMembers });
await expect((await summary(head)).total === dinaLeads.length + dinaMembers.length, 'the summary follows the filter');
await shot(head, 'daily-4b-department-head-team-filter');
await head.getByTestId('clear-filters').click();
await settle(head);
await head.getByRole('button', { name: 'View Rahul Mehta\'s daily report' }).click();
await wait(head, '[data-testid="detail-tasks"]', 'Rahul\'s report did not open with its task');
await expect(/Follow up the twelve demo leads/.test(await head.getByTestId('detail-tasks').innerText()), 'a report with an assigned task shows the task');
await shot(head, 'daily-5-department-head-expanded-report');

// ------------------------------------------------------------------ 4. the Operations Head: Department filter; Department Head, Team Lead and Team Member Reports
const opsHead = await login(OPS, undefined, 'text=Choose a department');
await opsHead.getByText('Open dashboard').first().click();
await wait(opsHead, 'nav button', 'the Operations Head dashboard did not open');
await openReports(opsHead);
await wait(opsHead, '[data-testid="section-department-heads"]', 'the Operations Head\'s sections did not show');
await expect(await opsHead.getByRole('heading', { name: 'Department Reports', exact: true }).isVisible(), 'the heading Department Reports');
await expect(!/awaiting your decision/i.test(await opsHead.getByTestId('reports-workspace').innerText()), 'no "awaiting your decision" heading in Daily Reports');
const depOpts = await optionLabels(opsHead, 'Department');
await expect(depOpts[0] === 'All Assigned Departments' && depOpts.some(o => /Wabastore/i.test(o)) && depOpts.some(o => /Accounts/i.test(o)) && depOpts.length === 3, 'the Department dropdown: All Assigned Departments and the two assigned departments', depOpts);
const opsHeads = await namesIn(opsHead, 'section-department-heads');
const opsLeads = await namesIn(opsHead, 'section-team-leads');
const opsMembers = await namesIn(opsHead, 'section-team-members');
await expect(opsHeads.includes('Dev Head') && !opsHeads.includes('Lead Person'), 'Department Head Reports: the Department Heads', opsHeads);
await expect(opsLeads.includes('Lead Person') && opsLeads.includes('Dina Delivery'), 'Team Lead Reports: the Team Leads (not only the Department Heads)', opsLeads);
await expect(['Neha Shah', 'Mohan Member', 'Arun Accounts', 'Rina Rao'].every(n => opsMembers.includes(n)), 'Team Member Reports: the members of both departments, with and without tasks, without any approval', opsMembers);
await expect(await cardStatus(opsHead, 'Dev Head') === 'SUBMITTED' && /Department:/.test(await card(opsHead, 'Neha Shah').innerText()), 'the cards name the department');
const opsSum = await summary(opsHead);
await expect(opsSum.total === opsHeads.length + opsLeads.length + opsMembers.length, 'the summary counts every card', opsSum);
await shot(opsHead, 'daily-6-operations-head-dashboard');
await pick(opsHead, 'Department', await fl(opsHead, 'Department').locator('option', { hasText: /Accounts/i }).getAttribute('value'));
const accAll = [...await namesIn(opsHead, 'section-department-heads'), ...await namesIn(opsHead, 'section-team-leads'), ...await namesIn(opsHead, 'section-team-members')];
await expect(accAll.includes('Arun Accounts') && !accAll.includes('Neha Shah') && !accAll.includes('Dev Head'), 'one department: only its employees and reports', accAll);
await shot(opsHead, 'daily-6b-operations-head-department-filter');
await opsHead.getByTestId('clear-filters').click();
await settle(opsHead);
await opsHead.getByRole('button', { name: 'View Mohan Member\'s daily report' }).click();
await wait(opsHead, '[data-testid="daily-report-detail"]', 'Mohan\'s report did not open for the Operations Head');
await loaded(opsHead, 'Mohan\'s report did not load');
await expect(/Set up WhatsApp templates/.test(await opsHead.getByTestId('daily-report-detail').innerText()), 'the Operations Head opens a Team Member\'s report in full (no task)');
await shot(opsHead, 'daily-7-operations-head-expanded-report');
await pick(opsHead, 'Report Submission Status', 'PENDING');
const pendingNames = [...await namesIn(opsHead, 'section-team-leads'), ...await namesIn(opsHead, 'section-team-members')];
await expect(pendingNames.includes('Rina Rao') && !pendingNames.includes('Neha Shah'), 'Not Submitted: Rina, not those who submitted', pendingNames);
await pick(opsHead, 'Report Submission Status', '');
await fl(opsHead, 'Employee Name').fill('Arun');
await live(opsHead, () => /Arun Accounts/.test(document.querySelector('[data-testid="daily-report-hierarchy"]')?.innerText ?? '')
  && !/Rahul Mehta/.test(document.querySelector('[data-testid="daily-report-hierarchy"]')?.innerText ?? ''), 'the employee name filter');
ok('the employee name filter');
// an earlier date: nobody wrote a report then (Not Submitted or no report due), and the cards are still shown
const yesterday = (await q(`select ((now() at time zone 'Asia/Kolkata')::date - 1)::text d`))[0].d;
await opsHead.getByTestId('clear-filters').click();
await settle(opsHead);
await fl(opsHead, 'Date').fill(yesterday);
await settle(opsHead);
await expect(await opsHead.locator('[data-testid="daily-report-person"][data-status="SUBMITTED"]').count() === 0 && await cardCount(opsHead) === opsSum.total, 'an earlier date: every employee card, none submitted');

// ------------------------------------------------------------------ 5. the Team Member: My Reports in the same card layout
await neha.reload();
await openReports(neha);
await tab(neha, /^My Reports/).click();
await wait(neha, '[data-testid="my-report-card"]', 'the member\'s report cards did not show');
const myFilters = await neha.getByTestId('daily-report-filters').innerText();
await expect(/Date/.test(myFilters) && /Report Submission Status/.test(myFilters) && await neha.getByRole('button', { name: 'Previous Reports' }).isVisible() && await neha.getByRole('button', { name: 'Submit Daily Report' }).first().isVisible(),
  'My Reports: Date and status filters, Previous Reports and Submit Daily Report', myFilters);
await expect(await neha.locator('[data-testid="my-report-card"][data-status="SUBMITTED"]').count() === 1, 'her report is Submitted');
await neha.getByRole('button', { name: /^View the report of/ }).first().click();
await wait(neha, '[data-testid="daily-report-detail"]', 'her own report did not open');
await loaded(neha, 'her own report did not load');
await expect(/Answered fourteen customer calls/.test(await neha.getByTestId('daily-report-detail').innerText()), 'she opens her own report in full');
await shot(neha, 'daily-9-team-member-my-reports');

// ------------------------------------------------------------------ 6. live: a late report appears for the Team Lead without a reload
await submit('tm2.delivery@amuwa.com', { workCompleted: 'Closed four onboarding tickets and recorded a short training video for the new support executives.' });
const dina = await login('tl.delivery@amuwa.com');
await openReports(dina);
await tab(dina, /^Team Member Reports/).click();
await live(dina, () => [...document.querySelectorAll('[data-testid="daily-report-person"]')].some(e => /Rina Rao/.test(e.textContent) && e.getAttribute('data-status') === 'SUBMITTED'), 'Rina\'s late report is visible to her Team Lead');
ok('a report submitted later is visible at once');

// ------------------------------------------------------------------ 7. phone width
const phone = await login(OPS, { width: 390, height: 844 }, 'text=Choose a department');
await phone.getByText('Open dashboard').first().click();
await phone.getByLabel('Toggle menu').first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => fail('the Operations Head dashboard did not open on a phone'));
await phone.getByLabel('Toggle menu').first().click();   // phones: the menu opens first
await openDaily(phone);
await wait(phone, '[data-testid="section-team-members"]', 'the sections did not show on a phone');
await phone.getByRole('button', { name: 'View Neha Shah\'s daily report' }).click();
await wait(phone, '[data-testid="daily-report-detail"]', 'the report did not open on a phone');
await loaded(phone, 'the report did not load on a phone');
const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
await expect(overflow <= 1, 'no sideways scrolling on a phone', overflow);
await shot(phone, 'daily-8-operations-head-phone');

const real = errors.filter(e => !/WebSocket|realtime/i.test(e));
await expect(real.length === 0, 'no browser errors', real.slice(0, 3));
await browser.close();
await db.end();
console.log(`=== ${step} DAILY REPORT HIERARCHY E2E CHECKS PASSED ===`);
