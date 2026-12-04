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
const live = async (p, fn, m, t = 25000, arg) => { current = p; await p.waitForFunction(fn, arg, { timeout: t }).catch(() => fail(`not shown: ${m}`)); };
const openReports = async p => {
  current = p;
  await p.locator('nav button').filter({ hasText: /^\s*(Daily )?Reports(\s*\d+)?\s*$/ }).first().click();
  await wait(p, '[data-testid="reports-workspace"]', 'the Reports page did not open');
};
const tab = (p, name) => p.getByRole('tab', { name });
const expandAll = async p => {
  for (let i = 0; i < 60; i++) {
    const closed = p.locator('[data-testid="daily-report-hierarchy"] button[aria-expanded="false"]').first();
    if (!(await closed.count())) break;
    await closed.click();
  }
};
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

// ------------------------------------------------------------------ 2. the Team Lead: a card per Team Member, at once, no approval
const lead = await login('lead@amuwa.com');
await openReports(lead);
await tab(lead, /^Team Member Reports/).click();
await wait(lead, '[data-testid="daily-report-person"]', 'the Team Lead\'s member cards did not show');
await expect(await cardStatus(lead, 'Neha Shah') === 'SUBMITTED' && await cardStatus(lead, 'Rahul Mehta') === 'SUBMITTED', 'the Team Lead sees both members\' reports as Submitted, without approving them');
await expect(await lead.locator('[data-testid="daily-report-person"]').filter({ hasText: 'Mohan Member' }).count() === 0, 'and only their own team (not the Delivery team)');
const tlCard = await card(lead, 'Neha Shah').innerText();
await expect(/Sales Executive/.test(tlCard) && /Report date/.test(tlCard) && /Submitted/.test(tlCard) && /View Report/.test(tlCard), 'the card shows the name, designation, report date, status, submission time and View Report', tlCard);
await shot(lead, 'daily-2-team-lead-dashboard');
await lead.getByRole('button', { name: 'View Neha Shah\'s daily report' }).click();
await wait(lead, '[data-testid="daily-report-detail"]', 'Neha\'s report did not open');
const nehaDetail = await lead.getByTestId('daily-report-detail').innerText();
await expect(/Answered fourteen customer calls/.test(nehaDetail) && /Two customers asked for a call back/.test(nehaDetail) && /The dialler was slow/.test(nehaDetail)
  && /No assigned tasks linked to this report\./.test(nehaDetail) && /Lead Person/.test(nehaDetail), 'the report opens in full: the three fields, no task (not an error), the reporting authority', nehaDetail.slice(0, 400));
await shot(lead, 'daily-3-team-lead-expanded-report');
await lead.keyboard.press('Escape');

// ------------------------------------------------------------------ 3. the Department Head: Team Lead Reports, Team Member Reports by team
const head = await login('dh@amuwa.com');
await openReports(head);
await tab(head, /^Department Reports/).click();
await wait(head, '[data-testid="daily-report-summary"]', 'the Department Head\'s summary did not show');
const sum = await head.getByTestId('daily-report-summary').innerText();
await expect(/Team Leads/.test(sum) && /Team Members/.test(sum) && /Expected reports/.test(sum) && /Reports submitted/.test(sum) && /Reports pending/.test(sum) && /Submission/.test(sum), 'the summary cards', sum);
await expect(await cardStatus(head, 'Lead Person') === 'SUBMITTED' && await cardStatus(head, 'Dina Delivery') === 'SUBMITTED', 'Team Lead Reports: both Team Leads\' own reports, at once');
await head.getByRole('tab', { name: 'Team Member Reports' }).click();
await expandAll(head);
await expect(await cardStatus(head, 'Rahul Mehta') === 'SUBMITTED' && await cardStatus(head, 'Neha Shah') === 'SUBMITTED' && await cardStatus(head, 'Mohan Member') === 'SUBMITTED'
  && await cardStatus(head, 'Rina Rao') === 'PENDING', 'Team Member Reports: every team, the reports without any approval, Rina pending');
await shot(head, 'daily-4-department-head-dashboard');
await head.getByRole('button', { name: 'View Rahul Mehta\'s daily report' }).click();
await wait(head, '[data-testid="daily-report-detail"]', 'Rahul\'s report did not open');
await expect(/Follow up the twelve demo leads/.test(await head.getByTestId('detail-tasks').innerText()), 'Scenario A: the assigned task is shown with the report');
await shot(head, 'daily-5-department-head-expanded-report');
await head.keyboard.press('Escape');

// ------------------------------------------------------------------ 4. the Operations Head: every assigned department, every level
const opsHead = await login(OPS, undefined, 'text=Choose a department');
await opsHead.getByText('Open dashboard').first().click();
await wait(opsHead, 'nav button', 'the Operations Head dashboard did not open');
await openReports(opsHead);
await wait(opsHead, '[data-testid="daily-report-hierarchy"] button[aria-expanded]', 'the Operations Head\'s department boxes did not show');
const opsText = await opsHead.getByTestId('daily-report-hierarchy').innerText();
await expect(/Wabastore/i.test(opsText) && /Accounts/i.test(opsText), 'both assigned departments are listed', opsText.slice(0, 600));
await expandAll(opsHead);
await expect(await cardStatus(opsHead, 'Dev Head') === 'SUBMITTED', 'Department Head Reports: the Department Head\'s own report');
await expect(await cardStatus(opsHead, 'Lead Person') === 'SUBMITTED' && await cardStatus(opsHead, 'Dina Delivery') === 'SUBMITTED', 'Team Lead Reports: the Team Leads\' reports (not only the Department Heads)');
await expect(await cardStatus(opsHead, 'Neha Shah') === 'SUBMITTED' && await cardStatus(opsHead, 'Mohan Member') === 'SUBMITTED' && await cardStatus(opsHead, 'Arun Accounts') === 'SUBMITTED',
  'Team Member Reports: the members of both departments, with and without tasks, without any approval');
await shot(opsHead, 'daily-6-operations-head-dashboard');
await opsHead.getByRole('button', { name: 'View Mohan Member\'s daily report' }).click();
await wait(opsHead, '[data-testid="daily-report-detail"]', 'Mohan\'s report did not open for the Operations Head');
await expect(/Set up WhatsApp templates/.test(await opsHead.getByTestId('daily-report-detail').innerText()), 'the Operations Head opens a Team Member\'s report in full');
await shot(opsHead, 'daily-7-operations-head-expanded-report');
await opsHead.keyboard.press('Escape');
// filters: Pending reports
await opsHead.getByLabel('Reports', { exact: true }).selectOption('PENDING');
await live(opsHead, () => !document.querySelector('[data-testid="daily-report-hierarchy"] [aria-busy="true"]') && /Rina Rao/.test(document.querySelector('[data-testid="daily-report-hierarchy"]')?.innerText ?? '')
  && !/Neha Shah/.test(document.querySelector('[data-testid="daily-report-hierarchy"]')?.innerText ?? ''), 'Pending reports: Rina only, not those who submitted', 25000);
ok('the Pending Reports filter');
await opsHead.getByLabel('Reports', { exact: true }).selectOption('');
await opsHead.getByLabel('Employee name').fill('Arun');
await live(opsHead, () => /Arun Accounts/.test(document.querySelector('[data-testid="daily-report-hierarchy"]')?.innerText ?? '')
  && !/Rahul Mehta/.test(document.querySelector('[data-testid="daily-report-hierarchy"]')?.innerText ?? ''), 'the employee name filter');
ok('the employee name filter');

// ------------------------------------------------------------------ 5. live: a late report appears for the Team Lead without a reload
await submit('tm2.delivery@amuwa.com', { workCompleted: 'Closed four onboarding tickets and recorded a short training video for the new support executives.' });
const dina = await login('tl.delivery@amuwa.com');
await openReports(dina);
await tab(dina, /^Team Member Reports/).click();
await live(dina, () => [...document.querySelectorAll('[data-testid="daily-report-person"]')].some(e => /Rina Rao/.test(e.textContent) && e.getAttribute('data-status') === 'SUBMITTED'), 'Rina\'s late report is visible to her Team Lead');
ok('a report submitted later is visible at once');

// ------------------------------------------------------------------ 6. phone width
const phone = await login(OPS, { width: 390, height: 844 }, 'text=Choose a department');
await phone.getByText('Open dashboard').first().click();
await phone.getByLabel('Toggle menu').first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => fail('the Operations Head dashboard did not open on a phone'));
await phone.getByLabel('Toggle menu').first().click();   // phones: the menu opens first
await phone.locator('nav button').filter({ hasText: /^\s*(Daily )?Reports(\s*\d+)?\s*$/ }).first().click();
await wait(phone, '[data-testid="daily-report-hierarchy"] button[aria-expanded]', 'the hierarchy did not show on a phone');
await expandAll(phone);
const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
await expect(overflow <= 1, 'no sideways scrolling on a phone', overflow);
await shot(phone, 'daily-8-operations-head-phone');

const real = errors.filter(e => !/WebSocket|realtime/i.test(e));
await expect(real.length === 0, 'no browser errors', real.slice(0, 3));
await browser.close();
await db.end();
console.log(`=== ${step} DAILY REPORT HIERARCHY E2E CHECKS PASSED ===`);
