// Browser test of AI Meeting Summary (20270623000100): filling in from a demo, generating with the real engine, what must be checked, editing, copying, saving,
// reviewing, regenerating a saved record, the history and its search, and refusals. Desktop and phone width. The API is a fake around the real engine.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { build } from 'esbuild';

const require = createRequire(import.meta.url);
let chromium;
for (const p of ['playwright', '/opt/node-tools/node_modules/playwright', 'playwright-core']) { try { ({ chromium } = require(p)); break; } catch { /* next */ } }
if (!chromium) { console.log('SKIPPED - Playwright is not installed, the AI Meeting Summary browser test did not run'); process.exit(0); }
const cssDir = 'dist/assets';
const css = existsSync(cssDir) ? readdirSync(cssDir).filter(f => f.endsWith('.css')).map(f => readFileSync(path.join(cssDir, f), 'utf8')).join('\n') : '';
const at = f => path.resolve('supabase/tests/ui', f);
const bundle = (await build({ entryPoints: [at('meeting_summary_harness.tsx')], bundle: true, format: 'iife', platform: 'browser', write: false, jsx: 'automatic', logLevel: 'error', define: { 'import.meta.env': '{}' }, loader: { '.css': 'empty' },
  plugins: [{ name: 'stubs', setup(b) {
    b.onResolve({ filter: /services\/supabaseClient$/ }, () => ({ path: at('meetings_stubs.ts') }));
    b.onResolve({ filter: /context\/AuthContext$/ }, () => ({ path: 'auth', namespace: 'stub' }));
    b.onLoad({ filter: /^auth$/, namespace: 'stub' }, () => ({ contents: 'export const useAuth = () => ({ profile: { id: "b1", fullName: "Bina Associate" } });', loader: 'ts' }));
  } }] })).outputFiles[0].text;
const engineFile = await build({ entryPoints: ['shared/meetingSummary/index.ts'], bundle: true, format: 'esm', platform: 'node', write: false });
const { summariseMeeting } = await import(`data:text/javascript;base64,${Buffer.from(engineFile.outputFiles[0].text).toString('base64')}`);

const TRANSCRIPT = `Bina Associate: Namaste, aapka budget kitna hai?
Ravi: Hamara budget 25 hazaar tak hai. Mujhe WhatsApp API chahiye.
Ravi: Website nahi chahiye.
Bina Associate: The number is 45000 I think.
Bina Associate: Main kal quotation bhej dungi.`;
const id = n => `00000000-0000-4000-8000-00000000000${n}`;
let calls, records, demosFail, refuse;
const reset = () => { calls = []; records = []; demosFail = false; refuse = null; };
reset();
const row = r => ({ ...r, preview: (r.editedSummary ?? r.generatedSummary ?? '').slice(0, 240) });
const run = b => { const { summary, engineVersion, ...details } = summariseMeeting(b); return { generatedSummary: summary || null, engineVersion, details }; };
const send = (res, data, status = 200) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(status < 400 ? { success: true, data } : { success: false, error: { code: 'VALIDATION_ERROR', message: data } })); };
const srv = createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname.startsWith('/api/v1/')) {
    let raw = ''; for await (const c of req) raw += c;
    const p = u.pathname.slice(7), b = raw ? JSON.parse(raw) : null, q = Object.fromEntries(u.searchParams);
    calls.push({ m: req.method, p, b, q });
    if (refuse && req.method !== 'GET') { const m = refuse; refuse = null; return send(res, m, 400); }
    if (p === '/demo-notes') return demosFail ? send(res, 'no', 500) : send(res, { total: 1, page: 1, pageSize: 50, google: 'READY', items: [{ demoId: id(1), clientName: 'Ravi', businessName: 'Ravi Tiles', scheduledStart: '2026-12-20T09:15:00Z', actualStart: null, demoStartedAt: null, durationSeconds: 1020 }] });
    if (p === '/meeting-summaries/generate') return send(res, summariseMeeting(b));
    if (p === '/meeting-summaries' && req.method === 'GET') { const items = records.filter(r => !q.search || `${r.clientName} ${r.businessName}`.toLowerCase().includes(q.search.toLowerCase())).map(row); return send(res, { total: items.length, page: 1, pageSize: 10, items }); }
    if (p === '/meeting-summaries') { const r = { id: id(records.length + 5), ...b, ...run(b), associateName: 'Bina Associate', reviewStatus: 'DRAFT', processingStatus: 'COMPLETED' }; records.unshift(r); return send(res, row(r), 201); }
    const m = /^\/meeting-summaries\/([\w-]+)(\/regenerate)?$/.exec(p), r = m && records.find(x => x.id === m[1]);
    if (!r) return send(res, 'no fake', 404);
    if (m[2]) Object.assign(r, b.language ? { language: b.language } : {}, run(r));
    else if (req.method === 'PATCH') { if ('editedSummary' in b) Object.assign(r, { editedSummary: b.editedSummary, reviewStatus: 'DRAFT' }); if ('reviewed' in b) r.reviewStatus = b.reviewed ? 'REVIEWED' : 'DRAFT'; }
    return send(res, row(r));
  }
  if (u.pathname === '/app.js') { res.writeHead(200, { 'Content-Type': 'application/javascript' }); return res.end(bundle); }
  if (u.pathname === '/app.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); return res.end(css); }
  res.writeHead(200, { 'Content-Type': 'text/html' });
  res.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');
});
await new Promise(r => srv.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${srv.address().port}`;
let passed = 0;
const check = (cond, name, extra) => { if (!cond) { console.error('not ok -', name, extra ?? ''); process.exitCode = 1; throw new Error(`failed: ${name}`); } passed++; console.log('ok -', name); };
let browser;
try { browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined }); } catch (e) { console.log('SKIPPED - Chromium could not be started:', String(e.message).split('\n')[0]); srv.close(); process.exit(0); }
try {
  for (const [label, viewport] of [['desktop', { width: 1280, height: 900 }], ['phone', { width: 390, height: 800 }]]) {
    reset();
    const ctx = await browser.newContext({ viewport, timezoneId: 'Asia/Kolkata', permissions: ['clipboard-read', 'clipboard-write'] });
    const page = await ctx.newPage(); page.setDefaultTimeout(10_000);
    const errors = []; page.on('pageerror', e => errors.push(String(e)));
    const button = name => page.getByRole('button', { name, exact: true });
    const text = page.getByTestId('summary-text');
    await page.goto(base); await page.evaluate(() => window.mount());
    await page.getByText('No saved summaries yet.').waitFor();
    check(await button('Generate Summary').isDisabled(), `${label}: nothing to generate from an empty transcript`);
    await page.getByLabel('Fill in from one of my demos').selectOption({ index: 1 });
    check(await page.getByLabel('Client name').inputValue() === 'Ravi' && await page.getByLabel('Business name').inputValue() === 'Ravi Tiles' && await page.getByLabel('Meeting duration (minutes)').inputValue() === '17' && await page.getByLabel(/Meeting date and time/).inputValue() === '2026-12-20T14:45', `${label}: a demo fills in the client, the business, the time and the duration`);
    await page.getByLabel(/Original meeting transcript/).fill(TRANSCRIPT);
    await button('Generate Summary').click();
    await text.waitFor();
    const made = await text.innerText();
    check(made.includes('up to ₹25,000') && made.includes('a website was not required') && !made.includes('45,000'), `${label}: the summary is written`, made);
    check(!(await text.locator('ul,table,h3').count()), `${label}: in paragraphs`);
    check((await page.getByTestId('summary-flags').innerText()).includes('45,000'), `${label}: what is unclear is listed beside it`);
    await page.getByText('What each sentence is based on').click();
    check(await page.getByText('Hamara budget 25 hazaar tak hai.', { exact: false }).last().isVisible(), `${label}: with the words of the meeting behind each sentence`);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/summary_${label}.png`, fullPage: true });
    check(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${label}: no sideways scroll`);
    await button('Copy').click();
    await page.getByText('The summary was copied.').first().waitFor();
    check((await page.evaluate(() => navigator.clipboard.readText())).replace(/\s+/g, ' ') === made.replace(/\s+/g, ' '), `${label}: Copy copies the summary`);

    await page.getByLabel('Client name').fill('Ravi Kumar');
    check(await button('Save').isDisabled() && await page.getByText('Regenerate before you save.', { exact: false }).isVisible(), `${label}: a changed input asks for a new summary before Save`);
    await button('Regenerate').click();
    await page.getByText('Regenerate before you save.', { exact: false }).waitFor({ state: 'detached' });
    await button('Edit').click();
    await page.getByLabel('Your version of the summary').fill('My own summary.');
    refuse = 'The server said no.';
    await button('Save').click();
    await page.getByText('The server said no.').waitFor();
    check(await page.getByLabel('Your version of the summary').inputValue() === 'My own summary.', `${label}: a refused Save shows why and keeps the text`);
    await button('Save').click();
    await page.getByTestId('history-item').waitFor();
    const saves = calls.filter(c => c.m === 'POST' && c.p === '/meeting-summaries');
    check(saves.length === 2 && saves[0].b.requestId === saves[1].b.requestId && saves[1].b.editedSummary === 'My own summary.' && saves[1].b.demoId === id(1) && saves[1].b.transcript === TRANSCRIPT && saves[1].b.meetingAt === '2026-12-20T09:15:00.000Z', `${label}: Save sends the transcript and the edited text; a retry has the same request id`, saves);
    check(await page.getByText('Not reviewed').first().isVisible() && await page.getByLabel(/Original meeting transcript/).getAttribute('readonly') !== null, `${label}: saved: not reviewed yet, the transcript is fixed`);
    await button('Mark as reviewed').click();
    await button('Mark as not reviewed').waitFor();
    check(records[0].reviewStatus === 'REVIEWED', `${label}: marked as reviewed`);
    await button('Regenerate').click();
    await page.getByText(/same summary again/).first().waitFor();
    check(await text.innerText() === 'My own summary.' && records[0].generatedSummary.includes('₹25,000'), `${label}: regenerating a saved record keeps the edited version`);
    await button('Use the generated text').click();
    await button('Save').click();
    await page.getByText('Edited by you').waitFor({ state: 'detached' });
    check(records[0].editedSummary === null && (await text.innerText()).includes('₹25,000'), `${label}: back to the generated text`);

    await button('Edit').click(); await page.getByLabel('Your version of the summary').fill('Half done');
    await button('New summary').click();
    await page.getByText('Leave this summary?').waitFor(); await page.getByRole('button', { name: 'Stay' }).click();
    check(await page.getByLabel('Your version of the summary').inputValue() === 'Half done', `${label}: unsaved changes are asked about`);
    await button('New summary').click(); await page.getByRole('button', { name: 'Leave without saving' }).click();
    check(await page.getByLabel(/Original meeting transcript/).inputValue() === '', `${label}: a new summary starts empty`);
    await page.getByLabel(/Original meeting transcript/).fill('hello hello'); await button('Generate Summary').click();
    await page.getByLabel('Your version of the summary').waitFor();
    check((await page.getByTestId('summary-flags').innerText()).includes('not enough'), `${label}: too little was said: no summary is made up, the person can write one`);
    await page.getByLabel('Search client or business in the history').fill('nobody'); await page.getByText('Nothing matches your search.').waitFor();
    await page.getByLabel('Search client or business in the history').fill('tiles'); await page.getByTestId('history-item').waitFor();
    await page.getByTestId('history-item').click(); await page.getByRole('button', { name: 'Leave without saving' }).click();
    await page.waitForFunction(t => document.querySelector('textarea')?.value === t, TRANSCRIPT);
    check((await text.innerText()).includes('₹25,000'), `${label}: a saved summary opens from the history`);
    check(errors.length === 0, `${label}: no page errors`, errors);
    demosFail = true; await page.goto(base); await page.evaluate(() => window.mount());
    await page.getByLabel(/Original meeting transcript/).waitFor();
    check(!(await page.getByLabel('Fill in from one of my demos').count()) && await page.getByLabel('Client name').isEnabled(), `${label}: without the demos everything can be typed`);
    await ctx.close();
  }
  console.log(`\n=== ALL AI MEETING SUMMARY BROWSER TESTS PASSED (${passed}) ===`);
} finally { await browser.close(); srv.close(); }
