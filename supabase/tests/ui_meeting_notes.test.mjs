// Browser test of the demo meeting notes (20270608000100): Appointo > Meeting notes (each status, allowing notes, view / edit / manual notes / sync
// again), the daily report that fills itself in for a Business Associate and never replaces what they typed, the summaries beside a submitted report,
// and the Demo Meeting Summary and team PDF of HR's Employee Performance. Desktop and phone width. The API is a fake.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) {
  try { ({ chromium } = require(p)); break; } catch { /* next */ }
}
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the meeting notes browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const at = f => path.resolve('supabase/tests/ui', f);
const built = await build({
  entryPoints: [at('meeting_notes_harness.tsx')], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: at('meetings_stubs.ts') }));
  } }]
});
const bundle = built.outputFiles[0].text;

const HOUR = 36e5, iso = h => new Date(Date.now() + h * HOUR).toISOString();
const id = n => `00000000-0000-4000-8000-00000000000${n}`;
const demo = (n, business, syncStatus, o = {}) => ({ demoId: id(n), contactId: `c${n}`, leadId: `l${n}`, clientName: `Client ${n}`, businessName: business, service: 'CRM', scheduledStart: iso(-3), scheduledEnd: iso(-2), mode: 'ONLINE', demoStatus: 'COMPLETED',
  actualStart: null, actualEnd: null, durationSeconds: null, businessAssociate: { id: 'b1', name: 'Bina Associate' }, summary: null, requirements: null, discussion: null, actionItems: null, followUp: null, nextFollowUp: null, quotation: null, source: null,
  edited: false, documentUrl: null, syncStatus, syncNote: null, lastSyncAt: null, nextCheckAt: null, autoNotes: null, ...o });
const NOTES = { source: 'GEMINI', actualStart: iso(-3), actualEnd: iso(-2.5), durationSeconds: 1920, summary: 'They want an online menu for two outlets.', requirements: '• Online orders', discussion: '• Pricing', actionItems: '• Send the quotation', followUp: '• Call on Friday',
  documentUrl: 'https://docs.google.com/document/d/abc/edit' };
const FIGURES = { demosScheduled: 3, demosConducted: 2, durationSeconds: 3240, demosMissed: 1, proposalsSent: 1, amountProposed: 25000, amountReceived: 5000, followUps: 2 };
let state, calls;
const reset = () => {
  calls = [];
  state = { google: 'READY', draft: null, facts: null, demos: [demo(1, 'DN Foods', 'SYNCED', NOTES), demo(2, 'Waiting Ltd', 'AWAITING_NOTES'), demo(3, 'Nobody Came', 'NOTES_UNAVAILABLE', { syncNote: 'Google shows no meeting on this link.' }),
    demo(4, 'Broken Co', 'SYNC_FAILED', { syncNote: 'The administrator must enable the Google Meet API.' }), demo(5, 'Next Week', 'SCHEDULED', { scheduledStart: iso(48), scheduledEnd: iso(49), demoStatus: 'SCHEDULED' })] };
};
reset();
const detail = d => ({ ...d, canEdit: true, originalText: d.source === 'GEMINI' ? 'GEMINI ORIGINAL WORDS' : null, original: null, documents: d.documentUrl ? [{ conferenceRecordId: 'r', smartNoteId: 'n', documentId: 'abc', url: d.documentUrl }] : [], editedAt: d.edited ? iso(0) : null, editedBy: 'Bina Associate' });
const send = (res, data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: { code: 'CONFLICT', message: data } })); };
const srv = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname.startsWith('/api/v1/')) {
    let raw = ''; for await (const c of req) raw += c;
    const p = u.pathname.slice(7), body = raw ? JSON.parse(raw) : null, q = Object.fromEntries(u.searchParams);
    calls.push({ m: req.method, p, q, body });
    if (p === '/demo-notes') { const items = state.demos.filter(d => !q.status || d.syncStatus === q.status); return send(res, { total: items.length, page: 1, pageSize: 20, items, google: state.google }); }
    if (p === '/demo-notes/daily-draft') return send(res, state.facts && { ...state.facts, date: q.date });
    if (p === '/demo-notes/my-report') return send(res, { reportId: state.sent ? id(6) : state.draft?.id ?? null, from: q.from, to: q.to, status: state.sent ? 'SUBMITTED' : state.draft ? 'DRAFT' : null, submittedAt: state.sent ? iso(0) : null, reviewComment: null, associate: { id: 'b1', name: 'Bina Associate' },
      asSent: !!state.sent, summary: FIGURES, demos: state.demos.slice(0, 3), google: 'READY', canSend: !state.sent && q.from === q.to });
    if (p.endsWith('/pdf') && p.startsWith('/demo-notes/')) return send(res, { fileName: 'demo.pdf', contentBase64: Buffer.from('%PDF-1.4').toString('base64') });
    if (p === '/demo-notes/submitted') return send(res, state.hrReports ?? { total: 0, items: [] });
    if (p.startsWith('/demo-notes/submitted/')) return send(res, state.report ?? null);
    if (p === '/work-reports' && req.method === 'POST') return send(res, { id: id(6), ...body });
    if (p === `/work-reports/${id(6)}/submit`) { if (state.refuse) return send(res, 'You already submitted your report for this day.', 409); await new Promise(r => setTimeout(r, 150)); state.sent = true; return send(res, { id: id(6), status: 'SUBMITTED' }); }
    if (p.startsWith('/demo-notes/report/')) return send(res, [state.demos[0]]);
    const m = /^\/demo-notes\/([\w-]+)(\/sync)?$/.exec(p), d = m && state.demos.find(x => x.demoId === m[1]);
    if (d && m[2]) { if (d.businessName === 'Broken Co') return send(res, 'A sync was just started.', 409); Object.assign(d, NOTES, { syncStatus: 'SYNCED' }); return send(res, detail(d)); }
    if (d && req.method === 'PATCH') { Object.assign(d, body.content ? { ...body.content, edited: true, source: d.source ?? 'MANUAL' } : { ...NOTES, edited: false }); return send(res, detail(d)); }
    if (d) return send(res, detail(d));
    if (p === '/meetings/google/connect') return send(res, { url: `${base}/google-consent` });
    if (p === '/work-reports/mine') return send(res, state.draft ? [state.draft] : []);
    if (p === '/work-reports/my-tasks') return send(res, []);
    if (state.draft && p === `/work-reports/${state.draft.id}`) return send(res, state.draft);
    if (p.startsWith('/work-reports/hierarchy/reports/')) return send(res, { id: 'r', kind: 'MEMBER', title: 'R', reportDate: '2026-12-22', content: { workCompleted: 'Gave one demo.' }, employee: { id: 'b1', name: 'Bina Associate', level: 'MEMBER', department: 'Wabastore' }, tasks: [], reviewed: false, canReview: false, previous: [], visibleTo: [] });
    if (p === '/employee-performance/options') return send(res, { departments: [{ id: id(8), name: 'Wabastore' }], employees: [{ id: 'b1', name: 'Bina Associate', departmentId: id(8), designation: 'BUSINESS_ASSOCIATE', teamId: id(9), teamName: 'Team One' }] });
    if (p === '/employee-performance/report') return send(res, { from: q.from, to: q.to, timezone: 'Asia/Kolkata', generatedAt: iso(0), filters: {}, caller: { id: 'h', name: 'H' }, hasData: true, sections: [], departments: [], demoMeetings: { total: 1, items: [state.demos[0]] } });
    if (p === '/employee-performance/pdf') return send(res, { fileName: `${q.scope}.pdf`, contentBase64: Buffer.from('%PDF-1.4').toString('base64') });
    return send(res, 'no fake', 404);
  }
  if (u.pathname === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (u.pathname === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script>window.__profile={id:"b1",fullName:"Bina Associate",role:"TEAM_MEMBER",salesSubRole:"BUSINESS_ASSOCIATE"}</script><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 800 }]]) {
    const page = await (await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata', acceptDownloads: true })).newPage();
    const errors = []; page.on('pageerror', e => errors.push(String(e)));
    const open = async what => { await page.goto(base); await page.evaluate(w => window[w](), what); };
    const item = name => page.getByTestId('notes-item').filter({ hasText: name });

    // ---- Appointo > Meeting notes
    reset();
    await open('mountNotes');
    await item('DN Foods').waitFor();
    const one = await item('DN Foods').innerText();
    for (const w of ['Client 1', 'Synced', 'Meeting duration: 32 min', 'Business Associate: Bina Associate', 'Meeting summary: They want an online menu', 'Client requirements:', 'Discussion points:', 'Action items:', 'Follow-up:']) check(one.includes(w), `${label}: a synced demo shows "${w}"`, one);
    check(await item('DN Foods').getByRole('link', { name: 'Original document' }).getAttribute('href') === NOTES.documentUrl, `${label}: and links the Google document`);
    check((await item('Waiting Ltd').innerText()).includes('Awaiting notes') && (await item('Nobody Came').innerText()).includes('no meeting on this link') && (await item('Broken Co').innerText()).includes('enable the Google Meet API'), `${label}: the other statuses say why`);
    check(await item('Next Week').getByRole('button', { name: 'Sync again' }).isDisabled() && await item('Next Week').getByRole('button', { name: 'Add notes' }).isDisabled() && await item('Waiting Ltd').getByRole('button', { name: 'View notes' }).isDisabled(), `${label}: a coming demo has nothing to sync or write; no notes, nothing to view`);
    check(!(await page.getByTestId('notes-permission').count()), `${label}: Google allowed: no banner`);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/notes_${label}.png` });
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${label}: no sideways scroll`);

    await item('DN Foods').getByRole('button', { name: 'Edit' }).click();
    let dlg = page.getByRole('dialog');
    await dlg.getByLabel('Meeting summary').fill('My own summary');
    await dlg.getByRole('button', { name: 'Save notes' }).click();
    await dlg.getByRole('button', { name: 'Use the original' }).waitFor();
    check((await dlg.innerText()).includes('My own summary'), `${label}: an edit is saved and shown`);
    await dlg.getByText("Gemini's original notes").click();
    check(await dlg.getByTestId('original-notes').innerText() === 'GEMINI ORIGINAL WORDS', `${label}: with the original beside it`);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/dialog_${label}.png` });
    await page.keyboard.press('Escape');
    check((await item('DN Foods').innerText()).includes('Edited by you'), `${label}: the list says it was edited`);

    await item('Nobody Came').getByRole('button', { name: 'Add notes' }).click();
    dlg = page.getByRole('dialog');
    check(await dlg.getByRole('button', { name: 'Save notes' }).isDisabled(), `${label}: manual notes need a summary`);
    await dlg.getByLabel('Meeting summary').fill('Spoke on the phone');
    await dlg.getByRole('button', { name: 'Save notes' }).click();
    await dlg.getByRole('button', { name: 'Edit' }).waitFor();
    await page.keyboard.press('Escape');
    check((await item('Nobody Came').innerText()).includes('Your own notes'), `${label}: manual notes are marked as the person's own`);

    await item('Waiting Ltd').getByRole('button', { name: 'Sync again' }).click();
    await item('Waiting Ltd').getByText('Synced', { exact: true }).waitFor();
    check(calls.some(c => c.m === 'POST' && c.p === `/demo-notes/${id(2)}/sync`), `${label}: Sync again asks for that demo`);
    await item('Broken Co').getByRole('button', { name: 'Sync again' }).click();
    await page.getByText('A sync was just started.').first().waitFor();
    check(true, `${label}: a refused sync shows the server's message`);
    await item('DN Foods').getByRole('button', { name: 'Client and follow-up' }).click();
    check(JSON.stringify(await page.evaluate(() => window.went.at(-1))) === '["assigned-leads",{"contactId":"c1"}]', `${label}: the client opens from the notes`);

    reset(); state.google = 'NEEDS_PERMISSION';
    await open('mountNotes');
    await page.getByRole('button', { name: 'Allow meeting notes' }).click();
    await page.waitForURL('**/google-consent');
    check(calls.find(c => c.p === '/meetings/google/connect')?.body?.notes === true, `${label}: "Allow meeting notes" asks Google for the notes permissions`);

    // ---- the daily report
    reset();
    state.facts = { demos: [state.demos[0]], outcomeToRecord: [], quotationsPrepared: [], quotationsSent: ['Beta'], followUpsDone: [], quotationsToPrepare: ['DN Foods'], quotationsToSend: [], followUps: [], negotiations: [] };
    await open('mountForm');
    const done = page.getByTestId('report-field-workCompleted'), pend = page.getByTestId('report-field-pendingWork');
    await page.waitForFunction(() => document.querySelector('[data-testid=report-field-workCompleted]')?.value.includes('Completed 1 demo'));
    check((await done.inputValue()).includes('DN Foods (32 min): They want an online menu') && (await pend.inputValue()).includes('Quotations to prepare: DN Foods'), `${label}: the report is filled in from the day's records`, await done.inputValue());
    check(!calls.some(c => c.m !== 'GET'), `${label}: and nothing is saved or submitted by itself`);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/form_${label}.png`, fullPage: true });
    await done.fill('I typed this myself.');
    await page.getByLabel('Report date').fill(new Date(Date.now() - 26 * HOUR).toISOString().slice(0, 10));
    await page.waitForTimeout(400);
    check(await done.inputValue() === 'I typed this myself.', `${label}: another date never replaces what was typed`);
    await page.getByRole('button', { name: 'Fill in again' }).click();
    await page.getByTestId('confirm-dialog').waitFor();
    await page.getByTestId('confirm-dialog-confirm').click();
    await page.waitForFunction(() => document.querySelector('[data-testid=report-field-workCompleted]')?.value.includes('Completed 1 demo'));
    check(true, `${label}: "Fill in again" asks first, then writes it again`);
    // a saved draft wins
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    state.draft = { id: id(7), title: 'T', reportDate: today, status: 'DRAFT', kind: 'MEMBER', content: { workCompleted: 'My saved draft' } };
    await open('mountForm');
    await page.waitForFunction(() => document.querySelector('[data-testid=report-field-workCompleted]')?.value === 'My saved draft');
    await page.waitForTimeout(300);
    check(await done.inputValue() === 'My saved draft', `${label}: a saved draft is opened, not replaced`);
    // nobody else gets it
    state.draft = null; calls = [];
    await page.goto(base);
    await page.evaluate(() => { window.__profile.salesSubRole = null; window.mountForm(); });
    await done.waitFor(); await page.waitForTimeout(300);
    check(!calls.some(c => c.p === '/demo-notes/daily-draft') && await done.inputValue() === '' && !(await page.getByTestId('ba-report-fill').count()), `${label}: other employees' daily report is unchanged`);

    // ---- the Daily Demo Report: everything visible, corrected in place, sent once
    reset();
    await open('mountDemoReport');
    const rep = page.getByTestId('ba-demo-report'), row = name => page.getByTestId('demo-report-row').filter({ hasText: name });
    await row('DN Foods').waitFor();
    const all = await rep.innerText();
    for (const w of ['Bina Associate |', 'Demos scheduled', 'Demos conducted', '54 min', 'Missed or cancelled', 'Proposals sent', 'Rs. 25,000', 'Rs. 5,000', 'Follow-ups', 'They want an online menu for two outlets.', 'Pricing', 'Online orders', 'Send the quotation', 'Call on Friday', 'Awaiting Notes']) check(all.includes(w), `${label}: the daily demo report shows "${w}" at once`, all);
    check(!/view notes/i.test(all) && !(await rep.locator('details').count()) && !(await page.getByRole('dialog').count()), `${label}: no View Notes button, nothing to open`);
    const [a, b] = await row('DN Foods').evaluate(li => [...li.children].map(c => { const r = c.getBoundingClientRect(); return { x: r.x, y: r.y }; }));
    check(label === 'desktop' ? b.x > a.x && Math.abs(a.y - b.y) < 2 : b.y > a.y && Math.abs(a.x - b.x) < 2, `${label}: the notes stand ${label === 'desktop' ? 'beside' : 'under'} the demo`);
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${label}: the report has no sideways scroll`);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/demo_report_${label}.png`, fullPage: true });
    await row('DN Foods').getByRole('button', { name: 'Correct the notes of DN Foods' }).click();
    check(await page.getByTestId('send-demo-report').isDisabled(), `${label}: a correction is finished before sending`);
    await page.getByLabel('Summary', { exact: true }).fill('Corrected summary.');
    await page.getByRole('button', { name: 'Save notes' }).click();
    await row('DN Foods').getByText('Corrected summary.').waitFor();
    check(calls.some(c => c.m === 'PATCH' && c.p === `/demo-notes/${id(1)}` && c.body.content.summary === 'Corrected summary.'), `${label}: notes are corrected in the report itself`);
    for (const m of ['Weekly', 'Monthly', 'Custom']) { await page.getByRole('button', { name: m, exact: true }).click(); await row('DN Foods').waitFor(); }
    await page.getByLabel('From').fill('2026-01-05'); await page.getByLabel('To', { exact: true }).fill('2026-01-09'); await row('DN Foods').waitFor();
    check(calls.some(c => c.p === '/demo-notes/my-report' && c.q.from === '2026-01-05' && c.q.to === '2026-01-09') && !(await page.getByTestId('send-demo-report').count()), `${label}: weekly, monthly and custom periods; only a day can be sent`);
    await page.getByRole('button', { name: 'Daily', exact: true }).click(); await row('DN Foods').waitFor();
    const [own] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download PDF' }).click()]);
    check(own.suggestedFilename() === 'demo.pdf', `${label}: the PDF downloads`);
    state.refuse = true;
    await page.getByRole('button', { name: "Send Today's Report" }).click();
    await page.getByText('You already submitted your report for this day.').waitFor();
    state.refuse = false; calls = [];
    await page.getByRole('button', { name: "Send Today's Report" }).dblclick();
    await page.getByTestId('demo-report-sent').waitFor();
    const sentText = calls.find(c => c.p === '/work-reports' && c.m === 'POST').body.content.workCompleted;
    check(calls.filter(c => c.p.endsWith('/submit')).length === 1 && sentText.split(/\s+/).length >= 10 && !(await page.getByTestId('send-demo-report').count()) && !(await page.getByRole('button', { name: /Correct the notes/ }).count()), `${label}: a double click sends one report; then nothing can be changed`, sentText);
    // a draft the person wrote is sent in their own words
    reset(); state.draft = { id: id(6), title: 'Mine', reportDate: today, status: 'DRAFT', kind: 'MEMBER', content: { workCompleted: 'My own words about the other work of today, at some length.' } };
    await open('mountDemoReport'); await row('DN Foods').waitFor();
    await page.getByRole('button', { name: "Send Today's Report" }).click();
    await page.getByTestId('demo-report-sent').waitFor();
    check(calls.find(c => c.m === 'PATCH' && c.p === `/work-reports/${id(6)}`)?.body.content.workCompleted === 'My own words about the other work of today, at some length.', `${label}: a saved draft is never overwritten`);

    // ---- beside a submitted report, and HR
    reset();
    state.report = { reportId: id(6), from: '2026-12-22', to: '2026-12-22', status: 'SUBMITTED', submittedAt: iso(0), reviewComment: null, associate: { id: 'b1', name: 'Bina Associate' }, asSent: true, summary: FIGURES, demos: [state.demos[0], { ...state.demos[1], ...NOTES, summary: 'Notes that came later.', notesAddedLater: true }] };
    await open('mountReport');
    await page.getByTestId('submitted-demo-report').waitFor();
    const mgr = await page.getByTestId('submitted-demo-report').innerText();
    check(['Demos conducted', 'They want an online menu', 'Pricing', 'Notes that came later.', 'after the report was submitted', 'Download PDF'].every(w => mgr.includes(w)), `${label}: a manager sees the figures and every note, without a click`, mgr);
    state.hrReports = { total: 1, items: [{ ...state.report, demos: [state.demos[1]] }] };
    await open('mountHr');
    await page.getByRole('combobox', { name: 'Department', exact: true }).selectOption({ label: 'Wabastore' });
    await page.getByTestId('perf-view').click();
    await page.getByTestId('submitted-demo-report').waitFor();
    const hr1 = await page.getByTestId('perf-report').innerText();
    check(hr1.includes('Daily Demo Report: Bina Associate') && hr1.includes('Demos not in a submitted report') && hr1.split('They want an online menu').length === 2, `${label}: HR has the submitted report, and each demo once`, hr1);
    state.report = null; state.hrReports = null;
    await open('mountReport');
    await page.getByTestId('demo-meeting-summaries').waitFor();
    check((await page.getByTestId('demo-meeting-summaries').innerText()).includes('They want an online menu'), `${label}: a submitted report shows its demo summaries`);
    await open('mountHr');
    await page.getByRole('combobox', { name: 'Department', exact: true }).selectOption({ label: 'Wabastore' });
    await page.getByTestId('perf-view').click();
    await page.getByTestId('perf-demo-meetings').waitFor();
    const hr = await page.getByTestId('perf-demo-meetings').innerText();
    check(['Demo Meeting Summary', 'DN Foods', 'Client 1', '32 min', 'Bina Associate', 'Quotation: Not prepared', 'They want an online menu', 'Send the quotation'].every(w => hr.includes(w)), `${label}: HR sees the Demo Meeting Summary`, hr);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/hr_${label}.png` });
    check(await page.getByRole('button', { name: 'Download Team-wise PDF' }).isDisabled(), `${label}: the team PDF waits for a team`);
    await page.getByRole('combobox', { name: 'Team for the team-wise PDF' }).selectOption({ label: 'Team One' });
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download Team-wise PDF' }).click()]);
    const q = calls.filter(c => c.p === '/employee-performance/pdf').at(-1).q;
    check(dl.suggestedFilename() === 'TEAM.pdf' && q.teamId === id(9) && q.departmentId === id(8), `${label}: and names the department and the team`, q);
    check(errors.length === 0, `${label}: no script errors`, errors);
    await page.close();
  }
  console.log(`=== MEETING NOTES BROWSER TESTS PASSED (${passed}) ===`);
} finally { await browser.close(); srv.close(); }
