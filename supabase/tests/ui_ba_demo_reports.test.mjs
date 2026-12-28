// Browser test of the Business Associate demo reports (20270612000100, 20270613000100): the Business Associate's Daily Demo Report (nothing to send, only demos that took place, notes on the page as short points,
// corrected in place, updated by itself) and HR's Business Associate Demo Reports (filters, one person, date by date and client by client, the five PDFs).
// The browser is in New York: every date must still be India's. Desktop and phone width. The API is a fake.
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
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the demo reports browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const at = f => path.resolve('supabase/tests/ui', f);
const built = await build({
  entryPoints: [at('ba_demo_reports_harness.tsx')], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error',
  define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) { b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: at('meetings_stubs.ts') })); } }]
});
const bundle = built.outputFiles[0].text;

const id = n => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`;
const BINA = { id: id(91), name: 'Bina Associate' }, KARAN = { id: id(92), name: 'Karan Associate' };
const demo = (n, business, o = {}) => ({ demoId: id(n), contactId: id(n + 20), leadId: id(n + 40), clientName: `Owner ${n}`, businessName: business, service: 'AI CRM', scheduledStart: '2026-12-23T12:00:00+00:00', scheduledEnd: '2026-12-23T12:30:00+00:00', mode: 'ONLINE',
  demoStatus: 'COMPLETED', actualStart: null, actualEnd: null, durationSeconds: null, businessAssociate: BINA, summary: null, requirements: null, discussion: null, actionItems: null, followUp: null, nextFollowUp: null, quotation: null, source: null, edited: false,
  documentUrl: null, syncStatus: 'AWAITING_NOTES', syncNote: null, lastSyncAt: null, nextCheckAt: null, autoNotes: 'ON', noShow: null, day: '2026-12-23', heldAt: '2026-12-23T12:00:00+00:00', conducted: true, ...o });
const NOTES = { source: 'AMUWA', syncStatus: 'SYNCED', durationSeconds: 1740,
  summary: 'Discussed WhatsApp automation and customer retention for the shop. Reviewed promotional campaigns and AI replies. The owner needs a personalised business proposal.',
  discussion: 'Loyalty offers: The owner keeps a paper list of about 900 customers. Birthday and anniversary messages are sent by hand today.\nAI replies: The night-time replies were shown on a phone. The owner asked for replies in Hindi and English.\nCampaigns: A festival campaign for January was planned.\nPricing: The yearly plan costs Rs. 25,000. No discount was promised.\nStaff: Two people will use the CRM.',
  requirements: '• The owner needs a personalised business proposal.\n• Replies in Hindi and English.', actionItems: '• [Bina] Prepare proposal: Prepare a personalised business proposal.\n• Call the owner on Friday.', followUp: '• Call the owner on Friday.' };
const FIG = { demosScheduled: 4, demosConducted: 2, durationSeconds: 2040, demosMissed: 1, connectedCalls: 18, leads: 6, callSeconds: 2520, proposalsSent: 2, followUps: 5, amountProposed: 75000, amountReceived: 25000 };
let state, calls;
const reset = () => {
  calls = [];
  state = { fail: null, many: 0, demos: [demo(1, 'Mayuri Jewellers', { ...NOTES, heldAt: '2026-12-23T12:04:00+00:00' }), demo(2, 'Bella Crosta Cafe', { service: 'WhatsApp API', durationSeconds: 300, heldAt: '2026-12-23T12:51:00+00:00', demoStatus: 'SCHEDULED', noShow: 'BA' }),
    demo(3, 'Nobody Came', { demoStatus: 'CANCELLED', noShow: 'CLIENT', conducted: false, syncStatus: 'NOTES_UNAVAILABLE', heldAt: '2026-12-23T13:30:00+00:00' }),
    demo(5, 'Next Week', { demoStatus: 'RESCHEDULED', conducted: false, syncStatus: 'SCHEDULED' }), demo(6, 'Called Off', { demoStatus: 'CANCELLED', conducted: false, syncStatus: 'NOTES_UNAVAILABLE' }),
    // late in the evening of 22 Dec in India
    demo(4, 'Night Owl', { businessAssociate: KARAN, summary: 'A short late call.', source: 'GEMINI', syncStatus: 'SYNCED', durationSeconds: 600, day: '2026-12-22', heldAt: '2026-12-22T18:20:00+00:00' })] };
};
reset();
const send = (res, data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: { code: status === 403 ? 'FORBIDDEN' : 'SERVICE_UNAVAILABLE', message: data } })); };
const person = (p, dept, team, f) => ({ ...p, departmentId: id(dept), departmentName: dept === 81 ? 'Wabastore' : 'M Pillar', teamId: id(dept + 2), teamName: team, summary: f });
const srv = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname.startsWith('/api/v1/')) {
    let raw = ''; for await (const c of req) raw += c;
    const p = u.pathname.slice(7), body = raw ? JSON.parse(raw) : null, q = Object.fromEntries(u.searchParams);
    calls.push({ m: req.method, p, q, body });
    if (state.fail && req.method === 'GET' && p !== '/employee-performance/options') return send(res, state.fail, 503);
    if (p === '/employee-performance/options') return send(res, { departments: [{ id: id(82), name: 'M Pillar' }, { id: id(83), name: 'No associates' }, { id: id(81), name: 'Wabastore' }], employees: [{ ...BINA, departmentId: id(81), designation: 'BUSINESS_ASSOCIATE' }, { ...KARAN, departmentId: id(82), designation: 'BUSINESS_ASSOCIATE' }, { id: id(93), name: 'Tara Telecaller', departmentId: id(83), designation: 'TELECALLER' }] });
    if (p === '/demo-notes/my-report') return send(res, { reportId: null, from: q.from, to: q.to, status: null, submittedAt: null, reviewComment: null, associate: BINA, asSent: false, canSend: false, summary: FIG, demos: state.demos.filter(d => d.businessAssociate.id === BINA.id && d.day >= q.from && d.day <= q.to) });
    if (p.endsWith('/pdf')) return send(res, { fileName: `${q.group ?? 'own'}.pdf`, contentBase64: Buffer.from('%PDF-1.4').toString('base64') });
    if (p === '/demo-notes/reports') {
      let list = state.many ? Array.from({ length: state.many }, (_, i) => ({ ...state.demos[0], demoId: `x${i}`, leadId: `l${i}`, businessName: `Shop ${i}` })) : state.demos.filter(d => d.day >= q.from && d.day <= q.to);
      if (q.associateId) list = list.filter(d => d.businessAssociate.id === q.associateId);
      if (q.departmentId) list = list.filter(d => (d.businessAssociate.id === BINA.id) === (q.departmentId === id(81)));
      if (q.client) list = list.filter(d => `${d.businessName} ${d.clientName}`.toLowerCase().includes(q.client.toLowerCase()));
      const few = f => q.client ? { demosScheduled: list.length, demosConducted: list.length, durationSeconds: 1740, demosMissed: 0 } : f;
      const people = [person(BINA, 81, 'Team One', few(FIG)), person(KARAN, 82, 'Team Two', few({ ...FIG, demosConducted: 1, demosScheduled: 1, durationSeconds: 600, connectedCalls: null, callSeconds: null }))].filter(a => (!q.associateId || a.id === q.associateId) && (!q.departmentId || a.departmentId === q.departmentId));
      const off = Number(q.offset ?? 0), lim = Number(q.limit ?? 50);
      return send(res, { from: q.from, to: q.to, generatedAt: '2026-12-23T14:30:00Z', caller: 'Hema', clientOnly: !!q.client, total: list.length, offset: off, limit: lim, totals: few({ ...FIG, ...(q.associateId || q.from === q.to ? {} : { demosConducted: 3, durationSeconds: 2640 }) }), withoutCalls: q.client ? 0 : people.filter(a => a.summary.connectedCalls === null).length, associates: people, items: list.slice(off, off + lim).map(({ documentUrl, ...d }) => d) });
    }
    const m = /^\/demo-notes\/([\w-]+)$/.exec(p), d = m && state.demos.find(x => x.demoId === m[1]);
    if (d && req.method === 'PATCH') { Object.assign(d, body.content, { edited: true, source: d.source ?? 'MANUAL' }); return send(res, d); }
    return send(res, 'no fake', 404);
  }
  if (u.pathname === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (u.pathname === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><body style="background:#f8fafc"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 800 }]]) {
    const ctx = await browser.newContext({ viewport, timezoneId: 'America/New_York', acceptDownloads: true, deviceScaleFactor: process.env.SHOT_DIR ? 2 : 1 });
    // 23:30 on 23 Dec in India
    await ctx.clock.install({ time: new Date('2026-12-23T18:00:00Z') });
    const page = await ctx.newPage(), errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    const open = async what => { await page.goto(base); await page.evaluate(w => window[w](), what); };
    const shot = async name => { if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}_${label}.png`, fullPage: true }); };
    const row = name => page.getByTestId('demo-report-row').filter({ hasText: name });
    const noScroll = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    const last = p => calls.filter(c => c.p === p).at(-1);

    // ---- the Business Associate ---------------------------------------------------------------------------------------------------------------------
    reset();
    await open('mountBa');
    await row('Mayuri Jewellers').waitFor();
    const all = await page.getByTestId('ba-demo-report').innerText();
    check(last('/demo-notes/my-report').q.from === '2026-12-23' && last('/demo-notes/my-report').q.to === '2026-12-23' && all.includes('23 December 2026 · Bina Associate'), `${label}: today is today in India, with the name`, last('/demo-notes/my-report').q);
    check(!/submit|send to hr|send today|approv/i.test(all) && !(await page.getByRole('button', { name: /send|submit/i }).count()) && all.includes('Auto-synced') && all.includes('Automatically updated and available to HR'), `${label}: nothing to submit or send`, all);
    check((await page.getByTestId('demo-report-figures').innerText()).replace(/\s+/g, ' ') === 'Total demos conducted 2 Total meeting duration 34 min', `${label}: only the two totals`, await page.getByTestId('demo-report-figures').innerText());
    const one = await row('Mayuri Jewellers').innerText();
    check(one.includes('AI CRM · 29 minutes') && one.includes('Completed'), `${label}: product and length in one line`, one);
    check(['Meeting notes', 'Discussed WhatsApp automation', 'Loyalty offers: The owner keeps', 'The owner needs a personalised business proposal.', '[Bina] Prepare proposal'].every(w => one.includes(w)) && await row('Mayuri Jewellers').locator('li').count() === 5 && one.includes('View Meeting Details'), `${label}: the notes are on the page as five points, with the details a click away`, one);
    const two = await row('Bella Crosta Cafe').innerText();
    check(two.includes('WhatsApp API · 5 minutes') && two.includes('Summary processing') && two.includes('The meeting summary is being prepared. It appears here by itself.') && !/gemini|google|allow|permission/i.test(all), `${label}: a conducted demo whose summary is still being written says so; no word of Gemini or a permission`, two);
    check(await page.getByTestId('demo-report-row').count() === 2 && !/Nobody Came|Next Week|Called Off|No meeting took place|did not join/i.test(all), `${label}: no missed, cancelled, rescheduled or coming demo`, all);
    check(await noScroll(), `${label}: no sideways scroll`);
    await shot('ba');
    check(!one.includes('Two people will use the CRM.') && !one.includes('Birthday'), `${label}: long notes are short at first`);
    await row('Mayuri Jewellers').getByRole('button', { name: 'View Meeting Details' }).click();
    const whole = page.getByRole('dialog', { name: 'Mayuri Jewellers' });
    await whole.waitFor();
    const full = await whole.innerText();
    check(['Owner 1', '29 minutes', 'Two people will use the CRM.', 'Birthday and anniversary messages are sent by hand today.', 'Meeting summary', 'Discussion points', 'Client requirements', 'Action items'].every(w => full.includes(w)) && full.split('Call the owner on Friday').length === 2 && !/gemini|google/i.test(full), `${label}: and complete in the details, part by part, nothing twice`, full);
    await page.keyboard.press('Escape');
    await whole.waitFor({ state: 'detached' });
    check((await page.getByTestId('demo-report-row').allInnerTexts()).map(t => t.split('\n')[0].split(' · ')[0]).join() === 'Mayuri Jewellers,Bella Crosta Cafe', `${label}: the longest meeting first`);

    await row('Mayuri Jewellers').getByRole('button', { name: 'Correct the notes of Mayuri Jewellers' }).click();
    check((await page.getByLabel('Action items').inputValue()).split('Call the owner on Friday.').length === 2, `${label}: the follow-up is corrected with the action items`);
    await page.getByLabel('Meeting summary').fill('My corrected summary.');
    await shot('ba_edit');
    await page.getByRole('button', { name: 'Save notes' }).click();
    await row('Mayuri Jewellers').getByText('My corrected summary.').waitFor();
    const patch = calls.find(c => c.m === 'PATCH');
    check(patch.p === `/demo-notes/${id(1)}` && patch.body.content.summary === 'My corrected summary.' && patch.body.content.discussion === NOTES.discussion && patch.body.content.followUp === '' && !calls.some(c => c.m === 'POST' || c.p.startsWith('/work-reports')), `${label}: a correction is saved; no report is created or submitted`, patch.body);

    // notes that arrive while the page is open
    Object.assign(state.demos[1], { ...NOTES, summary: 'They want an online menu.', discussion: null, requirements: null, actionItems: null, followUp: null });
    await page.clock.runFor(121_000);
    await row('Bella Crosta Cafe').getByText('They want an online menu.').waitFor();
    check(true, `${label}: new notes appear without doing anything`);
    const n = calls.length;
    await page.clock.runFor(290_000);
    check(calls.length === n, `${label}: with every note there, today is read again only every five minutes`);
    await page.getByLabel('Report day').fill('2026-12-22');
    await page.getByText('No demos were conducted on this day.').waitFor();
    const past = calls.length;
    await page.clock.runFor(900_000);
    check(calls.length === past, `${label}: and a finished day not at all`);
    await page.getByLabel('Report day').fill('2026-12-23');
    await row('Mayuri Jewellers').waitFor();

    for (const m of ['Weekly', 'Monthly']) { await page.getByRole('button', { name: m, exact: true }).click(); await row('Mayuri Jewellers').waitFor(); }
    check(last('/demo-notes/my-report').q.from === '2026-12-01' && last('/demo-notes/my-report').q.to === '2026-12-31' && (await page.getByTestId('demo-days').innerText()).includes('23 December 2026 · 2 clients'), `${label}: a period is listed date by date`, last('/demo-notes/my-report').q);
    await page.getByRole('button', { name: 'Custom', exact: true }).click();
    await page.getByLabel('From').fill('2026-01-01');
    check(await page.getByText('at most 93 days later').isVisible(), `${label}: too long a period is refused on the screen`);
    await page.getByRole('button', { name: 'Daily', exact: true }).click(); await row('Mayuri Jewellers').waitFor();
    const [own] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download PDF' }).click()]);
    check(own.suggestedFilename() === 'own.pdf', `${label}: their own PDF`);
    reset(); state.demos = [];
    await open('mountBa');
    await page.getByText('No demos were conducted on this day.').waitFor();
    check(!/allow|google/i.test(await page.getByTestId('ba-demo-report').innerText()), `${label}: an empty day says so, with nothing to allow`);
    state.fail = 'This feature needs a database update.';
    await open('mountBa');
    await page.getByText('This feature needs a database update.').waitFor();
    state.fail = null;
    await page.getByRole('button', { name: /retry|try again/i }).click();
    await page.getByText('No demos were conducted on this day.').waitFor();
    check(true, `${label}: a failure can be tried again`);

    // notes Google Meet wrote before the CRM had its own summaries: still there, with their document
    reset(); Object.assign(state.demos[0], { source: 'GEMINI', documentUrl: 'https://docs.google.com/document/d/abc/edit' });
    await open('mountBa');
    await row('Mayuri Jewellers').getByRole('button', { name: 'View Meeting Details' }).click();
    check(await page.getByRole('dialog').getByRole('link', { name: 'Original in Google Docs' }).getAttribute('href') === 'https://docs.google.com/document/d/abc/edit' && (await row('Mayuri Jewellers').innerText()).includes('Discussed WhatsApp automation'), `${label}: older notes are kept, their document one click away`);

    // ---- HR -----------------------------------------------------------------------------------------------------------------------------------------
    reset();
    // met in another order than their length: HR lists the longest meeting first
    state.demos[1].heldAt = '2026-12-23T11:00:00+00:00';
    state.demos.push(demo(7, 'The Courtyard Cafe', { durationSeconds: 120, heldAt: '2026-12-23T10:00:00+00:00', summary: 'A quick look at the QR menu.', source: 'GEMINI', syncStatus: 'SYNCED' }));
    await open('mountHr');
    await row('Mayuri Jewellers').waitFor();
    const today = await page.getByRole('region', { name: 'Demos of 23 Dec 2026' }).getByRole('heading', { level: 4 }).allInnerTexts();
    check(today.join('|') === 'Mayuri Jewellers · Owner 1|Bella Crosta Cafe · Owner 2|The Courtyard Cafe · Owner 7', `${label}: HR: the longest meeting first (29, 5, 2 minutes)`, today);
    check((await row('Mayuri Jewellers').getByTestId('demo-notes').innerText()).includes('Discussed WhatsApp automation') && !(await row('Mayuri Jewellers').getByText('Two people will use the CRM').count()), `${label}: HR: the main notes are in the report itself, the rest in the details`);
    await row('Mayuri Jewellers').getByRole('button', { name: 'View Meeting Details' }).click();
    const box = page.getByRole('dialog', { name: 'Mayuri Jewellers' });
    await box.waitFor();
    const details = await box.innerText();
    check(['Owner 1', 'AI CRM', 'Bina Associate', '23 Dec 2026', '29 minutes', 'Meeting summary', 'Discussion points', 'Loyalty offers', 'Client requirements', 'Action items', 'Call the owner on Friday.'].every(w => details.includes(w)) && !(await box.getByRole('link', { name: /Google Docs/ }).count()), `${label}: HR: the meeting details pop-up, with every part of the notes (no Google Docs link the database did not give)`, details);
    check(await noScroll(), `${label}: HR: the pop-up has no sideways scroll`);
    await shot('hr_details');
    await box.getByRole('button', { name: 'Close', exact: true }).click();
    await box.waitFor({ state: 'detached' });
    await row('The Courtyard Cafe').getByRole('button', { name: 'View Meeting Details' }).click();
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
    check(true, `${label}: HR: Close (or Escape) goes back to the reports`);
    const combo = name => page.getByRole('combobox', { name, exact: true });
    check(!Object.keys(last('/demo-notes/reports').q).some(k => ['departmentId', 'associateId', 'client'].includes(k)) && last('/demo-notes/reports').q.from === '2026-12-23', `${label}: HR opens on everybody's demos of today`, last('/demo-notes/reports').q);
    const hr = await page.getByTestId('hr-ba-demo-reports').innerText();
    check((await row('Mayuri Jewellers').innerText()).includes('AI CRM · 29 minutes · Bina Associate') && !/Nobody Came|Next Week|Called Off|No meeting took place/.test(hr) && hr.includes('Total demos conducted') && !/Leads|Amount|Proposals/.test(hr) && !(await page.getByRole('button', { name: /Correct|Add the notes/ }).count()) && !(await page.getByRole('link', { name: /Google Docs/ }).count()), `${label}: the same conducted demos, with the name of the Business Associate; HR does not change the notes`, hr);
    check(await page.getByTestId('hr-ba-row').count() === 2 && (await page.getByTestId('hr-ba-row').first().innerText()).replace(/\s+/g, ' ') === 'Bina Associate Team One · Wabastore 2 34 min', `${label}: every Business Associate at a glance`);
    check(await noScroll(), `${label}: HR: no sideways scroll`);
    await shot('hr');
    check((await combo('Department').locator('option').allTextContents()).join() === 'All departments,M Pillar,Wabastore', `${label}: only departments that have Business Associates`);
    await page.getByRole('button', { name: 'Weekly', exact: true }).click();
    await row('Night Owl').waitFor();
    check((await page.getByRole('region', { name: 'Demos of 22 Dec 2026' }).innerText()).includes('Night Owl'), `${label}: a late demo stands on its Indian day`);
    await page.getByTestId('hr-ba-row').filter({ hasText: 'Bina' }).getByRole('button').click();
    await page.waitForFunction(() => !document.body.innerText.includes('Night Owl'));
    await row('Mayuri Jewellers').waitFor();
    check(last('/demo-notes/reports').q.associateId === BINA.id && !(await page.getByTestId('hr-ba-row').count()) && await combo('Business Associate').inputValue() === BINA.id, `${label}: a click shows one Business Associate`);
    await shot('hr_one');
    const get = async v => { await combo('PDF arranged by').selectOption(v); const [d] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download PDF' }).click()]); return d.suggestedFilename(); };
    check((await combo('PDF arranged by').locator('option').allTextContents()).join() === 'Individual report,Date,Client,Team,Department', `${label}: the five PDFs`);
    for (const g of ['ASSOCIATE', 'DATE', 'CLIENT', 'TEAM', 'DEPARTMENT']) check(await get(g) === `${g}.pdf` && last('/demo-notes/reports/pdf').q.associateId === BINA.id && last('/demo-notes/reports/pdf').q.from === '2026-12-21', `${label}: ${g} PDF of what the filters show`);
    await combo('Department').selectOption({ label: 'M Pillar' });
    await row('Night Owl').waitFor();
    check(last('/demo-notes/reports').q.departmentId === id(82) && !last('/demo-notes/reports').q.associateId && (await combo('Business Associate').locator('option').allTextContents()).join() === 'All Business Associates,Karan Associate', `${label}: a department narrows the names`);
    await combo('Department').selectOption('');
    await page.getByRole('searchbox', { name: 'Client or company' }).fill('mayuri');
    await page.clock.runFor(400);
    await page.getByText('Demos with this client only.').waitFor();
    check(last('/demo-notes/reports').q.client === 'mayuri' && await page.getByTestId('demo-report-row').count() === 1, `${label}: one client`);
    await page.getByRole('searchbox', { name: 'Client or company' }).fill('nobody came');
    await page.clock.runFor(400);
    await page.getByTestId('hr-ba-empty').waitFor();
    check(await page.getByRole('button', { name: 'Download PDF' }).isDisabled(), `${label}: nothing found, nothing to download`);
    reset(); state.many = 60;
    await open('mountHr');
    await page.getByRole('button', { name: 'Show more (10 left)' }).click();
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="demo-report-row"]').length === 60);
    check(last('/demo-notes/reports').q.offset === '50' && !(await page.getByRole('button', { name: /Show more/ }).count()), `${label}: long lists come in pages`);
    reset(); state.fail = 'This feature needs a database update.';
    await open('mountHr');
    await page.getByRole('alert').filter({ hasText: 'needs a database update' }).waitFor();
    state.fail = null;
    await page.getByRole('button', { name: 'Try again' }).click();
    await row('Mayuri Jewellers').waitFor();
    check(errors.length === 0, `${label}: no script errors`, errors);
    await ctx.close();
  }
  console.log(`=== BUSINESS ASSOCIATE DEMO REPORTS BROWSER TESTS PASSED (${passed}) ===`);
} finally { await browser.close(); srv.close(); }
