// Daily Report: Previous Reports (20270326000100), in real browsers against the local stack (Postgres + PostgREST + gateway + the web app).
//   Team Member submits -> sees it under Previous Reports -> previews it -> edits it (pending, approved, returned) -> Save & Resubmit
//   -> the Team Lead gets the edited report to approve again -> the member sees each level's status change.
//   AI Studio: Team Member -> Team Lead -> HR, with the HR forwarding level, edited on a phone.
// No credentials live in this file: staff passwords come from E2E_PASSWORDS (made up by the runner); the AI Studio people get passwords made up here.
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
const call = async (who, method, path, body) => { const r = await fetch(BASE + '/api/v1' + path, { method, headers: { authorization: `Bearer ${sign({ sub: who, role: 'authenticated' })}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); const j = await r.json(); return { status: r.status, ...j }; };
const api = async (who, method, path, body) => { const j = await call(who, method, path, body); if (!j.success) throw new Error(path + JSON.stringify(j)); return j.data; };
const words = (n, w = 'work') => Array.from({ length: n }, (_, i) => `${w}${i + 1}`).join(' ');

const browser = await chromium.launch(process.env.E2E_CHROMIUM ? { executablePath: process.env.E2E_CHROMIUM } : {});
let step = 0; const ok = m => console.log(`ok ${++step} - ${m}`);
const errors = [];
let current;
const fail = async m => { await current?.screenshot({ path: `${OUT}/previous-fail.png`, fullPage: true }).catch(() => {}); console.error('FAILED:', m, errors.length ? JSON.stringify(errors.slice(0, 4)) : ''); process.exit(1); };
const expect = (c, m, detail) => (c ? ok(m) : fail(detail === undefined ? m : `${m} ${JSON.stringify(detail)}`));
process.on('uncaughtException', e => fail(`an unexpected error: ${String(e.message).split('\n').slice(0, 4).join(' | ')}`));
process.on('unhandledRejection', e => fail(`an unexpected error: ${String(e?.message ?? e).split('\n').slice(0, 4).join(' | ')}`));
const PHONE = { width: 390, height: 844 };
const open = async viewport => {
  const ctx = await browser.newContext({ viewport: viewport ?? { width: 1440, height: 900 }, ...(viewport === PHONE ? { isMobile: true, hasTouch: true, deviceScaleFactor: 1 } : {}) });
  if (TW) await ctx.route(/cdn\.tailwindcss\.com/, r => r.fulfill({ body: TW, contentType: 'application/javascript' }));
  const p = await ctx.newPage();
  p.on('pageerror', e => errors.push('pageerror: ' + e.message));
  p.on('console', m => m.type() === 'error' && !/Failed to load resource|fonts\.g|net::ERR/.test(m.text()) && errors.push('console: ' + m.text()));
  return p;
};
const login = async (email, viewport) => {
  const p = await open(viewport);
  current = p;
  await p.goto(BASE + '/login');
  await p.getByPlaceholder('name@amuwa.com').fill(email);
  await p.locator('input[type="password"]').first().fill(pwOf(email));
  await p.locator('form button[type="submit"]').click();
  await p.waitForSelector('nav button', { timeout: 25000, state: 'attached' }).catch(() => fail(`${email} did not reach a dashboard`));
  return p;
};
const wait = async (p, sel, m, t = 20000) => { current = p; await p.waitForSelector(sel, { timeout: t }).catch(() => fail(m)); };
const live = async (p, fn, m, arg, t = 25000) => { current = p; await p.waitForFunction(fn, arg, { timeout: t }).catch(() => fail(`not shown: ${m}`)); };
const tab = (p, name) => p.getByRole('tab', { name });
const navTo = async (p, label) => {
  current = p;
  // the phone layout keeps the menu behind a button
  const menu = p.getByRole('button', { name: /open menu|menu/i }).first();
  // the side menu only (the phone tab bar is a second navigation)
  const side = p.locator('nav:not([aria-label="Quick navigation"]) button');
  if (!(await side.filter({ hasText: label }).first().isVisible().catch(() => false)) && await menu.isVisible().catch(() => false)) await menu.click();
  await side.filter({ hasText: label }).first().click();
};
const cellStatus = (p, id, key) => p.locator(`[data-testid="prev-row"][data-id="${id}"] [data-testid="prev-cell-${key}"]`).getAttribute('data-status');

// ------------------------------------------------------------------ fixture
const dhId = await idOf('dh@amuwa.com');
const rahul = await idOf('rahul@amuwa.com');
const neha = await idOf('neha@amuwa.com');
const leadId = await idOf('lead@amuwa.com');
await q(`insert into public.work_tasks (department_id, team_id, title, assigned_by, assignee_id, status, progress, completed_at)
         select p.department_id, p.team_id, 'Call the new leads', $2, p.id, 'COMPLETED', 100, now() from public.profiles p where p.id = $1`, [rahul, dhId]);
ok('fixture: Rahul (Sales Team Member) has a completed task; Lead Person is his Team Lead; Dev Head the Department Head');

// ------------------------------------------------------------------ 1. the member submits a new daily report in the browser
const member = await login('rahul@amuwa.com');
const lead = await login('lead@amuwa.com');
await navTo(member, /Daily reports?/i);
await wait(member, '[data-testid="reports-workspace"]', 'the Daily Reports page did not open');
await expect(await tab(member, /^Daily Report$/).isVisible() && await tab(member, /^Previous Reports/).isVisible(), 'the Team Member has the Daily Report and Previous Reports tabs (in the existing Daily Reports page)');
await navTo(lead, /Daily reports?/i);
await wait(lead, '[data-testid="reports-workspace"]', 'the Team Lead\'s Daily Reports page did not open');
const leadTabs = (await lead.getByRole('tab').allInnerTexts()).map(t => t.replace(/\s*\d+$/, '').trim());
await expect(leadTabs.slice(0, 3).join('|') === 'My Daily Reports|Previous Reports|Team Member Reports', 'the Team Lead has My Daily Reports, Previous Reports, Team Member Reports', leadTabs);
const form = member.getByRole('form', { name: 'Submit report' });
await wait(member, '[data-testid="assigned-tasks"]', 'the member\'s tasks did not load');
await member.getByLabel('Report title').fill('Monday sales report');
await member.getByLabel(/^Work Completed/).fill(`Called the new leads and booked two demos ${words(8)}`);
await member.getByLabel(/^Work Pending/).fill('Send the price list to two customers');
await form.getByTestId('report-submit').click();
await live(member, () => /Daily report submitted successfully/.test(document.body.innerText), 'the member is told the report was submitted');
const [{ id: reportId }] = await q(`select id from public.work_reports where author_id = $1 and title = 'Monday sales report'`, [rahul]);
ok('1. the member submitted a new daily report in the browser');

// ------------------------------------------------------------------ 2. Previous Reports lists it, with a status per level
await tab(member, /^Previous Reports/).click();
await wait(member, `[data-testid="prev-row"][data-id="${reportId}"]`, 'the submitted report is not under Previous Reports');
const head = await member.locator('[data-testid="prev-table"] thead').innerText();
await expect(['Report date', 'Project / task', 'Work completed', 'Submitted', 'Team Lead Approval', 'Department Head Review', 'Operations Head Review', 'Final status', 'Last updated', 'Actions']
  .every(h => head.toLowerCase().includes(h.toLowerCase())), '2. the table has every column, one per reporting level', head);
await expect(await cellStatus(member, reportId, 'TEAM_LEAD') === 'PENDING' && await cellStatus(member, reportId, 'DEPARTMENT_HEAD') === 'AWAITING_PREVIOUS'
  && await cellStatus(member, reportId, 'final') === 'PENDING', 'the levels read Pending (Team Lead) and Awaiting Previous Approval (Department Head)');
const amber = await member.locator(`[data-testid="prev-row"][data-id="${reportId}"] [data-testid="prev-cell-final"]`).getAttribute('class');
await expect(/amber/.test(amber ?? ''), 'pending is amber', amber);
await member.screenshot({ path: `${OUT}/previous-1-list.png`, fullPage: true });

// ------------------------------------------------------------------ 3. preview: the saved report
const row = member.locator(`[data-testid="prev-row"][data-id="${reportId}"]`);
await row.getByRole('button', { name: /^Preview/ }).click();
await wait(member, '[data-testid="prev-preview"]', 'the preview did not open');
const pv = await member.getByTestId('prev-preview').innerText();
await expect(/Rahul Mehta/.test(pv) && /Sales Executive/.test(pv) && /Called the new leads and booked two demos/.test(pv) && /Send the price list/.test(pv) && /Call the new leads/.test(pv)
  && /Original submission/.test(pv) && /Never edited/.test(pv), '3. the preview shows the employee, designation, the task, Work Completed, Work Pending, the original submission', pv);
await member.screenshot({ path: `${OUT}/previous-2-preview.png`, fullPage: true });

// ------------------------------------------------------------------ 4. edit the pending report from the preview
await member.getByTestId('prev-preview-edit').click();
await wait(member, '[data-testid="prev-edit-form"]', 'the edit form did not open');
const wc = member.locator('[data-testid="prev-edit-form"]').getByLabel(/^Work Completed/);
await expect((await wc.inputValue()).startsWith('Called the new leads'), 'the edit form is filled with the submitted text');
await wc.fill('Too short now');
await member.getByTestId('prev-edit-save').click();
await live(member, () => /at least 10 words/.test(document.querySelector('[data-testid="prev-edit-form"]')?.innerText ?? ''), 'the word minimum is shown');
const counter = await member.getByTestId('prev-edit-form').innerText();
await expect(/\/ 150 words/.test(counter) && /\/ 50 words/.test(counter), 'with live word counters');
await wc.fill(`Called the new leads, booked two demos and sent one quotation ${words(6)}`);
await member.getByTestId('prev-edit-save').click();
await live(member, () => /updated and resubmitted/.test(document.querySelector('[data-testid="prev-banner"]')?.innerText ?? ''), 'the member is told the report was resubmitted');
await live(member, id => document.querySelector(`[data-testid="prev-row"][data-id="${id}"] [data-testid="prev-cell-TEAM_LEAD"]`)?.getAttribute('data-status') === 'RESUBMITTED', 'Team Lead: Resubmitted', reportId);
const blue = await member.locator(`[data-testid="prev-row"][data-id="${reportId}"] [data-testid="prev-cell-final"]`).getAttribute('class');
await expect(/sky/.test(blue ?? ''), '4. the edited pending report reads Resubmitted, in blue', blue);
await expect((await q(`select count(*)::int n from public.work_reports where author_id = $1 and report_date = (select report_date from public.work_reports where id = $2)`, [rahul, reportId]))[0].n === 1,
  '13. editing made no second report');

// ------------------------------------------------------------------ 7 / 8. the Team Lead has it to approve, and is notified
await expect((await q(`select count(*)::int n from public.notifications where recipient_id = $1 and type = 'REPORT_EDITED_RESUBMITTED' and entity_type = 'work_report' and entity_id = $2`, [leadId, reportId]))[0].n === 1,
  '7. the Team Lead is notified that the report was modified (it opens the report)');
await tab(lead, /^Review Queue/).click();   // (20270401000100) the optional reviews
await live(lead, () => /Monday sales report/.test(document.body.innerText), '8. the edited report is in the Team Lead\'s reports to approve');
await lead.getByRole('button', { name: 'Open report Monday sales report' }).click();
await wait(lead, '[data-testid="report-detail"]', 'the report did not open for the Team Lead');
await expect(/booked two demos and sent one quotation/.test(await lead.getByTestId('report-detail').innerText()), 'the Team Lead reads the edited text');
await lead.getByRole('button', { name: 'Approve and send to Department Head' }).click();
await live(member, id => document.querySelector(`[data-testid="prev-row"][data-id="${id}"] [data-testid="prev-cell-TEAM_LEAD"]`)?.getAttribute('data-status') === 'APPROVED',
  '9. the member\'s Previous Reports shows the Team Lead\'s approval without a reload', reportId);
await api(dhId, 'POST', `/work-reports/${reportId}/review`, { decision: 'APPROVED' });
await member.reload();
await tab(member, /^Previous Reports/).click();
await wait(member, `[data-testid="prev-row"][data-id="${reportId}"]`, 'the list did not load again');
await expect(await cellStatus(member, reportId, 'DEPARTMENT_HEAD') === 'APPROVED' && await cellStatus(member, reportId, 'final') === 'APPROVED', '10. Department Head approved, final status Approved');
await expect(await cellStatus(member, reportId, 'OPERATIONS_HEAD') === 'AWAITING_PREVIOUS', '10. the Operations Head\'s weekly review waits for the weekly report');
const green = await member.locator(`[data-testid="prev-row"][data-id="${reportId}"] [data-testid="prev-cell-final"]`).getAttribute('class');
await expect(/emerald/.test(green ?? ''), 'approved is green', green);
await member.screenshot({ path: `${OUT}/previous-3-approved.png`, fullPage: true });

// ------------------------------------------------------------------ 5. edit the APPROVED report (on a phone): the approval does not carry over
const phone = await login('rahul@amuwa.com', PHONE);
await navTo(phone, /Daily reports?/i);
await wait(phone, '[data-testid="reports-workspace"]', 'the Daily Reports page did not open on the phone');
await tab(phone, /^Previous Reports/).click();
await wait(phone, `[data-testid="prev-card"][data-id="${reportId}"]`, 'the phone shows the reports as cards');
const overflow = await phone.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
await expect(overflow <= 1, 'no sideways scrolling on a phone', overflow);
await phone.locator(`[data-testid="prev-card"][data-id="${reportId}"]`).getByRole('button', { name: /^Edit/ }).click();
await wait(phone, '[data-testid="prev-edit-form"]', 'the edit form did not open on the phone');
await expect(/already approved/.test(await phone.getByTestId('prev-edit-form').innerText()), 'the form warns that the approval will not apply to the edited report');
await phone.screenshot({ path: `${OUT}/previous-4-phone-edit.png`, fullPage: true });
await phone.getByTestId('prev-edit-form').getByLabel(/^Work Completed/).fill(`Called the new leads, booked three demos and sent two quotations ${words(6)}`);
await phone.getByTestId('prev-edit-save').click();
await live(phone, () => /updated and resubmitted/.test(document.querySelector('[data-testid="prev-banner"]')?.innerText ?? ''), '16. Save & Resubmit works on a phone');
const [after] = await q(`select status, tl_status, dh_status, revision from public.work_reports where id = $1`, [reportId]);
await expect(after.status === 'SUBMITTED' && after.tl_status === 'PENDING' && after.dh_status === null && after.revision === 3, '5. the approved report is Pending Team Lead Approval again (version 3)', after);
await phone.locator(`[data-testid="prev-card"][data-id="${reportId}"]`).getByRole('button', { name: /^Preview/ }).click();
await wait(phone, '[data-testid="prev-revisions"]', 'the earlier versions are not shown');
await phone.getByTestId('prev-revisions').locator('summary').click();
const revs = await phone.getByTestId('prev-revisions').innerText();
await expect(/Version 2/.test(revs) && /Version 1/.test(revs) && /Approved/.test(revs) && /booked two demos and sent one quotation/.test(revs), '14. the approved version and its approvals stay in the history', revs);
await phone.screenshot({ path: `${OUT}/previous-5-phone-history.png`, fullPage: true });

// ------------------------------------------------------------------ 6. a returned report: the remarks, then edit and resubmit
await api(leadId, 'POST', `/work-reports/${reportId}/review`, { decision: 'REVISION_REQUIRED', comment: 'Name the two customers' });
await member.reload();
await tab(member, /^Previous Reports/).click();
await wait(member, `[data-testid="prev-row"][data-id="${reportId}"]`, 'the list did not load again');
await expect(await cellStatus(member, reportId, 'TEAM_LEAD') === 'RETURNED', 'a returned report reads Returned for Correction');
await member.locator(`[data-testid="prev-row"][data-id="${reportId}"]`).getByRole('button', { name: /^Preview/ }).click();
await wait(member, '[data-testid="prev-stage-comment"]', 'the remarks are not shown');
await expect(/Name the two customers/.test(await member.getByTestId('prev-preview').innerText()), '6. the Team Lead\'s remarks are shown');
await member.getByTestId('prev-preview-edit').click();
await member.getByTestId('prev-edit-form').getByLabel(/^Additional Note/).fill('Customers: Shah Traders and Mehta Stores');
await member.getByTestId('prev-edit-save').click();
await live(member, () => /updated and resubmitted/.test(document.querySelector('[data-testid="prev-banner"]')?.innerText ?? ''), '6. the returned report is edited and resubmitted');

// ------------------------------------------------------------------ 15. another employee cannot open or edit it
const other = await call(neha, 'GET', `/work-reports/previous/${reportId}`);
const otherEdit = await call(neha, 'POST', `/work-reports/previous/${reportId}/resubmit`, { workCompleted: words(12) });
await expect(other.status === 404 && otherEdit.status === 404, '15. another employee can neither preview nor edit the report (404)', [other.status, otherEdit.status]);
const nehaList = await api(neha, 'GET', '/work-reports/previous');
await expect(!nehaList.items.some(i => i.id === reportId), 'nor sees it in their own Previous Reports');

// ------------------------------------------------------------------ 11 / 12. AI Studio: Team Member -> Team Lead -> HR, a report without a task
const sa = await idOf('root@amuwa.com');
const aiDept = (await api(sa, 'GET', '/departments')).find(d => d.slug === 'ai-studio');
const aiTeam = (await q(`select id from teams where department_id = $1 order by created_at limit 1`, [aiDept.id]))[0];
const projects = Object.fromEntries((await api(sa, 'GET', '/ai-studio/projects')).map(p => [p.name, p.id]));
const AI_TL = 'prev.ai.tl@amuwa.com', AI_TM = 'prev.ai.tm@amuwa.com';
PASSWORDS[AI_TL] = secret(); PASSWORDS[AI_TM] = secret();
const aiLead = await api(sa, 'POST', '/users', { email: AI_TL, fullName: 'Asha AI Lead', password: PASSWORDS[AI_TL], role: 'TEAM_HEAD', teamId: aiTeam.id, aiStudioProjectIds: [projects['AI CRM']] });
const aiMember = await api(sa, 'POST', '/users', { email: AI_TM, fullName: 'Arjun AI Member', password: PASSWORDS[AI_TM], role: 'TEAM_MEMBER', teamId: aiTeam.id, aiStudioProjectIds: [projects['AI CRM']], aiStudioLeadId: aiLead.id });
const today = (await q(`select (now() at time zone 'Asia/Kolkata')::date::text d`))[0].d;
const aiReport = await api(aiMember.id, 'POST', '/ai-studio/daily-reports', { reportDate: today, taskIds: [], workCompleted: `Designed the onboarding screens for the AI CRM ${words(6)}`, submit: true });
await api(aiLead.id, 'POST', `/ai-studio/reports/${aiReport.id}/review`, { decision: 'APPROVE' });
const aiPhone = await login(AI_TM, PHONE);
await navTo(aiPhone, /Daily Report/);
await tab(aiPhone, /^Previous Reports/).click();
await wait(aiPhone, `[data-testid="prev-card"][data-id="${aiReport.id}"]`, 'the AI Studio report is not under Previous Reports');
const aiCard = await aiPhone.locator(`[data-testid="prev-card"][data-id="${aiReport.id}"]`).innerText();
await expect(/Team Lead Approval/.test(aiCard) && /HR Forwarding/.test(aiCard) && /Forwarded to HR/.test(aiCard) && !/Department Head/.test(aiCard) && /No assigned task/.test(aiCard),
  '11 / 12. AI Studio: Team Lead and HR forwarding levels, no Department Head step; a report without an assigned task', aiCard);
await aiPhone.locator(`[data-testid="prev-card"][data-id="${aiReport.id}"]`).getByRole('button', { name: /^Edit/ }).click();
await wait(aiPhone, '[data-testid="prev-edit-form"]', 'the AI Studio edit form did not open');
await aiPhone.getByTestId('prev-edit-form').getByLabel(/^Work Completed/).fill(`Designed and reviewed the onboarding screens for the AI CRM ${words(6)}`);
await aiPhone.getByTestId('prev-edit-save').click();
await live(aiPhone, () => /updated and resubmitted/.test(document.querySelector('[data-testid="prev-banner"]')?.innerText ?? ''), 'the AI Studio report is resubmitted');
const [aiAfter] = await q(`select status, revision, hr_sent_revision from public.ai_studio_daily_reports where id = $1`, [aiReport.id]);
await expect(aiAfter.status === 'PENDING_TL_APPROVAL' && aiAfter.revision === 2 && aiAfter.hr_sent_revision === 1, '11. back to the Team Lead; HR keeps version 1 until the new approval', aiAfter);
await api(aiLead.id, 'POST', `/ai-studio/reports/${aiReport.id}/review`, { decision: 'APPROVE' });
const [aiFinal] = await q(`select status, hr_sent_revision from public.ai_studio_daily_reports where id = $1`, [aiReport.id]);
await expect(aiFinal.status === 'APPROVED' && aiFinal.hr_sent_revision === 2, '11. once approved again the edited report goes to HR (the existing HR workflow)', aiFinal);
await aiPhone.screenshot({ path: `${OUT}/previous-6-ai-studio-phone.png`, fullPage: true });

await expect(errors.filter(e => !/401|403|404|409|422/.test(e)).length === 0, 'no errors in the browsers', errors);
await browser.close();
await db.end();
console.log('=== PREVIOUS REPORTS E2E PASSED ===');
